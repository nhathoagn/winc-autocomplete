import type { Readable, Writable } from "node:stream";

export type RpcParams = Record<string, unknown>;

export type NotificationHandler = (method: string, params: RpcParams) => void | Promise<void>;

export type RequestHandler = (method: string, params: RpcParams) => unknown | Promise<unknown>;

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer?: NodeJS.Timeout;
};

type JsonRpcMessage = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: RpcParams;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
};

export function logDebug(message: string): void {
  process.stderr.write(`[winc-autocomplete] ${message}\n`);
}

export class RpcTransport {
  private readonly input: Readable;
  private readonly output: Writable;
  private buffer: Buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private notificationHandler: NotificationHandler | null = null;
  private requestHandler: RequestHandler | null = null;
  private closed = false;

  constructor(input: Readable = process.stdin, output: Writable = process.stdout) {
    this.input = input;
    this.output = output;
  }

  onNotification(handler: NotificationHandler): void {
    this.notificationHandler = handler;
  }

  onRequest(handler: RequestHandler): void {
    this.requestHandler = handler;
  }

  start(): void {
    this.input.on("data", (chunk: Buffer | string) => {
      const data = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      this.buffer = Buffer.concat([this.buffer, data]);
      this.drainBuffer();
    });

    this.input.on("end", () => {
      this.closeAllPending(new Error("RPC input stream closed"));
    });

    this.input.on("error", (err) => {
      logDebug(`stdin error: ${err.message}`);
      this.closeAllPending(err);
    });
  }

  notify(method: string, params: RpcParams = {}): void {
    if (this.closed) return;
    this.writeMessage({
      jsonrpc: "2.0",
      method,
      params,
    });
  }

  request<T = unknown>(method: string, params: RpcParams = {}, timeoutMs = 10_000): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error("RPC transport is closed"));
    }

    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const entry: PendingRequest = {
        resolve: (value) => resolve(value as T),
        reject,
      };

      if (timeoutMs > 0) {
        entry.timer = setTimeout(() => {
          if (this.pending.delete(id)) {
            reject(new Error(`RPC request ${method} timed out after ${timeoutMs}ms`));
          }
        }, timeoutMs);
        entry.timer.unref?.();
      }

      this.pending.set(id, entry);
      this.writeMessage({
        jsonrpc: "2.0",
        id,
        method,
        params,
      });
    });
  }

  dispose(): void {
    this.closed = true;
    this.closeAllPending(new Error("RPC transport disposed"));
  }

  private writeMessage(payload: Record<string, unknown>): void {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const header = Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`, "ascii");
    this.output.write(Buffer.concat([header, body]));
  }

  private drainBuffer(): void {
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) return;

      const headerText = this.buffer.subarray(0, headerEnd).toString("ascii");
      const contentLength = parseContentLength(headerText);
      if (contentLength === null || contentLength < 0) {
        logDebug(`invalid Content-Length header: ${JSON.stringify(headerText)}`);
        this.buffer = this.buffer.subarray(headerEnd + 4);
        continue;
      }

      const bodyStart = headerEnd + 4;
      const bodyEnd = bodyStart + contentLength;
      if (this.buffer.byteLength < bodyEnd) return;

      const rawBody = this.buffer.subarray(bodyStart, bodyEnd).toString("utf8");
      this.buffer = this.buffer.subarray(bodyEnd);

      this.handleRawMessage(rawBody);
    }
  }

  private handleRawMessage(rawBody: string): void {
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(rawBody) as JsonRpcMessage;
    } catch (err) {
      logDebug(`failed to parse JSON-RPC body: ${(err as Error).message}`);
      return;
    }

    if (typeof message.method === "string") {
      const params = isRecord(message.params) ? message.params : {};
      const hasRequestId = typeof message.id === "number" || typeof message.id === "string";

      if (hasRequestId) {
        const requestId = message.id as number | string;
        if (!this.requestHandler) {
          if (!this.closed) {
            this.writeMessage({
              jsonrpc: "2.0",
              id: requestId,
              error: { code: -32601, message: `Method not found: ${message.method}` },
            });
          }
          return;
        }

        Promise.resolve()
          .then(() => this.requestHandler?.(message.method as string, params))
          .then((result) => {
            if (this.closed) return;
            this.writeMessage({
              jsonrpc: "2.0",
              id: requestId,
              result: result === undefined ? null : result,
            });
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            logDebug(`request error for ${message.method}: ${msg}`);
            if (this.closed) return;
            this.writeMessage({
              jsonrpc: "2.0",
              id: requestId,
              error: { code: -32603, message: msg },
            });
          });
        return;
      }

      if (this.notificationHandler) {
        Promise.resolve(this.notificationHandler(message.method, params)).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          logDebug(`handler error for ${message.method}: ${msg}`);
        });
      }
      return;
    }

    if (typeof message.id === "number") {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (entry.timer) clearTimeout(entry.timer);

      if (message.error) {
        const code = message.error.code ?? -32000;
        const msg = message.error.message ?? "Unknown RPC error";
        entry.reject(new Error(`RPC error ${code}: ${msg}`));
      } else {
        entry.resolve(message.result);
      }
    }
  }

  private closeAllPending(reason: Error): void {
    this.closed = true;
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(reason);
    }
    this.pending.clear();
  }
}

function parseContentLength(headerText: string): number | null {
  for (const line of headerText.split("\r\n")) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name === "content-length") {
      const parsed = Number.parseInt(line.slice(colon + 1).trim(), 10);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

function isRecord(value: unknown): value is RpcParams {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

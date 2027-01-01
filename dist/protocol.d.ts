import type { Readable, Writable } from "node:stream";
export type RpcParams = Record<string, unknown>;
export type NotificationHandler = (method: string, params: RpcParams) => void | Promise<void>;
export type RequestHandler = (method: string, params: RpcParams) => unknown | Promise<unknown>;
export declare function logDebug(message: string): void;
export declare class RpcTransport {
    private readonly input;
    private readonly output;
    private buffer;
    private nextId;
    private readonly pending;
    private notificationHandler;
    private requestHandler;
    private closed;
    constructor(input?: Readable, output?: Writable);
    onNotification(handler: NotificationHandler): void;
    onRequest(handler: RequestHandler): void;
    start(): void;
    notify(method: string, params?: RpcParams): void;
    request<T = unknown>(method: string, params?: RpcParams, timeoutMs?: number): Promise<T>;
    dispose(): void;
    private writeMessage;
    private drainBuffer;
    private handleRawMessage;
    private closeAllPending;
}

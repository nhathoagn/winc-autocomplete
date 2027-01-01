import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { RpcTransport } from "../dist/protocol.js";

function frame(payload: Record<string, unknown>): Buffer {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  return Buffer.concat([Buffer.from(`Content-Length: ${body.byteLength}\r\n\r\n`, "ascii"), body]);
}

function readFrames(raw: Buffer): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  let offset = 0;
  while (offset < raw.byteLength) {
    const headerEnd = raw.indexOf("\r\n\r\n", offset);
    if (headerEnd === -1) break;
    const header = raw.subarray(offset, headerEnd).toString("ascii");
    const match = /content-length:\s*(\d+)/i.exec(header);
    assert.ok(match, `missing Content-Length in ${header}`);
    const len = Number.parseInt(match[1] ?? "0", 10);
    const bodyStart = headerEnd + 4;
    messages.push(JSON.parse(raw.subarray(bodyStart, bodyStart + len).toString("utf8")) as Record<string, unknown>);
    offset = bodyStart + len;
  }
  return messages;
}

test("parses chunked UTF-8 multi-byte Content-Length frames", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const transport = new RpcTransport(input, output);
  const received: Array<{ method: string; params: Record<string, unknown> }> = [];

  transport.onNotification((method, params) => {
    received.push({ method, params });
  });
  transport.start();

  const wire = Buffer.concat([
    frame({ jsonrpc: "2.0", method: "winc/documentOpened", params: { text: "xin chào 🌍" } }),
    frame({ jsonrpc: "2.0", method: "winc/exit", params: {} }),
  ]);

  for (let i = 0; i < wire.byteLength; i += 7) {
    input.write(wire.subarray(i, Math.min(i + 7, wire.byteLength)));
  }

  await new Promise((resolve) => setTimeout(resolve, 20));
  transport.dispose();

  assert.equal(received.length, 2);
  assert.equal(received[0]?.method, "winc/documentOpened");
  assert.equal(received[0]?.params.text, "xin chào 🌍");
  assert.equal(received[1]?.method, "winc/exit");
});

test("correlates outgoing request id with incoming host response", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const transport = new RpcTransport(input, output);
  const chunks: Buffer[] = [];
  output.on("data", (c: Buffer) => chunks.push(c));
  transport.start();

  const pending = transport.request<{ servers: unknown[] }>("winc/lspServers", { document: 1 }, 2000);
  const sent = readFrames(Buffer.concat(chunks));
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.method, "winc/lspServers");

  input.write(frame({ jsonrpc: "2.0", id: sent[0]?.id, result: { servers: [{ name: "tsserver", encoding: "utf-16" }] } }));
  const result = await pending;
  assert.deepEqual(result, { servers: [{ name: "tsserver", encoding: "utf-16" }] });

  transport.dispose();
});

test("dispatches incoming host requests and writes matching response or error", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const transport = new RpcTransport(input, output);
  const chunks: Buffer[] = [];
  output.on("data", (c: Buffer) => chunks.push(c));

  transport.onRequest(async (method, params) => {
    if (method === "winc/completion") {
      return { items: [{ label: `echo:${String(params.tag)}` }], isIncomplete: false };
    }
    throw new Error("boom");
  });
  transport.start();

  input.write(frame({ jsonrpc: "2.0", id: 42, method: "winc/completion", params: { tag: "ok" } }));
  input.write(frame({ jsonrpc: "2.0", id: "req-2", method: "winc/unknown", params: {} }));

  await new Promise((resolve) => setTimeout(resolve, 20));
  transport.dispose();

  const replies = readFrames(Buffer.concat(chunks));
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], {
    jsonrpc: "2.0",
    id: 42,
    result: { items: [{ label: "echo:ok" }], isIncomplete: false },
  });
  assert.equal(replies[1]?.id, "req-2");
  assert.equal((replies[1]?.error as { code?: number })?.code, -32603);
});

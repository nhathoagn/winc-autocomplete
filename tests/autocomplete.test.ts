import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AutocompleteController, type RpcClient } from "../dist/autocomplete.js";
import { LocalDictionary } from "../dist/dictionary.js";

type RecordedCall = { method: string; params: Record<string, unknown> };

function createFakeRpc(options: { hasLsp?: boolean; lspLabel?: string } = {}): {
  rpc: RpcClient;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const rpc: RpcClient = {
    notify(method, params = {}) {
      calls.push({ method, params });
    },
    async request<T>(method: string, params: Record<string, unknown> = {}) {
      calls.push({ method, params });
      if (method === "winc/lspServers") {
        return {
          servers: options.hasLsp ? [{ name: "tsserver", encoding: "utf-16" }] : [],
        } as T;
      }
      if (method === "winc/lspRequest") {
        return {
          result: options.lspLabel ? [{ label: options.lspLabel }] : [],
        } as T;
      }
      return null as T;
    },
  };
  return { rpc, calls };
}

test("merges dictionary and workspace symbols in winc/completion response", () => {
  const { rpc } = createFakeRpc();
  const dictionary = new LocalDictionary();
  dictionary.setEntries([
    { label: "customerToken", kind: "constant", detail: "custom dict" },
  ]);

  const controller = new AutocompleteController({ rpc, dictionary });
  controller.handleInitialize({ settings: { enabled: true, popupEnabled: true } });
  controller.handleDocumentOpened({
    document: 1,
    revision: 1,
    name: "auth.ts",
    language: "typescript",
    text: "const customerSession = 1;\nconst x = cust",
  });

  const reply = controller.handleCompletionRequest({
    document: 1,
    revision: 1,
    position: { line: 2, column: 15 },
    trigger: "invoked",
  });

  assert.equal(reply.isIncomplete, false);
  const labels = reply.items.map((item) => item.label);
  assert.ok(labels.includes("customerToken"));
  assert.ok(labels.includes("customerSession"));
  assert.deepEqual(reply.items[0]?.range, {
    start: { line: 2, column: 11 },
    end: { line: 2, column: 15 },
  });
  controller.dispose();
});

test("provides inline ghost text from LSP and records accepted frecency", async () => {
  const { rpc, calls } = createFakeRpc({ hasLsp: true, lspLabel: "fetchUserProfile" });
  const controller = new AutocompleteController({ rpc });

  controller.handleInitialize({ settings: { enabled: true, ghostTextEnabled: true, debounceMs: 25 } });
  controller.handleDocumentOpened({
    document: 1,
    revision: 1,
    name: "app.ts",
    language: "typescript",
    text: "fet",
  });
  controller.handleDocumentChanged({
    document: 1,
    baseRevision: 1,
    revision: 2,
    changes: [{ start: { line: 1, column: 4 }, end: { line: 1, column: 4 }, text: "chU" }],
  });

  await new Promise((r) => setTimeout(r, 80));

  const ghost = calls.find((c) => c.method === "winc/setGhostText" && c.params.text === "serProfile");
  assert.ok(ghost);

  await controller.handleNotification("winc/ghostTextAccepted", {});
  controller.handleStatusClicked({ id: "status" });
  const offStatus = [...calls].reverse().find((c) => c.method === "winc/setStatus");
  assert.equal(offStatus?.params.text, "AC: Off");
  controller.dispose();
});

test("falls back to dictionary and workspace identifiers when no LSP is running", async () => {
  const { rpc, calls } = createFakeRpc({ hasLsp: false });
  const dictionary = new LocalDictionary();
  dictionary.setEntries([{ label: "useEffectSafe", kind: "function" }]);

  const controller = new AutocompleteController({ rpc, dictionary });
  controller.handleInitialize({ settings: { enabled: true, ghostTextEnabled: true, debounceMs: 20 } });
  controller.handleDocumentOpened({
    document: 1,
    revision: 1,
    name: "ui.tsx",
    language: "tsx",
    text: "useEf",
  });
  controller.handleSelectionChanged({
    document: 1,
    revision: 1,
    selections: [{ start: { line: 1, column: 6 }, end: { line: 1, column: 6 } }],
  });

  await controller.handleAction({ action: "trigger" });
  const ghost = calls.find((c) => c.method === "winc/setGhostText");
  assert.deepEqual(ghost?.params, {
    document: 1,
    revision: 1,
    position: { line: 1, column: 6 },
    text: "fectSafe",
  });
  controller.dispose();
});

test("loads external repo symbols from extraScanPaths into popup and ghost text", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-extra-"));
  const repoDir = path.join(tmpDir, "shared-lib");
  mkdirSync(path.join(repoDir, "src"), { recursive: true });
  writeFileSync(path.join(repoDir, "src", "sdk.ts"), "export function createSharedClient() {}\n");

  const { rpc, calls } = createFakeRpc({ hasLsp: false });
  const controller = new AutocompleteController({ rpc });

  try {
    controller.handleInitialize({
      settings: {
        enabled: true,
        popupEnabled: true,
        ghostTextEnabled: true,
        scanWorkspace: false,
        extraScanPaths: repoDir,
      },
    });
    controller.handleDocumentOpened({
      document: 1,
      revision: 1,
      name: "app.ts",
      language: "typescript",
      text: "createSh",
    });
    controller.handleSelectionChanged({
      document: 1,
      revision: 1,
      selections: [{ start: { line: 1, column: 9 }, end: { line: 1, column: 9 } }],
    });

    const popup = controller.handleCompletionRequest({
      document: 1,
      revision: 1,
      position: { line: 1, column: 9 },
      trigger: "invoked",
    });
    assert.ok(popup.items.some((item) => item.label === "createSharedClient" && item.detail === "repo: shared-lib"));

    await controller.handleAction({ action: "trigger" });
    const ghost = calls.find((c) => c.method === "winc/setGhostText");
    assert.deepEqual(ghost?.params, {
      document: 1,
      revision: 1,
      position: { line: 1, column: 9 },
      text: "aredClient",
    });
  } finally {
    controller.dispose();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("loads bundled default dictionary automatically and expands ~/ dictionaryPath", () => {
  const { rpc, calls } = createFakeRpc({ hasLsp: false });
  const controller = new AutocompleteController({ rpc });

  controller.handleInitialize({
    settings: {
      enabled: true,
      popupEnabled: true,
      scanWorkspace: false,
      dictionaryPath: "~/non-existent-winc-dict.json",
    },
  });

  const status = [...calls].reverse().find((c) => c.method === "winc/setStatus");
  assert.equal(status?.params.tooltip, "0 files indexed · 70 dictionary entries");

  controller.handleDocumentOpened({
    document: 1,
    revision: 1,
    name: "Index.tsx",
    language: "typescriptreact",
    text: "rf",
  });
  const reply = controller.handleCompletionRequest({
    document: 1,
    revision: 1,
    position: { line: 1, column: 3 },
    trigger: "invoked",
  });
  assert.equal(reply.items[0]?.label, "rfc");
  controller.dispose();
});

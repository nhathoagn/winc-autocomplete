import assert from "node:assert/strict";
import test from "node:test";
import {
  LspBridge,
  extractGhostSuffixFromLsp,
  stripSnippetPlaceholders,
  toLspColumn,
} from "../dist/lsp-bridge.js";

test("converts 1-based character columns to utf-16, utf-8, and utf-32", () => {
  const line = "hi 🌍 x";
  assert.equal(toLspColumn(line, 5, "utf-32"), 4);
  assert.equal(toLspColumn(line, 5, "utf-16"), 5);
  assert.equal(toLspColumn(line, 5, "utf-8"), 7);
});

test("strips LSP snippet placeholders and extracts ghost suffix", () => {
  assert.equal(stripSnippetPlaceholders("log(${1:msg}, ${2:level})$0"), "log(msg, level)");

  const ghost = extractGhostSuffixFromLsp(
    {
      items: [
        { label: "console", sortText: "2" },
        { label: "constrain", insertText: "constrain(${1:value})", insertTextFormat: 2, sortText: "1" },
      ],
    },
    "cons",
  );
  assert.deepEqual(ghost, { label: "constrain", suffix: "train(value)" });
});

test("queries winc/lspServers and winc/lspRequest and caches server lookup", async () => {
  const calls: string[] = [];
  const bridge = new LspBridge({
    async request<T>(method: string) {
      calls.push(method);
      if (method === "winc/lspServers") {
        return { servers: [{ name: "typescript-language-server", encoding: "utf-16" }] } as T;
      }
      if (method === "winc/lspRequest") {
        return { result: [{ label: "createElement" }] } as T;
      }
      return null as T;
    },
  });

  const first = await bridge.getGhostSuggestion(1, 2, { line: 1, column: 7 }, "create", "create");
  const second = await bridge.getGhostSuggestion(1, 3, { line: 1, column: 7 }, "create", "create");
  assert.deepEqual(first, { label: "createElement", suffix: "Element" });
  assert.deepEqual(second, { label: "createElement", suffix: "Element" });
  assert.deepEqual(calls, ["winc/lspServers", "winc/lspRequest", "winc/lspRequest"]);
});

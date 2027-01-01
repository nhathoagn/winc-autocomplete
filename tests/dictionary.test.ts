import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LocalDictionary } from "../dist/dictionary.js";

test("loads dictionary JSON files and filters by language and prefix", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-dict-"));
  const dictPath = path.join(tmpDir, ".winc-autocomplete.json");
  writeFileSync(
    dictPath,
    JSON.stringify({
      entries: [
        {
          label: "trycatch",
          insertText: "try { $1 } catch (err) { $0 }",
          snippet: true,
          kind: "snippet",
          languages: ["typescript"],
        },
        {
          label: "defmain",
          kind: "snippet",
          languages: ["python"],
        },
        {
          label: "API_BASE_URL",
          kind: "constant",
        },
      ],
    }),
  );

  try {
    const dict = new LocalDictionary();
    const count = dict.loadFromFiles([dictPath, path.join(tmpDir, "missing.json")]);
    assert.equal(count, 3);

    const tsMatches = dict.match("try", "typescript");
    assert.equal(tsMatches.length, 1);
    assert.equal(tsMatches[0]?.label, "trycatch");
    assert.equal(tsMatches[0]?.kind, 15);
    assert.equal(tsMatches[0]?.snippet, true);

    assert.equal(dict.match("def", "typescript").length, 0);
    assert.equal(dict.match("def", "python")[0]?.label, "defmain");
    assert.equal(dict.match("api_", "python")[0]?.label, "API_BASE_URL");
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("supports top-level array dictionary format and exact-case boost", () => {
  const dict = new LocalDictionary();
  dict.setEntries([
    { label: "customerId", kind: "variable" },
    { label: "CustomerProfile", kind: "class" },
  ]);

  const matches = dict.match("Cust", "typescript");
  assert.equal(matches[0]?.label, "CustomerProfile");
  assert.equal(matches[1]?.label, "customerId");
});

test("matches language aliases such as typescriptreact <-> tsx", () => {
  const dict = new LocalDictionary();
  dict.setEntries([
    { label: "rfc", kind: "snippet", languages: ["tsx"] },
    { label: "jfc", kind: "snippet", languages: ["jsx"] },
    { label: "goerr", kind: "snippet", languages: ["go"] },
    { label: "shfmt", kind: "snippet", languages: ["bash"] },
  ]);

  assert.equal(dict.match("rf", "typescriptreact")[0]?.label, "rfc");
  assert.equal(dict.match("jf", "javascriptreact")[0]?.label, "jfc");
  assert.equal(dict.match("go", "golang")[0]?.label, "goerr");
  assert.equal(dict.match("sh", "shellscript")[0]?.label, "shfmt");
  assert.equal(dict.match("rf", "go").length, 0);
});

import assert from "node:assert/strict";
import test from "node:test";
import { DocumentStore } from "../dist/document-store.js";

test("opens document and applies sequential incremental edits", () => {
  const store = new DocumentStore();
  store.open({
    document: 1,
    revision: 1,
    name: "app.ts",
    language: "typescript",
    text: "const a = 1;\nconst b = 2;\n",
  });

  const result = store.change({
    document: 1,
    baseRevision: 1,
    revision: 2,
    changes: [
      { start: { line: 1, column: 11 }, end: { line: 1, column: 12 }, text: "10" },
      { start: { line: 2, column: 1 }, end: { line: 2, column: 1 }, text: "export " },
    ],
  });

  assert.equal(result.doc?.text, "const a = 10;\nexport const b = 2;\n");
  assert.deepEqual(result.lastEditEnd, { line: 2, column: 8 });
});

test("handles multi-line insert and surrogate-pair character columns", () => {
  const store = new DocumentStore();
  store.open({
    document: 2,
    revision: 1,
    name: "note.txt",
    language: "plaintext",
    text: "hi 🌍 end",
  });

  const result = store.change({
    document: 2,
    baseRevision: 1,
    revision: 2,
    changes: [
      { start: { line: 1, column: 5 }, end: { line: 1, column: 9 }, text: "\nworld!" },
    ],
  });

  assert.equal(result.doc?.text, "hi 🌍\nworld!");
  assert.deepEqual(result.lastEditEnd, { line: 2, column: 7 });
});

test("extracts line context and wordPrefix around cursor", () => {
  const store = new DocumentStore();
  store.open({
    document: 5,
    revision: 1,
    name: "service.ts",
    language: "typescript",
    text: "const url = process.env.API_BA;\n",
  });

  const ctx = store.getLineContext(5, { line: 1, column: 31 });
  assert.ok(ctx);
  assert.equal(ctx.wordPrefix, "API_BA");
  assert.equal(ctx.wordStartColumn, 25);
  assert.equal(ctx.afterCursor, ";");
});

test("getAllDocuments lists open docs and removes on close", () => {
  const store = new DocumentStore();
  store.open({ document: 4, revision: 1, text: "old" });
  assert.equal(store.getAllDocuments().length, 1);

  store.close(4);
  assert.equal(store.getAllDocuments().length, 0);
});

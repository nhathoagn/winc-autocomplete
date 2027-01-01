import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { WorkspaceIndex } from "../dist/workspace-index.js";

test("indexes workspace files, skips ignored folders, and extracts .env keys", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-ws-"));
  mkdirSync(path.join(tmpDir, "node_modules", "pkg"), { recursive: true });
  mkdirSync(path.join(tmpDir, "src"), { recursive: true });

  writeFileSync(path.join(tmpDir, ".env.local"), "DATABASE_URL=postgres://localhost\nREDIS_HOST=127.0.0.1\n");
  writeFileSync(path.join(tmpDir, "src", "service.ts"), "export function fetchUserProfile() {}\n");
  writeFileSync(path.join(tmpDir, "node_modules", "pkg", "ignored.js"), "function ignoredSecretToken() {}\n");

  try {
    const index = new WorkspaceIndex();
    const scanned = index.scanDirectory(tmpDir);
    assert.equal(scanned, 2);

    const envMatches = index.queryIdentifiers("DATA", 99, 10);
    assert.equal(envMatches[0]?.label, "DATABASE_URL");
    assert.equal(envMatches[0]?.kind, 21);

    const fnMatches = index.queryIdentifiers("fetchU", 99, 10);
    assert.equal(fnMatches[0]?.label, "fetchUserProfile");

    assert.equal(index.queryIdentifiers("ignoredS", 99, 10).length, 0);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("boosts frecency and prefers current-file identifiers", () => {
  const index = new WorkspaceIndex();
  index.indexOpenDocument({
    document: 1,
    revision: 1,
    name: "a.ts",
    path: null,
    language: "typescript",
    readOnly: false,
    text: "const userSessionToken = 1; const userSettingMap = 2;",
  });
  index.indexOpenDocument({
    document: 2,
    revision: 1,
    name: "b.ts",
    path: null,
    language: "typescript",
    readOnly: false,
    text: "const userSummary = 3;",
  });

  const before = index.queryIdentifiers("userS", 1, 5);
  assert.ok(before.length === 3);
  assert.equal(before[2]?.label, "userSummary");

  index.recordAccepted("userSummary");
  index.recordAccepted("userSummary");
  index.recordAccepted("userSummary");
  const after = index.queryIdentifiers("userS", 1, 5);
  assert.equal(after[0]?.label, "userSummary");
});

test("finds whole-line prefix ghost text in open documents", () => {
  const index = new WorkspaceIndex();
  index.indexOpenDocument({
    document: 1,
    revision: 1,
    name: "a.ts",
    path: null,
    language: "typescript",
    readOnly: false,
    text: "console.log('request completed successfully');\nconsole.log('req",
  });

  const ghost = index.findLineGhost("console.log('req", "", 1);
  assert.deepEqual(ghost, {
    label: "console.log('request completed successfully');",
    suffix: "uest completed successfully');",
  });

  assert.equal(index.findLineGhost("console.log('req", ");", 1), null);
});

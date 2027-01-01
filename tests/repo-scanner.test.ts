import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  extractRepoEntriesFromContent,
  parsePathList,
  scanExternalRepos,
} from "../dist/repo-scanner.js";

test("extracts high-signal exported declarations across TS, Python, Go, Rust, and .env", () => {
  const ts = extractRepoEntriesFromContent(
    [
      "export async function fetchOrderSummary() {}",
      "export class OrderService {}",
      "export interface OrderPayload {}",
      "export type OrderStatus = 'open' | 'done';",
      "export enum OrderKind { Normal }",
      "export const DEFAULT_TIMEOUT_MS = 5000;",
      "export const buildOrderKey = (id: string) => id;",
      "const localTempVar = 123;",
    ].join("\n"),
    "src/orders.ts",
    "shop-api",
  );
  const tsLabels = ts.map((e) => [e.label, e.kind, e.detail]);
  assert.deepEqual(tsLabels, [
    ["fetchOrderSummary", "function", "repo: shop-api"],
    ["OrderService", "class", "repo: shop-api"],
    ["OrderPayload", "interface", "repo: shop-api"],
    ["OrderStatus", "interface", "repo: shop-api"],
    ["OrderKind", "enum", "repo: shop-api"],
    ["DEFAULT_TIMEOUT_MS", "constant", "repo: shop-api"],
    ["buildOrderKey", "function", "repo: shop-api"],
  ]);

  const py = extractRepoEntriesFromContent(
    "def compute_invoice():\n    pass\ndef _private_helper():\n    pass\nclass InvoiceModel:\n    pass\nMAX_RETRY = 3\n",
    "billing.py",
    "py-svc",
  );
  assert.deepEqual(
    py.map((e) => e.label),
    ["compute_invoice", "InvoiceModel", "MAX_RETRY"],
  );

  const go = extractRepoEntriesFromContent(
    "func NewRouter() {}\nfunc (s *Server) HandleHealth() {}\nfunc privateFn() {}\ntype ServerConfig struct{}\ntype Store interface{}\n",
    "server.go",
    "go-api",
  );
  assert.deepEqual(
    go.map((e) => e.label),
    ["NewRouter", "HandleHealth", "ServerConfig", "Store"],
  );

  const rs = extractRepoEntriesFromContent(
    "pub async fn start_worker() {}\nfn hidden() {}\npub struct WorkerState {}\npub enum JobResult {}\npub trait JobRunner {}\n",
    "lib.rs",
    "rs-core",
  );
  assert.deepEqual(
    rs.map((e) => e.label),
    ["start_worker", "WorkerState", "JobResult", "JobRunner"],
  );

  const env = extractRepoEntriesFromContent("STRIPE_SECRET_KEY=xxx\n", ".env.example", "shop-api");
  assert.deepEqual(env, [
    { label: "STRIPE_SECRET_KEY", kind: "constant", detail: "repo: shop-api", languages: ["*"] },
  ]);
});

test("parsePathList handles newlines, commas, semicolons, and duplicates", () => {
  const list = parsePathList("/tmp/a\n/tmp/b, /tmp/a; /tmp/c");
  assert.deepEqual(list, ["/tmp/a", "/tmp/b", "/tmp/c"]);
});

test("scanExternalRepos skips ignored folders and scan-repos CLI supports --merge", () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-repos-"));
  const repoDir = path.join(tmpDir, "demo-repo");
  const outPath = path.join(tmpDir, "dict.json");

  mkdirSync(path.join(repoDir, "src"), { recursive: true });
  mkdirSync(path.join(repoDir, "node_modules", "dep"), { recursive: true });
  writeFileSync(path.join(repoDir, "src", "api.ts"), "export function loadCustomerBilling() {}\n");
  writeFileSync(path.join(repoDir, "node_modules", "dep", "index.js"), "export function ignoredDepFn() {}\n");

  try {
    const scan = scanExternalRepos([repoDir]);
    assert.equal(scan.reposScanned, 1);
    assert.equal(scan.filesScanned, 1);
    assert.deepEqual(
      scan.entries.map((e) => e.label),
      ["loadCustomerBilling"],
    );

    writeFileSync(outPath, JSON.stringify({ entries: [{ label: "customPinnedEntry", kind: "snippet" }] }));
    execFileSync(
      "node",
      [path.resolve("dist/scan-repos.js"), repoDir, "-o", outPath, "--merge"],
      { encoding: "utf8" },
    );

    const written = JSON.parse(readFileSync(outPath, "utf8")) as { entries: Array<{ label: string }> };
    assert.deepEqual(
      written.entries.map((e) => e.label),
      ["customPinnedEntry", "loadCustomerBilling"],
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("expands parent folder containing multiple cloned git repos including markdown docs", () => {
  const parentDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-parent-"));
  const codeRepo = path.join(parentDir, "api-kit");
  const docsRepo = path.join(parentDir, "ts-guides");

  mkdirSync(path.join(codeRepo, ".git"), { recursive: true });
  mkdirSync(path.join(codeRepo, "src"), { recursive: true });
  mkdirSync(path.join(docsRepo, ".git"), { recursive: true });

  writeFileSync(path.join(codeRepo, "src", "client.ts"), "export function createApiKit() {}\n");
  writeFileSync(
    path.join(docsRepo, "patterns.md"),
    "## Guarded Parse JSON\nParses JSON safely.\n\n```ts\nexport function safeParseJson(raw: string) {\n  return JSON.parse(raw);\n}\n```\n",
  );

  try {
    const scan = scanExternalRepos([parentDir]);
    assert.equal(scan.reposScanned, 2);
    assert.equal(scan.filesScanned, 2);

    const apiEntry = scan.entries.find((e) => e.label === "createApiKit");
    const docsEntry = scan.entries.find((e) => e.label === "safeParseJson");
    assert.equal(apiEntry?.detail, "repo: api-kit");
    assert.equal(docsEntry?.detail, "docs: ts-guides");
    assert.equal(docsEntry?.snippet, false);
    assert.equal(docsEntry?.documentation, "Parses JSON safely.");
  } finally {
    rmSync(parentDir, { recursive: true, force: true });
  }
});

test("extracts php, vue, and svelte declarations and skips localized markdown", () => {
  const php = extractRepoEntriesFromContent(
    [
      "final readonly class CreateInvoiceDto {}",
      "interface PaymentGateway {}",
      "trait HasUuid {}",
      "enum InvoiceStatus: string { case Paid = 'paid'; }",
      "public function chargeCustomer(int $cents): void {}",
      "public function __construct() {}",
    ].join("\n"),
    "app/Billing/CreateInvoiceDto.php",
    "billing-php",
  );
  assert.deepEqual(
    php.map((e) => [e.label, e.kind, e.languages]),
    [
      ["CreateInvoiceDto", "class", ["php"]],
      ["PaymentGateway", "interface", ["php"]],
      ["HasUuid", "interface", ["php"]],
      ["InvoiceStatus", "enum", ["php"]],
      ["chargeCustomer", "function", ["php"]],
    ],
  );

  const vue = extractRepoEntriesFromContent(
    "<script lang=\"ts\">\nexport type CardVariant = 'solid' | 'ghost';\n</script>\n<template><div /></template>",
    "Card.vue",
    "ui-kit",
  );
  assert.deepEqual(
    vue.map((e) => [e.label, e.kind, e.languages]),
    [["CardVariant", "interface", ["vue"]]],
  );

  const svelte = extractRepoEntriesFromContent(
    "<script lang=\"ts\">\nexport interface ToastItem { id: string }\n</script>\n<div />",
    "Toast.svelte",
    "ui-kit",
  );
  assert.deepEqual(
    svelte.map((e) => [e.label, e.kind, e.languages]),
    [["ToastItem", "interface", ["svelte"]]],
  );

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "winc-ac-i18n-"));
  mkdirSync(path.join(tmpDir, "translations"), { recursive: true });
  writeFileSync(
    path.join(tmpDir, "guide.md"),
    "## Valid Helper\n```ts\nexport function keepHelper() {}\n```\n",
  );
  writeFileSync(
    path.join(tmpDir, "README.pt-BR.md"),
    "## Portuguese Copy\n```ts\nexport function skipLocalized() {}\n```\n",
  );
  writeFileSync(
    path.join(tmpDir, "translations", "extra.md"),
    "## Translated Copy\n```ts\nexport function skipTranslationsDir() {}\n```\n",
  );

  try {
    const scan = scanExternalRepos([tmpDir]);
    assert.deepEqual(
      scan.entries.map((e) => e.label),
      ["keepHelper"],
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { extractMarkdownEntries } from "../dist/markdown-extractor.js";

test("extracts language-tagged snippets with symbol names, heading slugs, and documentation", () => {
  const md = [
    "# React & Shell Patterns",
    "",
    "## Safe Fetch Wrapper",
    "Wraps **fetch** with an explicit timeout signal. See [AbortController](https://example.com).",
    "",
    "```ts",
    "export async function fetchWithTimeout(url: string) {",
    "  return fetch(`${url}`);",
    "}",
    "```",
    "",
    "## Clean Docker Cache",
    "Removes dangling images safely.",
    "",
    "```bash",
    "docker system prune -f && echo $HOME",
    "```",
    "",
    "## Example",
    "```sql",
    "SELECT id, email FROM users WHERE active = true;",
    "```",
    "",
    "## Untagged Block",
    "```",
    "should be ignored",
    "```",
    "",
    "## Oversized Snippet",
    "```python",
    ...Array.from({ length: 25 }, (_, i) => `value_${i} = ${i}`),
    "```",
  ].join("\n");

  const entries = extractMarkdownEntries(md, "best-practices");
  assert.equal(entries.length, 2);

  assert.deepEqual(entries[0], {
    label: "fetchWithTimeout",
    insertText: "export async function fetchWithTimeout(url: string) {\n  return fetch(`${url}`);\n}",
    snippet: false,
    kind: "snippet",
    detail: "docs: best-practices",
    documentation: "Wraps fetch with an explicit timeout signal. See AbortController.",
    languages: ["typescript", "tsx"],
  });

  assert.deepEqual(entries[1], {
    label: "clean-docker-cache",
    insertText: "docker system prune -f && echo $HOME",
    snippet: false,
    kind: "snippet",
    detail: "docs: best-practices",
    documentation: "Removes dangling images safely.",
    languages: ["shell", "bash", "sh"],
  });
});

test("supports tilde fences and deduplicates labels within a file", () => {
  const md = [
    "## Retry Policy",
    "~~~py",
    "def retry_call(fn):",
    "    return fn()",
    "~~~",
    "~~~py",
    "def retry_call(fn):",
    "    return fn()",
    "~~~",
  ].join("\n");

  const entries = extractMarkdownEntries(md, "py-docs");
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.label, "retry_call");
  assert.deepEqual(entries[0]?.languages, ["python"]);
});

test("extracts vue, svelte, and php snippets and rejects anti-pattern noise", () => {
  const md = [
    "## User Card",
    "Typed Vue component.",
    "```vue",
    "<script setup lang=\"ts\">",
    "defineProps<{ name: string }>();",
    "</script>",
    "```",
    "",
    "## Counter Rune",
    "Svelte 5 counter.",
    "```svelte",
    "<script lang=\"ts\">",
    "let count = $state(0);",
    "</script>",
    "```",
    "",
    "## Money DTO",
    "Readonly PHP DTO.",
    "```php",
    "final readonly class MoneyDto {",
    "    public function __construct(public int $amount) {}",
    "}",
    "```",
    "",
    "## Avoid Mental Mapping",
    "```ts",
    "const u = getUser();",
    "```",
    "",
    "## Bad Example",
    "```ts",
    "// Bad: magic timeout",
    "setTimeout(restart, 86400000);",
    "```",
    "",
    "## Install Repo",
    "```bash",
    "git clone https://example.com/repo.git",
    "```",
    "",
    "## Folder Layout",
    "```bash",
    "src/",
    "+-- api",
    "+-- components",
    "```",
    "",
    "## Update",
    "```ts",
    "put(state, 'a', 1);",
    "```",
  ].join("\n");

  const entries = extractMarkdownEntries(md, "guides");
  assert.deepEqual(
    entries.map((e) => ({ label: e.label, languages: e.languages })),
    [
      { label: "user-card", languages: ["vue"] },
      { label: "counter-rune", languages: ["svelte"] },
      { label: "MoneyDto", languages: ["php"] },
    ],
  );
});

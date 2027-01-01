# Changelog

## 0.2.0

- Replaced AI/LLM API backend with a zero-dependency all-in-one local autocomplete engine.
- Added workspace identifier & `.env` key indexer with frecency ranking and whole-line ghost text matching.
- Added custom JSON dictionary/rules support (`.winc-autocomplete.json` and `dictionaryPath` setting).
- Added external repo symbol scanning via both `npm run scan-repos` CLI and `extraScanPaths` plugin setting (JS/TS, Python, Go, Rust, `.env*`, and `.md`/`.mdx` docs/best-practices code blocks with parent-folder auto-expansion).
- Added Winc LSP bridge (`winc/lspServers` + `winc/lspRequest`) for inline ghost text from active language servers.
- Added native popup completion handler (`winc/completion`) via JSON-RPC request/response support.

## 0.1.0

- Initial AI inline ghost-text autocomplete release.

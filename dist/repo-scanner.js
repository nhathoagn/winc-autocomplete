import { readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractMarkdownEntries } from "./markdown-extractor.js";
const IGNORED_DIRS = new Set([
    ".git",
    "node_modules",
    "dist",
    "build",
    ".next",
    "target",
    "vendor",
    "__pycache__",
    ".venv",
    "coverage",
    "translations",
    "i18n",
    "locales",
]);
const BINARY_EXTENSIONS = new Set([
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".icns",
    ".pdf",
    ".zip",
    ".tar",
    ".gz",
    ".7z",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
    ".mp3",
    ".mp4",
    ".mov",
    ".wav",
    ".exe",
    ".dylib",
    ".so",
    ".dll",
    ".wasm",
    ".sqlite",
    ".db",
    ".lockb",
]);
const JS_TS_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const SFC_EXTENSIONS = new Set([".vue", ".svelte"]);
const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx"]);
const JS_TS_LANGS = ["javascript", "typescript", "jsx", "tsx"];
const LOCALIZED_MARKDOWN_RE = /\.[a-z]{2}(?:-[A-Za-z]{2,4})?\.mdx?$/i;
const SCRIPT_BLOCK_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
const PHP_TYPE_RE = /^\s*(?:(?:final|abstract|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]{2,})/gm;
const PHP_FN_RE = /^\s*(?:(?:public|protected|private|static|final|abstract)\s+)*function\s+([A-Za-z][A-Za-z0-9_]{2,})\s*\(/gm;
const TS_EXPORT_FN_RE = /^\s*export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]{2,})/gm;
const TS_EXPORT_CLASS_RE = /^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/gm;
const TS_EXPORT_IFACE_RE = /^\s*export\s+(?:interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/gm;
const TS_EXPORT_ENUM_RE = /^\s*export\s+(?:const\s+)?enum\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/gm;
const TS_EXPORT_VAR_RE = /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]{2,})\s*(?::[^=\n]+)?=\s*(.*)$/gm;
const PY_DEF_RE = /^def\s+([A-Za-z][A-Za-z0-9_]{2,})|^async\s+def\s+([A-Za-z][A-Za-z0-9_]{2,})/gm;
const PY_CLASS_RE = /^class\s+([A-Za-z][A-Za-z0-9_]{2,})/gm;
const PY_CONST_RE = /^([A-Z][A-Z0-9_]{2,})\s*=/gm;
const GO_FUNC_RE = /^func\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]{1,})\s*\(/gm;
const GO_STRUCT_RE = /^type\s+([A-Z][A-Za-z0-9_]{1,})\s+struct\b/gm;
const GO_IFACE_RE = /^type\s+([A-Z][A-Za-z0-9_]{1,})\s+interface\b/gm;
const RS_FN_RE = /^pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{2,})/gm;
const RS_STRUCT_RE = /^pub(?:\([^)]*\))?\s+struct\s+([A-Za-z_][A-Za-z0-9_]{2,})/gm;
const RS_ENUM_RE = /^pub(?:\([^)]*\))?\s+enum\s+([A-Za-z_][A-Za-z0-9_]{2,})/gm;
const RS_TRAIT_RE = /^pub(?:\([^)]*\))?\s+trait\s+([A-Za-z_][A-Za-z0-9_]{2,})/gm;
const ENV_KEY_RE = /^(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=/gm;
const UPPER_CONST_RE = /^[A-Z][A-Z0-9_]+$/;
const ARROW_OR_FN_RE = /^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>|^function\b/;
export function expandHomePath(rawPath) {
    const trimmed = rawPath.trim();
    if (trimmed === "~")
        return os.homedir();
    if (trimmed.startsWith("~/"))
        return path.join(os.homedir(), trimmed.slice(2));
    return trimmed;
}
export function parsePathList(raw) {
    if (!raw.trim())
        return [];
    const seen = new Set();
    const result = [];
    for (const part of raw.split(/[\r\n,;]+/)) {
        const expanded = expandHomePath(part);
        if (!expanded || seen.has(expanded))
            continue;
        seen.add(expanded);
        result.push(expanded);
    }
    return result;
}
export function extractRepoEntriesFromContent(content, filePath, repoName) {
    const baseName = path.basename(filePath);
    const ext = path.extname(baseName).toLowerCase();
    const detail = `repo: ${repoName}`;
    const found = [];
    const seen = new Set();
    const push = (label, kind, languages) => {
        if (!label || label.length < 3 || label.length > 80)
            return;
        if (seen.has(label))
            return;
        seen.add(label);
        found.push({ label, kind, detail, languages });
    };
    if (baseName.startsWith(".env")) {
        collectMatches(content, ENV_KEY_RE, (m) => push(m[1] ?? "", "constant", ["*"]));
        return found;
    }
    if (JS_TS_EXTENSIONS.has(ext)) {
        extractJsTsDeclarations(content, (label, kind) => push(label, kind, JS_TS_LANGS));
        return found;
    }
    if (SFC_EXTENSIONS.has(ext)) {
        const lang = ext === ".vue" ? "vue" : "svelte";
        SCRIPT_BLOCK_RE.lastIndex = 0;
        let scriptMatch;
        while ((scriptMatch = SCRIPT_BLOCK_RE.exec(content)) !== null) {
            extractJsTsDeclarations(scriptMatch[1] ?? "", (label, kind) => push(label, kind, [lang]));
        }
        return found;
    }
    if (ext === ".php") {
        collectMatches(content, PHP_TYPE_RE, (m) => {
            const keyword = (m[1] ?? "class").toLowerCase();
            const kind = keyword === "trait" ? "interface" : keyword;
            push(m[2] ?? "", kind, ["php"]);
        });
        collectMatches(content, PHP_FN_RE, (m) => {
            const name = m[1] ?? "";
            if (name.startsWith("__"))
                return;
            push(name, "function", ["php"]);
        });
        return found;
    }
    if (ext === ".py") {
        collectMatches(content, PY_DEF_RE, (m) => push(m[1] ?? m[2] ?? "", "function", ["python"]));
        collectMatches(content, PY_CLASS_RE, (m) => push(m[1] ?? "", "class", ["python"]));
        collectMatches(content, PY_CONST_RE, (m) => push(m[1] ?? "", "constant", ["python"]));
        return found;
    }
    if (ext === ".go") {
        collectMatches(content, GO_FUNC_RE, (m) => push(m[1] ?? "", "function", ["go"]));
        collectMatches(content, GO_STRUCT_RE, (m) => push(m[1] ?? "", "struct", ["go"]));
        collectMatches(content, GO_IFACE_RE, (m) => push(m[1] ?? "", "interface", ["go"]));
        return found;
    }
    if (ext === ".rs") {
        collectMatches(content, RS_FN_RE, (m) => push(m[1] ?? "", "function", ["rust"]));
        collectMatches(content, RS_STRUCT_RE, (m) => push(m[1] ?? "", "struct", ["rust"]));
        collectMatches(content, RS_ENUM_RE, (m) => push(m[1] ?? "", "enum", ["rust"]));
        collectMatches(content, RS_TRAIT_RE, (m) => push(m[1] ?? "", "interface", ["rust"]));
        return found;
    }
    if (MARKDOWN_EXTENSIONS.has(ext)) {
        return extractMarkdownEntries(content, repoName);
    }
    return found;
}
export function scanExternalRepos(repoPaths, options = {}) {
    const maxFilesPerRepo = options.maxFilesPerRepo ?? 500;
    const maxFileBytes = options.maxFileBytes ?? 256 * 1024;
    const maxEntriesPerRepo = options.maxEntriesPerRepo ?? 2000;
    const expandParentDirs = options.expandParentDirs ?? true;
    const allEntries = [];
    const globalSeen = new Set();
    let totalFiles = 0;
    let reposScanned = 0;
    const targets = [];
    for (const rawRepoPath of repoPaths) {
        const resolved = path.resolve(expandHomePath(rawRepoPath));
        if (expandParentDirs) {
            targets.push(...expandParentDirectory(resolved));
        }
        else {
            targets.push(resolved);
        }
    }
    for (const repoRoot of targets) {
        let rootStats;
        try {
            rootStats = statSync(repoRoot);
        }
        catch {
            continue;
        }
        if (!rootStats.isDirectory())
            continue;
        const repoName = path.basename(repoRoot) || repoRoot;
        const repoSeen = new Set();
        let repoFiles = 0;
        let repoEntries = 0;
        const visit = (dir) => {
            if (repoFiles >= maxFilesPerRepo || repoEntries >= maxEntriesPerRepo)
                return;
            let dirEntries;
            try {
                dirEntries = readdirSync(dir, { withFileTypes: true });
            }
            catch {
                return;
            }
            for (const item of dirEntries) {
                if (repoFiles >= maxFilesPerRepo || repoEntries >= maxEntriesPerRepo)
                    return;
                const fullPath = path.join(dir, item.name);
                if (item.isDirectory()) {
                    if (IGNORED_DIRS.has(item.name))
                        continue;
                    visit(fullPath);
                    continue;
                }
                if (!item.isFile())
                    continue;
                const ext = path.extname(item.name).toLowerCase();
                if (BINARY_EXTENSIONS.has(ext))
                    continue;
                if (MARKDOWN_EXTENSIONS.has(ext) && LOCALIZED_MARKDOWN_RE.test(item.name))
                    continue;
                if (!item.name.startsWith(".env") && !isSupportedSourceExtension(ext))
                    continue;
                let size;
                try {
                    size = statSync(fullPath).size;
                }
                catch {
                    continue;
                }
                if (size === 0 || size > maxFileBytes)
                    continue;
                let content;
                try {
                    content = readFileSync(fullPath, "utf8");
                }
                catch {
                    continue;
                }
                if (content.includes("\u0000"))
                    continue;
                repoFiles++;
                totalFiles++;
                const extracted = extractRepoEntriesFromContent(content, fullPath, repoName);
                for (const entry of extracted) {
                    if (repoEntries >= maxEntriesPerRepo)
                        break;
                    if (repoSeen.has(entry.label) || globalSeen.has(entry.label))
                        continue;
                    repoSeen.add(entry.label);
                    globalSeen.add(entry.label);
                    allEntries.push(entry);
                    repoEntries++;
                }
            }
        };
        visit(repoRoot);
        reposScanned++;
    }
    return {
        entries: allEntries,
        filesScanned: totalFiles,
        reposScanned,
    };
}
function extractJsTsDeclarations(content, emit) {
    collectMatches(content, TS_EXPORT_FN_RE, (m) => emit(m[1] ?? "", "function"));
    collectMatches(content, TS_EXPORT_CLASS_RE, (m) => emit(m[1] ?? "", "class"));
    collectMatches(content, TS_EXPORT_IFACE_RE, (m) => emit(m[1] ?? "", "interface"));
    collectMatches(content, TS_EXPORT_ENUM_RE, (m) => emit(m[1] ?? "", "enum"));
    collectMatches(content, TS_EXPORT_VAR_RE, (m) => {
        const name = m[1] ?? "";
        const rhs = (m[2] ?? "").trim();
        const kind = UPPER_CONST_RE.test(name)
            ? "constant"
            : ARROW_OR_FN_RE.test(rhs)
                ? "function"
                : "variable";
        emit(name, kind);
    });
}
function isSupportedSourceExtension(ext) {
    return (JS_TS_EXTENSIONS.has(ext) ||
        SFC_EXTENSIONS.has(ext) ||
        MARKDOWN_EXTENSIONS.has(ext) ||
        ext === ".py" ||
        ext === ".go" ||
        ext === ".rs" ||
        ext === ".php");
}
function expandParentDirectory(rootPath) {
    let entries;
    try {
        entries = readdirSync(rootPath, { withFileTypes: true });
    }
    catch {
        return [rootPath];
    }
    const hasGitAtRoot = entries.some((entry) => entry.name === ".git");
    if (hasGitAtRoot)
        return [rootPath];
    const childDirs = [];
    let hasRootSourceFile = false;
    let hasChildGitRepo = false;
    for (const entry of entries) {
        if (entry.isDirectory()) {
            if (IGNORED_DIRS.has(entry.name))
                continue;
            const fullChild = path.join(rootPath, entry.name);
            childDirs.push(fullChild);
            try {
                if (statSync(path.join(fullChild, ".git")).isDirectory()) {
                    hasChildGitRepo = true;
                }
            }
            catch {
            }
            continue;
        }
        if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (entry.name.startsWith(".env") || isSupportedSourceExtension(ext)) {
                hasRootSourceFile = true;
            }
        }
    }
    if (hasChildGitRepo || (!hasRootSourceFile && childDirs.length >= 2)) {
        return childDirs;
    }
    return [rootPath];
}
function collectMatches(content, pattern, onMatch) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(content)) !== null) {
        onMatch(match);
    }
}

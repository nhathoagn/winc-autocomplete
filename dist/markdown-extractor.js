const LANG_MAP = {
    ts: ["typescript", "tsx"],
    typescript: ["typescript", "tsx"],
    tsx: ["tsx", "typescript"],
    js: ["javascript", "jsx", "typescript", "tsx"],
    javascript: ["javascript", "jsx", "typescript", "tsx"],
    mjs: ["javascript", "jsx", "typescript", "tsx"],
    cjs: ["javascript", "jsx", "typescript", "tsx"],
    jsx: ["jsx", "javascript", "tsx"],
    py: ["python"],
    python: ["python"],
    go: ["go"],
    golang: ["go"],
    rs: ["rust"],
    rust: ["rust"],
    sh: ["shell", "bash", "sh"],
    bash: ["shell", "bash", "sh"],
    zsh: ["shell", "bash", "sh"],
    shell: ["shell", "bash", "sh"],
    sql: ["sql"],
    postgres: ["sql"],
    postgresql: ["sql"],
    mysql: ["sql"],
    yaml: ["yaml"],
    yml: ["yaml"],
    json: ["json", "jsonc"],
    jsonc: ["json", "jsonc"],
    dockerfile: ["dockerfile"],
    docker: ["dockerfile"],
    css: ["css", "scss"],
    scss: ["css", "scss"],
    html: ["html"],
    vue: ["vue"],
    svelte: ["svelte"],
    php: ["php"],
};
const LOW_QUALITY_LABELS = new Set([
    "read",
    "write",
    "update",
    "delete",
    "create",
    "getting",
    "setting",
    "workflow",
    "component",
    "print",
    "between",
    "example-pattern",
    "setup-commands",
    "get-started",
]);
const ANTI_PATTERN_CODE_RE = /\/\/\s*(?:bad|avoid|don't|do not|instead of this|wrong)\b|#\s*(?:bad|avoid)\b|❌/i;
const ANTI_PATTERN_HEADING_RE = /^(?:bad|avoid|dont|do-not)(?:-|$)/i;
const SHELL_BOILERPLATE_RE = /^\s*(?:git clone|npm (?:install|i)|pnpm add|yarn add)\b/m;
const ASCII_TREE_RE = /^\s*(?:\+--|├──|└──|\|\s+--)/m;
const GENERIC_HEADINGS = new Set([
    "example",
    "examples",
    "usage",
    "output",
    "note",
    "notes",
    "installation",
    "setup",
    "overview",
    "introduction",
    "license",
    "changelog",
]);
const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*$/;
const FENCE_OPEN_RE = /^(`{3,}|~{3,})\s*([A-Za-z0-9_+-]+)?/;
const PRIMARY_DECL_PATTERNS = [
    /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]{2,})/m,
    /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/m,
    /^\s*(?:export\s+)?(?:interface|type)\s+([A-Za-z_$][A-Za-z0-9_$]{2,})/m,
    /^\s*(?:async\s+)?def\s+([A-Za-z][A-Za-z0-9_]{2,})/m,
    /^\s*func\s+(?:\([^)]+\)\s+)?([A-Za-z][A-Za-z0-9_]{2,})\s*\(/m,
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{2,})/m,
    /^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]{2,})/m,
    /^\s*(?:public\s+|protected\s+|private\s+|static\s+)*function\s+([A-Za-z][A-Za-z0-9_]{2,})\s*\(/m,
];
export function extractMarkdownEntries(content, sourceName, options = {}) {
    const maxLines = options.maxLines ?? 20;
    const maxChars = options.maxChars ?? 1200;
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const entries = [];
    const seen = new Set();
    let heading = "";
    let proseLines = [];
    let proseDone = false;
    let inFence = false;
    let fenceChar = "";
    let fenceLen = 0;
    let fenceLang = "";
    let fenceBody = [];
    const flushProse = () => {
        if (proseLines.length === 0)
            return undefined;
        const text = stripInlineMarkdown(proseLines.join(" ").trim());
        if (!text)
            return undefined;
        return text.length > 240 ? `${text.slice(0, 237).trimEnd()}...` : text;
    };
    for (const rawLine of lines) {
        if (inFence) {
            const trimmedEnd = rawLine.trim();
            const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
            if (closeRe.test(trimmedEnd)) {
                inFence = false;
                const languages = LANG_MAP[fenceLang.toLowerCase()];
                const code = fenceBody.join("\n").trim();
                const lineCount = fenceBody.length;
                if (languages && code.length > 0 && lineCount >= 1 && lineCount <= maxLines && code.length <= maxChars) {
                    const label = pickLabel(code, heading);
                    if (label && !seen.has(label) && !isLowQualityBlock(code, heading, label)) {
                        seen.add(label);
                        const documentation = flushProse();
                        const entry = {
                            label,
                            insertText: code,
                            snippet: false,
                            kind: "snippet",
                            detail: `docs: ${sourceName}`,
                            languages,
                        };
                        if (documentation)
                            entry.documentation = documentation;
                        entries.push(entry);
                    }
                }
                fenceLang = "";
                fenceBody = [];
            }
            else {
                fenceBody.push(rawLine);
            }
            continue;
        }
        const fenceMatch = FENCE_OPEN_RE.exec(rawLine.trim());
        if (fenceMatch) {
            const marker = fenceMatch[1] ?? "```";
            fenceChar = marker[0] ?? "`";
            fenceLen = marker.length;
            fenceLang = fenceMatch[2] ?? "";
            fenceBody = [];
            inFence = true;
            continue;
        }
        const headingMatch = HEADING_RE.exec(rawLine.trim());
        if (headingMatch) {
            heading = stripInlineMarkdown(headingMatch[1] ?? "");
            proseLines = [];
            proseDone = false;
            continue;
        }
        const trimmed = rawLine.trim();
        if (!trimmed) {
            if (proseLines.length > 0)
                proseDone = true;
            continue;
        }
        if (!proseDone && !isMarkdownStructuralLine(trimmed)) {
            proseLines.push(trimmed);
        }
    }
    return entries;
}
function pickLabel(code, heading) {
    for (const pattern of PRIMARY_DECL_PATTERNS) {
        const match = pattern.exec(code);
        const name = match?.[1];
        if (name && name.length >= 3 && name.length <= 64) {
            return name;
        }
    }
    const slug = slugifyHeading(heading);
    if (!slug || GENERIC_HEADINGS.has(slug))
        return null;
    return slug;
}
function slugifyHeading(heading) {
    const cleaned = heading
        .toLowerCase()
        .replace(/đ/g, "d")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9\s-]/g, " ")
        .trim()
        .replace(/\s+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-+|-+$/g, "");
    if (cleaned.length < 3)
        return "";
    if (cleaned.length <= 48)
        return cleaned;
    return cleaned.slice(0, 48).replace(/-+[^-]*$/, "").replace(/-+$/, "");
}
function stripInlineMarkdown(text) {
    return text
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/\*([^*]+)\*/g, "$1")
        .replace(/__([^_]+)__/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
}
function isMarkdownStructuralLine(line) {
    return (line.startsWith("-") ||
        line.startsWith("*") ||
        line.startsWith(">") ||
        line.startsWith("|") ||
        /^\d+\.\s/.test(line));
}
function isLowQualityBlock(code, heading, label) {
    const lowerLabel = label.toLowerCase();
    if (LOW_QUALITY_LABELS.has(lowerLabel))
        return true;
    const headingSlug = slugifyHeading(heading);
    if (ANTI_PATTERN_HEADING_RE.test(headingSlug))
        return true;
    if (ANTI_PATTERN_CODE_RE.test(code) || ANTI_PATTERN_CODE_RE.test(heading))
        return true;
    if (SHELL_BOILERPLATE_RE.test(code))
        return true;
    if (ASCII_TREE_RE.test(code))
        return true;
    return false;
}

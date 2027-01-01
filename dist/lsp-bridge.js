export function toLspColumn(lineText, oneBasedCharCol, encoding = "utf-16") {
    const chars = Array.from(lineText);
    const clamped = Math.max(0, Math.min(oneBasedCharCol - 1, chars.length));
    const prefix = chars.slice(0, clamped).join("");
    const normalized = encoding.toLowerCase();
    if (normalized === "utf-8") {
        return Buffer.byteLength(prefix, "utf8");
    }
    if (normalized === "utf-32") {
        return clamped;
    }
    return prefix.length;
}
export function stripSnippetPlaceholders(text) {
    return text
        .replace(/\$\{\d+:([^}]*)\}/g, "$1")
        .replace(/\$\{\d+\}/g, "")
        .replace(/\$\d+/g, "")
        .replace(/\\([\\$}])/g, "$1");
}
export function extractGhostSuffixFromLsp(result, wordPrefix) {
    if (!result || !wordPrefix)
        return null;
    const rawItems = extractItems(result);
    if (rawItems.length === 0)
        return null;
    const lowerPrefix = wordPrefix.toLowerCase();
    const candidates = [];
    for (const raw of rawItems) {
        if (!isRecord(raw) || typeof raw.label !== "string")
            continue;
        const rawInsert = typeof raw.insertText === "string" ? raw.insertText : raw.label;
        const isSnippet = raw.insertTextFormat === 2;
        const insert = isSnippet ? stripSnippetPlaceholders(rawInsert) : rawInsert;
        const filterKey = typeof raw.filterText === "string" ? raw.filterText : raw.label;
        if (!insert.toLowerCase().startsWith(lowerPrefix) && !filterKey.toLowerCase().startsWith(lowerPrefix)) {
            continue;
        }
        if (!insert.toLowerCase().startsWith(lowerPrefix))
            continue;
        const suffix = insert.slice(wordPrefix.length);
        if (!suffix)
            continue;
        candidates.push({
            label: raw.label,
            insert,
            sortKey: typeof raw.sortText === "string" ? raw.sortText : raw.label,
            exactCase: insert.startsWith(wordPrefix),
        });
    }
    if (candidates.length === 0)
        return null;
    candidates.sort((a, b) => {
        if (a.exactCase !== b.exactCase)
            return a.exactCase ? -1 : 1;
        return a.sortKey.localeCompare(b.sortKey);
    });
    const top = candidates[0];
    if (!top)
        return null;
    const suffix = top.insert.slice(wordPrefix.length);
    return suffix ? { label: top.label, suffix } : null;
}
export class LspBridge {
    rpc;
    serverCache = new Map();
    constructor(rpc) {
        this.rpc = rpc;
    }
    clearDocument(document) {
        this.serverCache.delete(document);
    }
    async getGhostSuggestion(document, revision, position, lineText, wordPrefix, timeoutMs = 300) {
        if (!wordPrefix)
            return null;
        const server = await this.getPrimaryServer(document);
        if (!server)
            return null;
        const character = toLspColumn(lineText, position.column, server.encoding);
        try {
            const response = await this.rpc.request("winc/lspRequest", {
                document,
                revision,
                method: "textDocument/completion",
                server: server.name,
                params: {
                    position: {
                        line: Math.max(0, position.line - 1),
                        character,
                    },
                },
            }, timeoutMs);
            if (!response)
                return null;
            return extractGhostSuffixFromLsp(response.result, wordPrefix);
        }
        catch {
            return null;
        }
    }
    async getPrimaryServer(document) {
        if (this.serverCache.has(document)) {
            return this.serverCache.get(document) ?? null;
        }
        try {
            const reply = await this.rpc.request("winc/lspServers", { document }, 250);
            const servers = Array.isArray(reply?.servers) ? reply.servers : [];
            const first = servers[0];
            if (isRecord(first) && typeof first.name === "string") {
                const info = {
                    name: first.name,
                    encoding: typeof first.encoding === "string" ? first.encoding : "utf-16",
                };
                this.serverCache.set(document, info);
                return info;
            }
            this.serverCache.set(document, null);
            return null;
        }
        catch {
            return null;
        }
    }
}
function extractItems(result) {
    if (Array.isArray(result))
        return result;
    if (isRecord(result) && Array.isArray(result.items))
        return result.items;
    return [];
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

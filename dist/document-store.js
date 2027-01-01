export class DocumentStore {
    docs = new Map();
    open(params) {
        const record = {
            document: params.document,
            revision: params.revision,
            name: params.name ?? "untitled",
            path: params.path ?? null,
            language: params.language ?? "plaintext",
            readOnly: params.readOnly ?? false,
            text: params.text,
        };
        this.docs.set(record.document, record);
        return record;
    }
    change(params) {
        const existing = this.docs.get(params.document);
        if (!existing) {
            if (typeof params.text === "string") {
                const created = this.open({
                    document: params.document,
                    revision: params.revision,
                    text: params.text,
                });
                return { doc: created, lastEditEnd: null };
            }
            return { doc: null, lastEditEnd: null };
        }
        if (typeof params.text === "string") {
            existing.text = params.text;
            existing.revision = params.revision;
            return { doc: existing, lastEditEnd: null };
        }
        let text = existing.text;
        let lastEditEnd = null;
        for (const edit of params.changes ?? []) {
            const applied = applyTextChange(text, edit);
            text = applied.text;
            lastEditEnd = applied.endPosition;
        }
        existing.text = text;
        existing.revision = params.revision;
        return { doc: existing, lastEditEnd };
    }
    close(document) {
        this.docs.delete(document);
    }
    get(document) {
        return this.docs.get(document);
    }
    getAllDocuments() {
        return Array.from(this.docs.values());
    }
    getLineContext(document, position) {
        const doc = this.docs.get(document);
        if (!doc)
            return null;
        const lines = splitLines(doc.text);
        const maxLine = Math.max(1, lines.length);
        const lineIdx = clamp(position.line, 1, maxLine) - 1;
        const lineText = lines[lineIdx] ?? "";
        const chars = Array.from(lineText);
        const colIdx = clamp(position.column - 1, 0, chars.length);
        const beforeCursor = chars.slice(0, colIdx).join("");
        const afterCursor = chars.slice(colIdx).join("");
        const match = /[A-Za-z0-9_$-]+$/.exec(beforeCursor);
        const wordPrefix = match ? match[0] : "";
        const wordStartColumn = colIdx - Array.from(wordPrefix).length + 1;
        return {
            lineText,
            beforeCursor,
            afterCursor,
            wordPrefix,
            wordStartColumn,
        };
    }
    getContext(document, position, contextLines) {
        const doc = this.docs.get(document);
        if (!doc)
            return null;
        const lines = splitLines(doc.text);
        const maxLine = Math.max(1, lines.length);
        const lineIdx = clamp(position.line, 1, maxLine) - 1;
        const currentLine = lines[lineIdx] ?? "";
        const chars = Array.from(currentLine);
        const colIdx = clamp(position.column - 1, 0, chars.length);
        const beforeLine = chars.slice(0, colIdx).join("");
        const afterLine = chars.slice(colIdx).join("");
        const window = Math.max(1, contextLines);
        const prefixStart = Math.max(0, lineIdx - window);
        const prefixLines = lines.slice(prefixStart, lineIdx);
        const prefix = prefixLines.length > 0 ? `${prefixLines.join("\n")}\n${beforeLine}` : beforeLine;
        const suffixEnd = Math.min(lines.length, lineIdx + 1 + window);
        const suffixLines = lines.slice(lineIdx + 1, suffixEnd);
        const suffix = suffixLines.length > 0 ? `${afterLine}\n${suffixLines.join("\n")}` : afterLine;
        return {
            document: doc.document,
            revision: doc.revision,
            prefix,
            suffix,
            language: doc.language,
            fileName: doc.name,
        };
    }
}
export function applyTextChange(text, change) {
    const startOffset = positionToOffset(text, change.start);
    const endOffset = positionToOffset(text, change.end);
    const from = Math.min(startOffset, endOffset);
    const to = Math.max(startOffset, endOffset);
    const normalized = change.text.replace(/\r\n/g, "\n");
    const nextText = text.slice(0, from) + normalized + text.slice(to);
    const endPosition = advancePosition(change.start, normalized);
    return { text: nextText, endPosition };
}
// Winc positions use 1-based lines and 1-based character columns (Unicode scalars).
export function positionToOffset(text, pos) {
    const targetLine = Math.max(1, pos.line);
    const targetCol = Math.max(1, pos.column);
    let line = 1;
    let index = 0;
    while (line < targetLine && index < text.length) {
        const nl = text.indexOf("\n", index);
        if (nl === -1)
            return text.length;
        index = nl + 1;
        line++;
    }
    let col = 1;
    while (col < targetCol && index < text.length) {
        if (text[index] === "\n")
            break;
        const codePoint = text.codePointAt(index);
        const step = codePoint !== undefined && codePoint > 0xffff ? 2 : 1;
        index += step;
        col++;
    }
    return index;
}
function advancePosition(start, inserted) {
    const parts = inserted.split("\n");
    if (parts.length === 1) {
        return {
            line: start.line,
            column: start.column + Array.from(inserted).length,
        };
    }
    const lastPart = parts[parts.length - 1] ?? "";
    return {
        line: start.line + parts.length - 1,
        column: 1 + Array.from(lastPart).length,
    };
}
function splitLines(text) {
    return text.replace(/\r\n/g, "\n").split("\n");
}
function clamp(value, min, max) {
    if (value < min)
        return min;
    if (value > max)
        return max;
    return value;
}

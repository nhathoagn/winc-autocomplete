export type DictionaryEntry = {
    label: string;
    insertText?: string;
    filterText?: string;
    snippet?: boolean;
    kind?: string | number;
    detail?: string;
    documentation?: string;
    languages?: string[];
};
export type CompletionCandidate = {
    label: string;
    insertText: string;
    snippet: boolean;
    kind: number;
    detail?: string;
    documentation?: string;
    source: "dictionary" | "workspace" | "lsp" | "line";
    score: number;
};
export declare function resolveCompletionKind(kind: string | number | undefined): number;
export declare class LocalDictionary {
    private fileEntries;
    private extraEntries;
    get size(): number;
    clear(): void;
    setEntries(entries: DictionaryEntry[]): void;
    setExtraEntries(entries: DictionaryEntry[]): void;
    loadFromFiles(paths: string[]): number;
    match(prefix: string, language: string, limit?: number): CompletionCandidate[];
}

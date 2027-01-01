import type { CompletionCandidate } from "./dictionary.js";
import type { StoredDocument } from "./document-store.js";
export type ScanOptions = {
    maxFiles?: number;
    maxFileBytes?: number;
};
export declare class WorkspaceIndex {
    private readonly openDocs;
    private readonly diskFiles;
    private readonly frecency;
    indexOpenDocument(doc: StoredDocument): void;
    removeOpenDocument(document: number): void;
    clearDiskIndex(): void;
    scanDirectory(rootDir: string, options?: ScanOptions): number;
    recordAccepted(label: string, now?: number): void;
    queryIdentifiers(prefix: string, currentDoc: number, limit?: number): CompletionCandidate[];
    findLineGhost(beforeCursor: string, afterCursor: string, currentDoc: number): {
        label: string;
        suffix: string;
    } | null;
    stats(): {
        files: number;
        symbols: number;
    };
}

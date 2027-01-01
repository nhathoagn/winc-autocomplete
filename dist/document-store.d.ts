export type Position = {
    line: number;
    column: number;
};
export type TextChange = {
    start: Position;
    end: Position;
    text: string;
};
export type DocumentOpenParams = {
    document: number;
    revision: number;
    name?: string;
    path?: string | null;
    language?: string;
    readOnly?: boolean;
    text: string;
};
export type DocumentChangeParams = {
    document: number;
    revision: number;
    baseRevision?: number;
    text?: string;
    changes?: TextChange[];
};
export type StoredDocument = {
    document: number;
    revision: number;
    name: string;
    path: string | null;
    language: string;
    readOnly: boolean;
    text: string;
};
export type CompletionContext = {
    document: number;
    revision: number;
    prefix: string;
    suffix: string;
    language: string;
    fileName: string;
};
export type LineContext = {
    lineText: string;
    beforeCursor: string;
    afterCursor: string;
    wordPrefix: string;
    wordStartColumn: number;
};
export declare class DocumentStore {
    private readonly docs;
    open(params: DocumentOpenParams): StoredDocument;
    change(params: DocumentChangeParams): {
        doc: StoredDocument | null;
        lastEditEnd: Position | null;
    };
    close(document: number): void;
    get(document: number): StoredDocument | undefined;
    getAllDocuments(): StoredDocument[];
    getLineContext(document: number, position: Position): LineContext | null;
    getContext(document: number, position: Position, contextLines: number): CompletionContext | null;
}
export declare function applyTextChange(text: string, change: TextChange): {
    text: string;
    endPosition: Position;
};
export declare function positionToOffset(text: string, pos: Position): number;

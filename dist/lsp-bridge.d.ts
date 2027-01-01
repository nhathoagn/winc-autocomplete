import type { Position } from "./document-store.js";
import type { RpcParams } from "./protocol.js";
export type LspServerInfo = {
    name: string;
    encoding: string;
};
export type LspRpcClient = {
    request<T = unknown>(method: string, params?: RpcParams, timeoutMs?: number): Promise<T>;
};
export type GhostSuggestion = {
    label: string;
    suffix: string;
};
export declare function toLspColumn(lineText: string, oneBasedCharCol: number, encoding?: string): number;
export declare function stripSnippetPlaceholders(text: string): string;
export declare function extractGhostSuffixFromLsp(result: unknown, wordPrefix: string): GhostSuggestion | null;
export declare class LspBridge {
    private readonly rpc;
    private readonly serverCache;
    constructor(rpc: LspRpcClient);
    clearDocument(document: number): void;
    getGhostSuggestion(document: number, revision: number, position: Position, lineText: string, wordPrefix: string, timeoutMs?: number): Promise<GhostSuggestion | null>;
    private getPrimaryServer;
}

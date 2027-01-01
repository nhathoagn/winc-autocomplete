import type { DictionaryEntry } from "./dictionary.js";
export type MarkdownExtractOptions = {
    maxLines?: number;
    maxChars?: number;
};
export declare function extractMarkdownEntries(content: string, sourceName: string, options?: MarkdownExtractOptions): DictionaryEntry[];

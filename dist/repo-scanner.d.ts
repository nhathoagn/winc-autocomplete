import type { DictionaryEntry } from "./dictionary.js";
export type RepoScanOptions = {
    maxFilesPerRepo?: number;
    maxFileBytes?: number;
    maxEntriesPerRepo?: number;
    expandParentDirs?: boolean;
};
export type RepoScanResult = {
    entries: DictionaryEntry[];
    filesScanned: number;
    reposScanned: number;
};
export declare function expandHomePath(rawPath: string): string;
export declare function parsePathList(raw: string): string[];
export declare function extractRepoEntriesFromContent(content: string, filePath: string, repoName: string): DictionaryEntry[];
export declare function scanExternalRepos(repoPaths: string[], options?: RepoScanOptions): RepoScanResult;

import { readFileSync } from "node:fs";
import { logDebug } from "./protocol.js";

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

const KIND_MAP: Readonly<Record<string, number>> = {
  text: 1,
  method: 2,
  function: 3,
  constructor: 4,
  field: 5,
  variable: 6,
  class: 7,
  interface: 8,
  module: 9,
  property: 10,
  unit: 11,
  value: 12,
  enum: 13,
  keyword: 14,
  snippet: 15,
  color: 16,
  file: 17,
  reference: 18,
  folder: 19,
  enummember: 20,
  constant: 21,
  struct: 22,
  event: 23,
  operator: 24,
  typeparameter: 25,
};

const LANGUAGE_ALIASES: Readonly<Record<string, string[]>> = {
  typescriptreact: ["tsx"],
  tsx: ["typescriptreact"],
  javascriptreact: ["jsx"],
  jsx: ["javascriptreact"],
  golang: ["go"],
  go: ["golang"],
  shellscript: ["shell", "bash", "sh"],
  bash: ["shell", "shellscript", "sh"],
  sh: ["shell", "shellscript", "bash"],
  shell: ["shellscript", "bash", "sh"],
};

function expandLanguageIds(language: string): Set<string> {
  const normalized = language.trim().toLowerCase();
  const ids = new Set<string>([normalized]);
  const aliases = LANGUAGE_ALIASES[normalized];
  if (aliases) {
    for (const alias of aliases) ids.add(alias);
  }
  return ids;
}

export function resolveCompletionKind(kind: string | number | undefined): number {
  if (typeof kind === "number" && Number.isInteger(kind) && kind >= 1 && kind <= 25) {
    return kind;
  }
  if (typeof kind === "string") {
    return KIND_MAP[kind.trim().toLowerCase()] ?? 1;
  }
  return 1;
}

export class LocalDictionary {
  private fileEntries: DictionaryEntry[] = [];
  private extraEntries: DictionaryEntry[] = [];

  get size(): number {
    return this.fileEntries.length + this.extraEntries.length;
  }

  clear(): void {
    this.fileEntries = [];
    this.extraEntries = [];
  }

  setEntries(entries: DictionaryEntry[]): void {
    this.fileEntries = entries.filter(
      (entry) => typeof entry.label === "string" && entry.label.trim().length > 0,
    );
  }

  setExtraEntries(entries: DictionaryEntry[]): void {
    this.extraEntries = entries.filter(
      (entry) => typeof entry.label === "string" && entry.label.trim().length > 0,
    );
  }

  loadFromFiles(paths: string[]): number {
    const loaded: DictionaryEntry[] = [];
    const seen = new Set<string>();

    for (const filePath of paths) {
      if (!filePath || seen.has(filePath)) continue;
      seen.add(filePath);

      let rawText: string;
      try {
        rawText = readFileSync(filePath, "utf8");
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") {
          logDebug(`dictionary read error (${filePath}): ${(err as Error).message}`);
        }
        continue;
      }

      try {
        const parsed: unknown = JSON.parse(rawText);
        const list = extractEntryList(parsed);
        for (const item of list) {
          const entry = normalizeEntry(item);
          if (entry) loaded.push(entry);
        }
      } catch (err) {
        logDebug(`dictionary parse error (${filePath}): ${(err as Error).message}`);
      }
    }

    this.fileEntries = loaded;
    return loaded.length;
  }

  match(prefix: string, language: string, limit = 50): CompletionCandidate[] {
    if (!prefix) return [];
    const lowerPrefix = prefix.toLowerCase();
    const acceptedLanguages = expandLanguageIds(language);
    const byLabel = new Map<string, CompletionCandidate>();

    const evaluate = (entries: DictionaryEntry[], baseScore: number): void => {
      for (const entry of entries) {
        if (entry.languages && entry.languages.length > 0) {
          const allowed = entry.languages.some((lang) => {
            const normalized = lang.trim().toLowerCase();
            return normalized === "*" || acceptedLanguages.has(normalized);
          });
          if (!allowed) continue;
        }

        const matchTarget = entry.filterText ?? entry.label;
        const lowerTarget = matchTarget.toLowerCase();
        if (!lowerTarget.startsWith(lowerPrefix)) continue;

        const exactCase = matchTarget.startsWith(prefix);
        const exactMatch = entry.label === prefix;
        let score = baseScore;
        if (exactCase) score += 80;
        if (entry.snippet) score += 10;
        if (exactMatch) score -= 50;

        const candidate: CompletionCandidate = {
          label: entry.label,
          insertText: entry.insertText ?? entry.label,
          snippet: entry.snippet === true,
          kind: resolveCompletionKind(entry.kind),
          detail: entry.detail ?? "dictionary",
          documentation: entry.documentation,
          source: "dictionary",
          score,
        };

        const existing = byLabel.get(candidate.label);
        if (!existing || candidate.score > existing.score) {
          byLabel.set(candidate.label, candidate);
        }
      }
    };

    evaluate(this.fileEntries, 200);
    evaluate(this.extraEntries, 170);

    const results = Array.from(byLabel.values());
    results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    return results.slice(0, Math.max(1, limit));
  }
}

function extractEntryList(parsed: unknown): unknown[] {
  if (Array.isArray(parsed)) return parsed;
  if (typeof parsed === "object" && parsed !== null) {
    const entries = (parsed as Record<string, unknown>).entries;
    if (Array.isArray(entries)) return entries;
  }
  return [];
}

function normalizeEntry(raw: unknown): DictionaryEntry | null {
  if (typeof raw === "string") {
    const label = raw.trim();
    return label ? { label } : null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;

  const obj = raw as Record<string, unknown>;
  if (typeof obj.label !== "string" || !obj.label.trim()) return null;

  const entry: DictionaryEntry = {
    label: obj.label.trim(),
  };
  if (typeof obj.insertText === "string") entry.insertText = obj.insertText;
  if (typeof obj.filterText === "string") entry.filterText = obj.filterText;
  if (typeof obj.snippet === "boolean") entry.snippet = obj.snippet;
  if (typeof obj.kind === "string" || typeof obj.kind === "number") entry.kind = obj.kind;
  if (typeof obj.detail === "string") entry.detail = obj.detail;
  if (typeof obj.documentation === "string") entry.documentation = obj.documentation;
  if (Array.isArray(obj.languages)) {
    entry.languages = obj.languages.filter((item): item is string => typeof item === "string");
  }
  return entry;
}

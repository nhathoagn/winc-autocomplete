import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { CompletionCandidate } from "./dictionary.js";
import type { StoredDocument } from "./document-store.js";

const IDENTIFIER_RE = /[A-Za-z_$][A-Za-z0-9_$]{2,}/g;
const ENV_KEY_RE = /^(?:export\s+)?([A-Z][A-Z0-9_]{1,})\s*=/gm;

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "target",
  "vendor",
  ".turbo",
  "__pycache__",
  ".venv",
  "coverage",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".icns",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".mp4",
  ".mov",
  ".wav",
  ".exe",
  ".dylib",
  ".so",
  ".dll",
  ".wasm",
  ".sqlite",
  ".db",
  ".lockb",
]);

type OpenDocIndex = {
  document: number;
  identifiers: Map<string, number>;
  envKeys: Set<string>;
  lines: string[];
};

type DiskFileIndex = {
  identifiers: Map<string, number>;
  envKeys: Set<string>;
};

type FrecencyRecord = {
  count: number;
  lastUsed: number;
};

export type ScanOptions = {
  maxFiles?: number;
  maxFileBytes?: number;
};

export class WorkspaceIndex {
  private readonly openDocs = new Map<number, OpenDocIndex>();
  private readonly diskFiles = new Map<string, DiskFileIndex>();
  private readonly frecency = new Map<string, FrecencyRecord>();

  indexOpenDocument(doc: StoredDocument): void {
    const isEnv = path.basename(doc.path ?? doc.name).startsWith(".env");
    const identifiers = extractIdentifiers(doc.text);
    const envKeys = isEnv ? extractEnvKeys(doc.text) : new Set<string>();
    const lines = extractCandidateLines(doc.text);
    this.openDocs.set(doc.document, {
      document: doc.document,
      identifiers,
      envKeys,
      lines,
    });
  }

  removeOpenDocument(document: number): void {
    this.openDocs.delete(document);
  }

  clearDiskIndex(): void {
    this.diskFiles.clear();
  }

  scanDirectory(rootDir: string, options: ScanOptions = {}): number {
    const maxFiles = options.maxFiles ?? 300;
    const maxFileBytes = options.maxFileBytes ?? 256 * 1024;
    let scanned = 0;

    const visit = (dir: string): void => {
      if (scanned >= maxFiles) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (scanned >= maxFiles) return;
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          visit(fullPath);
          continue;
        }

        if (!entry.isFile()) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) continue;

        let size: number;
        try {
          size = statSync(fullPath).size;
        } catch {
          continue;
        }
        if (size === 0 || size > maxFileBytes) continue;

        let content: string;
        try {
          content = readFileSync(fullPath, "utf8");
        } catch {
          continue;
        }
        if (content.includes("\u0000")) continue;

        const isEnv = entry.name.startsWith(".env");
        this.diskFiles.set(fullPath, {
          identifiers: extractIdentifiers(content),
          envKeys: isEnv ? extractEnvKeys(content) : new Set<string>(),
        });
        scanned++;
      }
    };

    visit(rootDir);
    return scanned;
  }

  recordAccepted(label: string, now = Date.now()): void {
    if (!label) return;
    const existing = this.frecency.get(label);
    this.frecency.set(label, {
      count: (existing?.count ?? 0) + 1,
      lastUsed: now,
    });
  }

  queryIdentifiers(prefix: string, currentDoc: number, limit = 50): CompletionCandidate[] {
    if (!prefix) return [];
    const lowerPrefix = prefix.toLowerCase();
    const totals = new Map<string, { freq: number; inCurrent: boolean; isEnv: boolean }>();

    const addToken = (token: string, count: number, inCurrent: boolean, isEnv: boolean): void => {
      if (token === prefix) return;
      if (!token.toLowerCase().startsWith(lowerPrefix)) return;
      const entry = totals.get(token);
      if (entry) {
        entry.freq += count;
        if (inCurrent) entry.inCurrent = true;
        if (isEnv) entry.isEnv = true;
      } else {
        totals.set(token, { freq: count, inCurrent, isEnv });
      }
    };

    for (const open of this.openDocs.values()) {
      const inCurrent = open.document === currentDoc;
      for (const [token, count] of open.identifiers) {
        addToken(token, count, inCurrent, false);
      }
      for (const key of open.envKeys) {
        addToken(key, 2, inCurrent, true);
      }
    }

    for (const file of this.diskFiles.values()) {
      for (const [token, count] of file.identifiers) {
        addToken(token, count, false, false);
      }
      for (const key of file.envKeys) {
        addToken(key, 2, false, true);
      }
    }

    const now = Date.now();
    const results: CompletionCandidate[] = [];

    for (const [label, meta] of totals) {
      const exactCase = label.startsWith(prefix);
      const frec = this.frecency.get(label);
      let score = 0;
      if (exactCase) score += 100;
      if (meta.inCurrent) score += 45;
      if (meta.isEnv) score += 25;
      score += Math.min(30, meta.freq * 2);
      if (frec) {
        const ageMinutes = Math.max(0, (now - frec.lastUsed) / 60_000);
        const recencyBoost = ageMinutes < 10 ? 40 : ageMinutes < 60 ? 20 : 10;
        score += recencyBoost + Math.min(50, frec.count * 10);
      }

      results.push({
        label,
        insertText: label,
        snippet: false,
        kind: meta.isEnv ? 21 : 6,
        detail: meta.isEnv ? ".env key" : meta.inCurrent ? "current file" : "workspace",
        source: "workspace",
        score,
      });
    }

    results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
    return results.slice(0, Math.max(1, limit));
  }

  findLineGhost(
    beforeCursor: string,
    afterCursor: string,
    currentDoc: number,
  ): { label: string; suffix: string } | null {
    if (afterCursor.trim().length > 0) return null;
    const trimmed = beforeCursor.trimStart();
    if (trimmed.length < 4) return null;

    let bestMatch: { label: string; suffix: string; score: number } | null = null;
    const seen = new Set<string>();

    for (const open of this.openDocs.values()) {
      const inCurrent = open.document === currentDoc;
      for (const line of open.lines) {
        if (line === trimmed || !line.startsWith(trimmed)) continue;
        if (seen.has(line)) continue;
        seen.add(line);

        const suffix = line.slice(trimmed.length);
        if (!suffix) continue;

        const frec = this.frecency.get(line);
        const score = (inCurrent ? 100 : 20) + (frec ? frec.count * 25 : 0) - Math.min(40, suffix.length * 0.1);
        if (!bestMatch || score > bestMatch.score) {
          bestMatch = { label: line, suffix, score };
        }
      }
    }

    return bestMatch ? { label: bestMatch.label, suffix: bestMatch.suffix } : null;
  }

  stats(): { files: number; symbols: number } {
    const unique = new Set<string>();
    for (const open of this.openDocs.values()) {
      for (const key of open.identifiers.keys()) unique.add(key);
      for (const key of open.envKeys) unique.add(key);
    }
    for (const file of this.diskFiles.values()) {
      for (const key of file.identifiers.keys()) unique.add(key);
      for (const key of file.envKeys) unique.add(key);
    }
    return {
      files: this.openDocs.size + this.diskFiles.size,
      symbols: unique.size,
    };
  }
}

function extractIdentifiers(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  IDENTIFIER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = IDENTIFIER_RE.exec(text)) !== null) {
    const token = match[0];
    if (token.length > 80) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return counts;
}

function extractEnvKeys(text: string): Set<string> {
  const keys = new Set<string>();
  ENV_KEY_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ENV_KEY_RE.exec(text)) !== null) {
    const key = match[1];
    if (key) keys.add(key);
  }
  return keys;
}

function extractCandidateLines(text: string): string[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const result: string[] = [];
  const counts = new Map<string, number>();

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.length < 8 || trimmed.length > 160) continue;
    const prev = counts.get(trimmed) ?? 0;
    if (prev === 0) {
      result.push(trimmed);
    }
    counts.set(trimmed, prev + 1);
    if (result.length >= 2000) break;
  }

  return result;
}

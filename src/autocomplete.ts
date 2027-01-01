import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalDictionary, type CompletionCandidate } from "./dictionary.js";
import {
  DocumentStore,
  type DocumentChangeParams,
  type DocumentOpenParams,
  type Position,
} from "./document-store.js";
import { LspBridge, stripSnippetPlaceholders } from "./lsp-bridge.js";
import { logDebug, type RpcParams } from "./protocol.js";
import { expandHomePath, parsePathList, scanExternalRepos } from "./repo-scanner.js";
import { WorkspaceIndex } from "./workspace-index.js";

export type PluginSettings = {
  enabled: boolean;
  ghostTextEnabled: boolean;
  popupEnabled: boolean;
  useLspForGhostText: boolean;
  scanWorkspace: boolean;
  extraScanPaths: string;
  dictionaryPath: string;
  minPrefixLength: number;
  debounceMs: number;
  maxPopupItems: number;
};

export type GhostLimits = {
  ghostBytes: number;
  ghostLines: number;
};

export type RpcClient = {
  notify(method: string, params?: RpcParams): void;
  request<T = unknown>(method: string, params?: RpcParams, timeoutMs?: number): Promise<T>;
};

export type SelectionEntry = {
  start: Position;
  end: Position;
  reversed?: boolean;
};

type ActiveGhost = {
  document: number;
  revision: number;
  position: Position;
  label: string;
};

export type AutocompleteControllerOptions = {
  rpc: RpcClient;
  store?: DocumentStore;
  dictionary?: LocalDictionary;
  index?: WorkspaceIndex;
  lspBridge?: LspBridge;
  bundledDictionaryPath?: string | null;
};

const DEFAULT_SETTINGS: PluginSettings = {
  enabled: true,
  ghostTextEnabled: true,
  popupEnabled: true,
  useLspForGhostText: true,
  scanWorkspace: true,
  extraScanPaths: "",
  dictionaryPath: "",
  minPrefixLength: 2,
  debounceMs: 80,
  maxPopupItems: 50,
};

const DEFAULT_GHOST_LIMITS: GhostLimits = {
  ghostBytes: 4096,
  ghostLines: 20,
};

const DEFAULT_DICTIONARY_FILE = ".winc-autocomplete.json";
const DEFAULT_BUNDLED_DICTIONARY = fileURLToPath(
  new URL("../data/default-dictionary.json", import.meta.url),
);

export class AutocompleteController {
  private readonly rpc: RpcClient;
  private readonly store: DocumentStore;
  private readonly dictionary: LocalDictionary;
  private readonly index: WorkspaceIndex;
  private readonly lspBridge: LspBridge;
  private readonly bundledDictionaryPath: string | null;

  private settings: PluginSettings = { ...DEFAULT_SETTINGS };
  private limits: GhostLimits = { ...DEFAULT_GHOST_LIMITS };
  private workspaceRoots: string[] = [];

  private activeDocument: number | null = null;
  private readonly selections = new Map<number, SelectionEntry[]>();
  private pendingChangeDoc: number | null = null;
  private activeGhost: ActiveGhost | null = null;

  private debounceTimer: NodeJS.Timeout | null = null;
  private requestSeq = 0;

  constructor(options: AutocompleteControllerOptions) {
    this.rpc = options.rpc;
    this.store = options.store ?? new DocumentStore();
    this.dictionary = options.dictionary ?? new LocalDictionary();
    this.index = options.index ?? new WorkspaceIndex();
    this.lspBridge = options.lspBridge ?? new LspBridge(options.rpc);
    this.bundledDictionaryPath =
      options.bundledDictionaryPath === undefined
        ? options.dictionary
          ? null
          : DEFAULT_BUNDLED_DICTIONARY
        : options.bundledDictionaryPath;
  }

  async handleNotification(method: string, params: RpcParams): Promise<void> {
    switch (method) {
      case "winc/initialize":
        this.handleInitialize(params);
        return;
      case "winc/settingsChanged":
        this.handleSettingsChanged(params);
        return;
      case "winc/foldersChanged":
        this.handleFoldersChanged(params);
        return;
      case "winc/filesChanged":
        this.handleFilesChanged(params);
        return;
      case "winc/activeEditorChanged":
        this.handleActiveEditorChanged(params);
        return;
      case "winc/documentOpened":
        this.handleDocumentOpened(params);
        return;
      case "winc/documentChanged":
        this.handleDocumentChanged(params);
        return;
      case "winc/documentClosed":
        this.handleDocumentClosed(params);
        return;
      case "winc/selectionChanged":
        this.handleSelectionChanged(params);
        return;
      case "winc/action":
        await this.handleAction(params);
        return;
      case "winc/statusClicked":
        this.handleStatusClicked(params);
        return;
      case "winc/ghostTextAccepted":
        this.handleGhostTextAccepted();
        return;
      case "winc/ghostTextDismissed":
        this.handleGhostTextDismissed();
        return;
    }
  }

  handleRequest(method: string, params: RpcParams): unknown {
    if (method === "winc/completion") {
      return this.handleCompletionRequest(params);
    }
    throw new Error(`Unsupported request method: ${method}`);
  }

  handleInitialize(params: RpcParams): void {
    this.applySettings(params.settings);
    this.applyLimits(params.limits);
    this.workspaceRoots = extractLocalRoots(params);
    this.rpc.notify("winc/watchSelection", { enabled: true });
    this.reloadLocalSources();
    this.updateStatusBar();
  }

  handleSettingsChanged(params: RpcParams): void {
    const prevScan = this.settings.scanWorkspace;
    const prevExtra = this.settings.extraScanPaths;
    const prevDict = this.settings.dictionaryPath;
    this.applySettings(params.settings);

    if (!this.settings.enabled || !this.settings.ghostTextEnabled) {
      this.cancelPendingAndClear();
    }
    if (
      prevDict !== this.settings.dictionaryPath ||
      prevScan !== this.settings.scanWorkspace ||
      prevExtra !== this.settings.extraScanPaths
    ) {
      this.reloadLocalSources();
    }
    this.updateStatusBar();
  }

  handleFoldersChanged(params: RpcParams): void {
    const nextRoots = extractLocalRoots(params);
    if (nextRoots.length > 0) {
      this.workspaceRoots = nextRoots;
      this.reloadLocalSources();
      this.updateStatusBar();
    }
  }

  handleFilesChanged(params: RpcParams): void {
    const changed = Array.isArray(params.paths) ? params.paths : [];
    const touchesDict = changed.some(
      (item) =>
        typeof item === "string" &&
        (path.basename(item) === DEFAULT_DICTIONARY_FILE ||
          (this.settings.dictionaryPath && item.endsWith(this.settings.dictionaryPath))),
    );
    if (touchesDict) {
      this.reloadDictionary();
      this.updateStatusBar();
    }
  }

  handleActiveEditorChanged(params: RpcParams): void {
    const docId = typeof params.document === "number" ? params.document : null;
    if (docId !== this.activeDocument) {
      this.cancelPendingAndClear();
      this.activeDocument = docId;
    }
  }

  handleDocumentOpened(params: RpcParams): void {
    if (typeof params.document !== "number" || typeof params.revision !== "number") return;
    if (typeof params.text !== "string") return;

    const doc = this.store.open(params as unknown as DocumentOpenParams);
    this.index.indexOpenDocument(doc);
    this.lspBridge.clearDocument(doc.document);
    if (this.activeDocument === null) {
      this.activeDocument = doc.document;
    }
    this.updateStatusBar();
  }

  handleDocumentChanged(params: RpcParams): void {
    if (typeof params.document !== "number" || typeof params.revision !== "number") return;

    const { doc, lastEditEnd } = this.store.change(params as unknown as DocumentChangeParams);
    if (!doc) return;

    this.index.indexOpenDocument(doc);

    if (lastEditEnd) {
      this.selections.set(doc.document, [{ start: lastEditEnd, end: lastEditEnd }]);
    }

    if (
      doc.document !== this.activeDocument ||
      doc.readOnly ||
      !this.settings.enabled ||
      !this.settings.ghostTextEnabled
    ) {
      if (this.activeGhost?.document === doc.document) {
        this.clearGhostText();
      }
      return;
    }

    this.requestSeq++;
    this.clearGhostText();

    const caret = this.getCollapsedCaret(doc.document);
    if (caret) {
      this.pendingChangeDoc = null;
      this.scheduleGhostText(doc.document, doc.revision, caret);
    } else {
      this.pendingChangeDoc = doc.document;
    }
  }

  handleDocumentClosed(params: RpcParams): void {
    if (typeof params.document !== "number") return;
    const docId = params.document;
    this.store.close(docId);
    this.index.removeOpenDocument(docId);
    this.lspBridge.clearDocument(docId);
    this.selections.delete(docId);

    if (this.activeGhost?.document === docId) {
      this.activeGhost = null;
    }
    if (this.pendingChangeDoc === docId) {
      this.pendingChangeDoc = null;
    }
    if (this.activeDocument === docId) {
      this.requestSeq++;
      this.cancelDebounce();
      this.activeDocument = null;
    }
  }

  handleSelectionChanged(params: RpcParams): void {
    if (typeof params.document !== "number" || !Array.isArray(params.selections)) return;
    const docId = params.document;
    this.selections.set(docId, parseSelections(params.selections));

    const caret = this.getCollapsedCaret(docId);
    if (this.activeGhost && this.activeGhost.document === docId) {
      if (!caret || !samePosition(caret, this.activeGhost.position)) {
        this.clearGhostText();
      }
    }

    if (
      this.pendingChangeDoc === docId &&
      caret &&
      docId === this.activeDocument &&
      this.settings.enabled &&
      this.settings.ghostTextEnabled
    ) {
      const doc = this.store.get(docId);
      if (doc && !doc.readOnly) {
        this.pendingChangeDoc = null;
        this.scheduleGhostText(doc.document, doc.revision, caret);
      }
    }
  }

  handleCompletionRequest(params: RpcParams): {
    items: Array<Record<string, unknown>>;
    isIncomplete: boolean;
  } {
    if (!this.settings.enabled || !this.settings.popupEnabled) {
      return { items: [], isIncomplete: false };
    }

    const docId = typeof params.document === "number" ? params.document : null;
    const pos = parsePosition(params.position);
    if (docId === null || !pos) {
      return { items: [], isIncomplete: false };
    }

    const doc = this.store.get(docId);
    const lineCtx = this.store.getLineContext(docId, pos);
    if (!doc || !lineCtx) {
      return { items: [], isIncomplete: false };
    }

    const trigger = params.trigger;
    const prefix = lineCtx.wordPrefix;
    if (trigger !== "invoked" && prefix.length < this.settings.minPrefixLength) {
      return { items: [], isIncomplete: false };
    }

    const effectivePrefix = prefix || (trigger === "invoked" ? "" : "");
    if (!effectivePrefix) {
      return { items: [], isIncomplete: false };
    }

    const dictMatches = this.dictionary.match(effectivePrefix, doc.language, this.settings.maxPopupItems);
    const wsMatches = this.index.queryIdentifiers(effectivePrefix, docId, this.settings.maxPopupItems);
    const merged = mergeCandidates(dictMatches, wsMatches, this.settings.maxPopupItems);

    const range = {
      start: { line: pos.line, column: lineCtx.wordStartColumn },
      end: { line: pos.line, column: pos.column },
    };

    const items = merged.map((candidate) => {
      const item: Record<string, unknown> = {
        label: candidate.label,
        kind: candidate.kind,
        insertText: candidate.insertText,
        range,
      };
      if (candidate.detail) item.detail = candidate.detail;
      if (candidate.documentation) item.documentation = candidate.documentation;
      if (candidate.snippet) item.snippet = true;
      return item;
    });

    return { items, isIncomplete: false };
  }

  async handleAction(params: RpcParams): Promise<void> {
    const action = params.action;
    if (action === "toggle") {
      this.toggleEnabled();
      return;
    }
    if (action === "reindex") {
      this.reloadLocalSources();
      this.updateStatusBar();
      const stats = this.index.stats();
      this.rpc.notify("winc/notify", {
        message: `Indexed ${stats.files} files (${stats.symbols} symbols, ${this.dictionary.size} dictionary entries).`,
      });
      return;
    }
    if (action !== "trigger") return;

    this.cancelDebounce();
    this.requestSeq++;

    let docId = this.activeDocument;
    let caret = docId !== null ? this.getCollapsedCaret(docId) : null;

    if (docId === null || !caret) {
      try {
        const editor = await this.rpc.request<Record<string, unknown> | null>(
          "winc/getEditor",
          { text: false },
          5000,
        );
        if (editor && typeof editor.document === "number") {
          docId = editor.document;
          this.activeDocument = docId;
          if (Array.isArray(editor.selections)) {
            this.selections.set(docId, parseSelections(editor.selections));
            caret = this.getCollapsedCaret(docId);
          }
        }
      } catch (err) {
        logDebug(`winc/getEditor failed: ${(err as Error).message}`);
      }
    }

    if (docId === null || !caret) return;
    const doc = this.store.get(docId);
    if (!doc || doc.readOnly) return;

    await this.runGhostText(doc.document, doc.revision, caret, true);
  }

  handleStatusClicked(params: RpcParams): void {
    if (params.id === "status") {
      this.toggleEnabled();
    }
  }

  dispose(): void {
    this.cancelDebounce();
    this.requestSeq++;
  }

  private handleGhostTextAccepted(): void {
    if (this.activeGhost) {
      this.index.recordAccepted(this.activeGhost.label);
      this.activeGhost = null;
    }
    this.updateStatusBar();
  }

  private handleGhostTextDismissed(): void {
    this.activeGhost = null;
    this.updateStatusBar();
  }

  private toggleEnabled(): void {
    this.settings.enabled = !this.settings.enabled;
    if (!this.settings.enabled) {
      this.cancelPendingAndClear();
    }
    this.updateStatusBar();
  }

  private scheduleGhostText(document: number, revision: number, position: Position): void {
    this.cancelDebounce();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.runGhostText(document, revision, position, false);
    }, this.settings.debounceMs);
  }

  private async runGhostText(
    document: number,
    revision: number,
    position: Position,
    manual: boolean,
  ): Promise<void> {
    if (!this.settings.enabled || !this.settings.ghostTextEnabled) return;

    const doc = this.store.get(document);
    const lineCtx = this.store.getLineContext(document, position);
    if (!doc || !lineCtx || doc.revision !== revision || doc.readOnly) return;

    const seq = ++this.requestSeq;
    const suggestion = await this.resolveGhostSuggestion(doc.document, doc.revision, doc.language, position, lineCtx, manual);

    if (seq !== this.requestSeq) return;
    const latestDoc = this.store.get(document);
    if (!latestDoc || latestDoc.revision !== revision || document !== this.activeDocument) return;
    const latestCaret = this.getCollapsedCaret(document);
    if (!latestCaret || !samePosition(latestCaret, position)) return;

    if (!suggestion) {
      return;
    }

    const clamped = clampGhostText(suggestion.suffix, this.limits);
    if (!clamped) return;

    this.activeGhost = { document, revision, position, label: suggestion.label };
    this.rpc.notify("winc/setGhostText", {
      document,
      revision,
      position,
      text: clamped,
    });
  }

  private async resolveGhostSuggestion(
    document: number,
    revision: number,
    language: string,
    position: Position,
    lineCtx: { lineText: string; beforeCursor: string; afterCursor: string; wordPrefix: string },
    manual: boolean,
  ): Promise<{ label: string; suffix: string } | null> {
    const lineGhost = this.index.findLineGhost(lineCtx.beforeCursor, lineCtx.afterCursor, document);
    if (lineGhost) {
      return lineGhost;
    }

    const minLen = manual ? 1 : this.settings.minPrefixLength;
    const prefix = lineCtx.wordPrefix;
    if (prefix.length < minLen) return null;

    if (this.settings.useLspForGhostText) {
      const lspGhost = await this.lspBridge.getGhostSuggestion(
        document,
        revision,
        position,
        lineCtx.lineText,
        prefix,
      );
      if (lspGhost) return lspGhost;
    }

    const dictTop = this.dictionary.match(prefix, language, 1)[0];
    if (dictTop) {
      const insert = dictTop.snippet ? stripSnippetPlaceholders(dictTop.insertText) : dictTop.insertText;
      if (insert.toLowerCase().startsWith(prefix.toLowerCase()) && insert.length > prefix.length) {
        return { label: dictTop.label, suffix: insert.slice(prefix.length) };
      }
    }

    const wsTop = this.index.queryIdentifiers(prefix, document, 1)[0];
    if (wsTop && wsTop.insertText.toLowerCase().startsWith(prefix.toLowerCase())) {
      const suffix = wsTop.insertText.slice(prefix.length);
      if (suffix) {
        return { label: wsTop.label, suffix };
      }
    }

    return null;
  }

  private reloadLocalSources(): void {
    this.reloadDictionary();
    const extraPaths = parsePathList(this.settings.extraScanPaths);
    if (extraPaths.length > 0) {
      const scanned = scanExternalRepos(extraPaths);
      this.dictionary.setExtraEntries(scanned.entries);
    } else {
      this.dictionary.setExtraEntries([]);
    }
    this.index.clearDiskIndex();
    if (this.settings.scanWorkspace) {
      for (const root of this.workspaceRoots) {
        this.index.scanDirectory(root);
      }
    }
  }

  private reloadDictionary(): void {
    const paths: string[] = [];
    if (this.settings.dictionaryPath) {
      const expanded = expandHomePath(this.settings.dictionaryPath);
      if (path.isAbsolute(expanded)) {
        paths.push(expanded);
      } else {
        for (const root of this.workspaceRoots) {
          paths.push(path.join(root, expanded));
        }
      }
    }
    for (const root of this.workspaceRoots) {
      paths.push(path.join(root, DEFAULT_DICTIONARY_FILE));
    }
    if (this.bundledDictionaryPath) {
      paths.push(this.bundledDictionaryPath);
    }
    if (paths.length > 0) {
      this.dictionary.loadFromFiles(paths);
    }
  }

  private clearGhostText(): void {
    if (!this.activeGhost) return;
    const { document, revision } = this.activeGhost;
    this.activeGhost = null;
    this.rpc.notify("winc/setGhostText", {
      document,
      revision,
      text: null,
    });
  }

  private cancelPendingAndClear(): void {
    this.pendingChangeDoc = null;
    this.requestSeq++;
    this.cancelDebounce();
    this.clearGhostText();
  }

  private cancelDebounce(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private getCollapsedCaret(document: number): Position | null {
    const list = this.selections.get(document);
    if (!list || list.length !== 1) return null;
    const primary = list[0];
    if (!primary || !samePosition(primary.start, primary.end)) return null;
    return primary.start;
  }

  private applySettings(raw: unknown): void {
    if (!isRecord(raw)) return;

    this.settings = {
      enabled: typeof raw.enabled === "boolean" ? raw.enabled : this.settings.enabled,
      ghostTextEnabled:
        typeof raw.ghostTextEnabled === "boolean"
          ? raw.ghostTextEnabled
          : this.settings.ghostTextEnabled,
      popupEnabled:
        typeof raw.popupEnabled === "boolean" ? raw.popupEnabled : this.settings.popupEnabled,
      useLspForGhostText:
        typeof raw.useLspForGhostText === "boolean"
          ? raw.useLspForGhostText
          : this.settings.useLspForGhostText,
      scanWorkspace:
        typeof raw.scanWorkspace === "boolean" ? raw.scanWorkspace : this.settings.scanWorkspace,
      extraScanPaths:
        typeof raw.extraScanPaths === "string"
          ? raw.extraScanPaths.trim()
          : this.settings.extraScanPaths,
      dictionaryPath:
        typeof raw.dictionaryPath === "string"
          ? raw.dictionaryPath.trim()
          : this.settings.dictionaryPath,
      minPrefixLength:
        typeof raw.minPrefixLength === "number" && Number.isFinite(raw.minPrefixLength)
          ? Math.max(1, Math.min(10, Math.round(raw.minPrefixLength)))
          : this.settings.minPrefixLength,
      debounceMs:
        typeof raw.debounceMs === "number" && Number.isFinite(raw.debounceMs)
          ? Math.max(20, Math.min(1000, Math.round(raw.debounceMs)))
          : this.settings.debounceMs,
      maxPopupItems:
        typeof raw.maxPopupItems === "number" && Number.isFinite(raw.maxPopupItems)
          ? Math.max(5, Math.min(200, Math.round(raw.maxPopupItems)))
          : this.settings.maxPopupItems,
    };
  }

  private applyLimits(raw: unknown): void {
    if (!isRecord(raw)) return;
    if (typeof raw.ghostBytes === "number" && raw.ghostBytes > 0) {
      this.limits.ghostBytes = raw.ghostBytes;
    }
    if (typeof raw.ghostLines === "number" && raw.ghostLines > 0) {
      this.limits.ghostLines = raw.ghostLines;
    }
  }

  private updateStatusBar(): void {
    if (!this.settings.enabled) {
      this.setStatus("AC: Off", "Click to enable Local Autocomplete (Ctrl+Alt+A).");
      return;
    }
    const stats = this.index.stats();
    this.setStatus(
      `AC: Ready (${stats.symbols})`,
      `${stats.files} files indexed · ${this.dictionary.size} dictionary entries`,
    );
  }

  private setStatus(text: string, tooltip: string): void {
    this.rpc.notify("winc/setStatus", {
      id: "status",
      text,
      tooltip,
      align: "right",
    });
  }
}

function mergeCandidates(
  dictMatches: CompletionCandidate[],
  wsMatches: CompletionCandidate[],
  limit: number,
): CompletionCandidate[] {
  const byLabel = new Map<string, CompletionCandidate>();
  for (const item of [...dictMatches, ...wsMatches]) {
    const existing = byLabel.get(item.label);
    if (!existing || item.score > existing.score) {
      byLabel.set(item.label, item);
    }
  }
  return Array.from(byLabel.values())
    .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
    .slice(0, Math.max(1, limit));
}

function extractLocalRoots(params: RpcParams): string[] {
  const roots = new Set<string>();
  const addValue = (value: unknown): void => {
    if (typeof value === "string" && value.trim()) {
      roots.add(value.trim());
      return;
    }
    if (isRecord(value) && typeof value.path === "string" && value.path.trim() && !value.remote) {
      roots.add(value.path.trim());
    }
  };

  addValue(params.workspace);
  if (Array.isArray(params.folders)) {
    for (const folder of params.folders) {
      addValue(folder);
    }
  }
  return Array.from(roots);
}

function clampGhostText(text: string, limits: GhostLimits): string {
  if (!text) return "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let clamped = lines.slice(0, Math.max(1, limits.ghostLines)).join("\n");
  if (Buffer.byteLength(clamped, "utf8") <= limits.ghostBytes) return clamped;

  let bytes = 0;
  let result = "";
  for (const ch of clamped) {
    const size = Buffer.byteLength(ch, "utf8");
    if (bytes + size > limits.ghostBytes) break;
    result += ch;
    bytes += size;
  }
  return result;
}

function parseSelections(rawList: unknown[]): SelectionEntry[] {
  const result: SelectionEntry[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const start = parsePosition(item.start);
    const end = parsePosition(item.end);
    if (!start || !end) continue;
    result.push({
      start,
      end,
      reversed: item.reversed === true ? true : undefined,
    });
  }
  return result;
}

function parsePosition(value: unknown): Position | null {
  if (!isRecord(value)) return null;
  if (typeof value.line !== "number" || typeof value.column !== "number") return null;
  return { line: value.line, column: value.column };
}

function samePosition(a: Position, b: Position): boolean {
  return a.line === b.line && a.column === b.column;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expandHomePath, scanExternalRepos } from "./repo-scanner.js";
function parseArgs(argv) {
    const repos = [];
    let output = ".winc-autocomplete.json";
    let merge = false;
    let maxFiles = 500;
    let help = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i] ?? "";
        if (arg === "-h" || arg === "--help") {
            help = true;
        }
        else if (arg === "--merge") {
            merge = true;
        }
        else if (arg === "-o" || arg === "--output") {
            const next = argv[++i];
            if (!next)
                throw new Error(`Missing path after ${arg}`);
            output = next;
        }
        else if (arg === "--max-files") {
            const raw = argv[++i];
            const parsed = Number.parseInt(raw ?? "", 10);
            if (!Number.isFinite(parsed) || parsed < 1) {
                throw new Error(`Invalid --max-files value: ${raw ?? ""}`);
            }
            maxFiles = parsed;
        }
        else if (arg.startsWith("-")) {
            throw new Error(`Unknown option: ${arg}`);
        }
        else {
            repos.push(arg);
        }
    }
    return { repos, output, merge, maxFiles, help };
}
function readExistingEntries(filePath) {
    let raw;
    try {
        raw = readFileSync(filePath, "utf8");
    }
    catch (err) {
        if (err.code === "ENOENT")
            return [];
        throw err;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed))
        return parsed;
    if (typeof parsed === "object" && parsed !== null) {
        const entries = parsed.entries;
        if (Array.isArray(entries))
            return entries;
    }
    return [];
}
function printHelp() {
    process.stdout.write([
        "Usage: scan-repos <repo-dir...> [-o output.json] [--merge] [--max-files N]",
        "",
        "Extracts exported symbols, .env keys, and Markdown (.md/.mdx) code snippets",
        "from external repositories (or a parent folder containing multiple repos) into",
        "a dictionary JSON file compatible with Winc Local Autocomplete.",
        "",
        "Options:",
        "  -o, --output <path>   Output JSON path (default: .winc-autocomplete.json)",
        "  --merge               Keep existing entries in the output file",
        "  --max-files <N>       Maximum source files scanned per repo (default: 500)",
        "  -h, --help            Show this help",
        "",
    ].join("\n"));
}
function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help || args.repos.length === 0) {
        printHelp();
        process.exit(args.help ? 0 : 1);
    }
    const outputPath = path.resolve(expandHomePath(args.output));
    const result = scanExternalRepos(args.repos, { maxFilesPerRepo: args.maxFiles });
    const merged = [];
    const seen = new Set();
    if (args.merge) {
        for (const entry of readExistingEntries(outputPath)) {
            if (entry && typeof entry.label === "string" && !seen.has(entry.label)) {
                seen.add(entry.label);
                merged.push(entry);
            }
        }
    }
    for (const entry of result.entries) {
        if (!seen.has(entry.label)) {
            seen.add(entry.label);
            merged.push(entry);
        }
    }
    writeFileSync(outputPath, `${JSON.stringify({ entries: merged }, null, 2)}\n`, "utf8");
    process.stdout.write(`Scanned ${result.reposScanned} repo(s), ${result.filesScanned} file(s) -> wrote ${merged.length} entries to ${outputPath}\n`);
}
main();

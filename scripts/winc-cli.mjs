import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function resolveWincBinary() {
  const candidates = [];
  if (process.env.WINC_BIN) candidates.push(process.env.WINC_BIN);
  candidates.push("winc");

  if (process.platform === "darwin") {
    candidates.push("/Applications/winc.app/Contents/MacOS/winc");
    candidates.push(path.join(os.homedir(), "Applications/winc.app/Contents/MacOS/winc"));
  } else if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "winc", "winc.exe"));
  }

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) && !existsSync(candidate)) continue;
    const probe = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) return candidate;
  }

  return null;
}

const binary = resolveWincBinary();
if (!binary) {
  process.stderr.write(
    "Could not find the `winc` CLI binary. Install Winc, add it to PATH, or set WINC_BIN.\n",
  );
  process.exit(1);
}

const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
process.exit(result.status ?? 1);

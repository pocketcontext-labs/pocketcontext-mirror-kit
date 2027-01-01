import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KIT_ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const TS_HEADER =
  "// SYNCED FROM pocketcontext-mirror-kit — DO NOT EDIT DIRECTLY.\n// Re-sync with: node ../pocketcontext-mirror-kit/packages/parity-oracle/src/cli.mjs sync-kit --dir <repo>\n\n";
const CSS_HEADER =
  "/* SYNCED FROM pocketcontext-mirror-kit — DO NOT EDIT DIRECTLY.\n * Re-sync with: node ../pocketcontext-mirror-kit/packages/parity-oracle/src/cli.mjs sync-kit --dir <repo> */\n\n";

function listKitFiles(srcDir) {
  return fs
    .readdirSync(srcDir)
    .filter((f) => (f.endsWith(".ts") || f.endsWith(".css")) && !f.endsWith(".test.ts"))
    .sort();
}

/**
 * Discovers all PocketContext mirror repositories under `rootDir` (directories
 * starting with `pocketcontext-` that contain `ui/`, `extension/`, and
 * `internal/`). Falls back to known mirror repo names if none are found.
 */
export function discoverMirrorRepos(rootDir) {
  const fallback = [
    "pocketcontext-echo",
    "pocketcontext-mail",
    "pocketcontext-pulse",
    "pocketcontext-tape",
    "pocketcontext-wire",
  ];
  if (!fs.existsSync(rootDir)) return fallback;
  const found = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith("pocketcontext-") || entry.name === "pocketcontext-mirror-kit") continue;
    const full = path.join(rootDir, entry.name);
    if (
      fs.existsSync(path.join(full, "ui")) &&
      fs.existsSync(path.join(full, "extension")) &&
      fs.existsSync(path.join(full, "internal"))
    ) {
      found.push(entry.name);
    }
  }
  return found.length > 0 ? found.sort() : fallback;
}

/**
 * Syncs canonical `@pocketcontext/ui-kit` and `@pocketcontext/ext-kit` source
 * files (`*.ts` and `*.css`) into `<repoDir>/ui/src/kit/` and
 * `<repoDir>/extension/src/kit/` so every PocketContext mirror repository
 * builds 100% standalone (including in isolated GitHub Actions CI) while
 * sharing a byte-identical common base.
 */
export function syncMirrorKitToRepo(repoDir, { checkOnly = false } = {}) {
  const pairs = [
    {
      label: "ui-kit",
      srcDir: path.join(KIT_ROOT, "packages", "ui-kit", "src"),
      dstDir: path.join(repoDir, "ui", "src", "kit"),
    },
    {
      label: "ext-kit",
      srcDir: path.join(KIT_ROOT, "packages", "ext-kit", "src"),
      dstDir: path.join(repoDir, "extension", "src", "kit"),
    },
  ];

  const drifted = [];
  const written = [];

  for (const { label, srcDir, dstDir } of pairs) {
    const files = listKitFiles(srcDir);
    if (!checkOnly) {
      fs.mkdirSync(dstDir, { recursive: true });
    }
    for (const file of files) {
      const header = file.endsWith(".css") ? CSS_HEADER : TS_HEADER;
      const expected = header + fs.readFileSync(path.join(srcDir, file), "utf8");
      const dstPath = path.join(dstDir, file);
      const current = fs.existsSync(dstPath) ? fs.readFileSync(dstPath, "utf8") : null;
      if (current !== expected) {
        if (checkOnly) {
          drifted.push(`${label}/${file}`);
        } else {
          fs.writeFileSync(dstPath, expected, "utf8");
          written.push(`${label}/${file}`);
        }
      }
    }
  }

  return {
    repo: path.basename(repoDir),
    ok: drifted.length === 0,
    written,
    drifted,
  };
}

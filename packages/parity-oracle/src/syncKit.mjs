import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KIT_ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const HEADER = "// SYNCED FROM pocketcontext-mirror-kit — DO NOT EDIT DIRECTLY.\n// Re-sync with: node ../pocketcontext-mirror-kit/packages/parity-oracle/src/cli.mjs sync-kit --dir <repo>\n\n";

function listTsFiles(srcDir) {
  return fs
    .readdirSync(srcDir)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .sort();
}

/**
 * Syncs canonical `@pocketcontext/ui-kit` and `@pocketcontext/ext-kit` source
 * files into `<repoDir>/ui/src/kit/` and `<repoDir>/extension/src/kit/` so
 * every PocketContext mirror repository builds 100% standalone (including in
 * isolated GitHub Actions CI) while sharing a byte-identical common base.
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
    const files = listTsFiles(srcDir);
    if (!checkOnly) {
      fs.mkdirSync(dstDir, { recursive: true });
    }
    for (const file of files) {
      const expected = HEADER + fs.readFileSync(path.join(srcDir, file), "utf8");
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

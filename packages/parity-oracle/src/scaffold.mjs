import fs from "node:fs";
import path from "node:path";
import { syncMirrorKitToRepo } from "./syncKit.mjs";

/**
 * Lightweight parser for `product.spec.yaml` top-level `identity:` and
 * `source:` scalar/list sections (zero external YAML dependency).
 */
export function parseMirrorSpecYaml(yamlText) {
  const sections = { identity: {}, source: { match_patterns: [] }, routes: { ingest: [], ui: [] } };
  let topSection = "";
  let subKey = "";
  for (const rawLine of String(yamlText || "").split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "");
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();

    if (indent === 0 && trimmed.endsWith(":")) {
      topSection = trimmed.slice(0, -1);
      subKey = "";
      continue;
    }
    if (indent === 2 && trimmed.includes(":")) {
      const idx = trimmed.indexOf(":");
      const k = trimmed.slice(0, idx).trim();
      const v = trimmed.slice(idx + 1).trim();
      if (!v) {
        subKey = k;
      } else {
        subKey = "";
        const unquoted = v.replace(/^["']|["']$/g, "");
        if (topSection === "identity") {
          sections.identity[k] = /^\d+$/.test(unquoted) ? Number(unquoted) : unquoted;
        } else if (topSection === "source") {
          sections.source[k] = unquoted;
        }
      }
      continue;
    }
    if (indent >= 4 && trimmed.startsWith("- ")) {
      const val = trimmed.slice(2).trim().replace(/^["']|["']$/g, "");
      if (topSection === "source" && subKey === "match_patterns") {
        sections.source.match_patterns.push(val);
      } else if (topSection === "routes" && (subKey === "ingest" || subKey === "ui")) {
        sections.routes[subKey].push(val);
      }
    }
  }
  return sections;
}

function writeFileIfAllowed(filePath, content, overwrite) {
  if (!overwrite && fs.existsSync(filePath)) return false;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return true;
}

/**
 * Deterministically scaffolds a clean PocketContext mirror repository from a
 * `product.spec.yaml` contract — eliminating ad-hoc copy-and-grep from sibling
 * repos and guaranteeing Stock Apps forest-green tokens, zero inline scripts,
 * synced `ui/src/kit` + `extension/src/kit`, and a `docs/contract.json` seed
 * before parallel build workers start.
 */
export function scaffoldMirrorRepo({ specPath, outDir, overwrite = false }) {
  const rawYaml = fs.readFileSync(specPath, "utf8");
  const spec = parseMirrorSpecYaml(rawYaml);
  const id = spec.identity;
  const src = spec.source;

  for (const reqKey of [
    "app_id",
    "display_name",
    "command",
    "module",
    "default_port",
    "db_file",
    "config_file",
    "env_prefix",
    "local_key_header",
    "ingest_token_header",
    "ingest_token_prefix",
    "drop_build_tag",
  ]) {
    if (!id[reqKey]) {
      throw new Error(`product.spec.yaml missing required identity.${reqKey}`);
    }
  }

  fs.mkdirSync(outDir, { recursive: true });
  const created = [];
  const emit = (rel, content) => {
    if (writeFileIfAllowed(path.join(outDir, rel), content, overwrite)) {
      created.push(rel);
    }
  };

  const ingestRoutes =
    spec.routes.ingest.length > 0
      ? spec.routes.ingest
      : ["POST /api/ingest/batch", "GET /api/ingest/ping", "HEAD /api/ingest/ping"];

  emit(
    ".gitignore",
    ["bin/", "ui/node_modules/", "ui/dist/", "extension/node_modules/", "extension/dist/", "drop/build/", "internal/dropsupervisor/assets/litestream-linux-amd64.gz", "*.db", "*.db-wal", "*.db-shm", ""].join("\n"),
  );

  emit(
    "AGENTS.md",
    [
      `# ${id.display_name} — Agent Instructions`,
      "",
      `- **Go module:** \`${id.module}\``,
      `- **Default port:** \`${id.default_port}\` · **Database:** \`${id.db_file}\` · **Config:** \`${id.config_file}\` · **Env prefix:** \`${id.env_prefix}\``,
      `- **Drop guest build tag:** \`${id.drop_build_tag}\` (\`app: "${id.app_id}"\`, \`drop/v2\`, \`1×\` 256 MiB, \`identity_login_v1\`, \`platform_backup_v1\`, \`s3_replica\`)`,
      "",
      "## Invariants",
      "",
      `1. **Secret isolation:** \`users\`, \`ingest_tokens\`, and \`${id.app_id}_settings\` MUST NEVER appear in \`server.json\`.`,
      `2. **Read-only ping:** \`GET/HEAD /api/ingest/ping\` MUST use \`mirror.IngestTokenStore.AuthenticateReadOnly\` and \`mirror.ExtensionStatusStore.RecordReadOnly\` (zero SQLite writes).`,
      "3. **MCP payload hygiene:** Strip inline base64 `*_data` columns via `mirror.StripBinaryMedia` / `mirror.MarshalWithoutBinaryMedia` and keep UI/API/MCP in 100% parity.",
      "4. **Stock Apps theme:** Use canonical `#275d45` light / `#4c9a76` dark palette (`ui/src/kit/stockTokens.css`), zero raw `data:` URIs in `<img>`, and zero inline `<script>` tags.",
      "5. **Zero JSVM:** All PocketBase hooks and migrations remain compiled Go.",
      "",
    ].join("\n"),
  );

  emit(
    "embed.go",
    [
      `package ${id.app_id}assets`,
      "",
      'import "embed"',
      "",
      "//go:embed all:ui/dist all:extension/bundle",
      "var Assets embed.FS",
      "",
    ].join("\n"),
  );

  emit("extension/bundle/README.txt", "Built Chrome extension ZIP is generated here by `cd extension && pnpm build`.\n");

  emit(
    "ui/index.html",
    [
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="UTF-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
      `    <title>${id.display_name}</title>`,
      '    <link rel="icon" type="image/x-icon" href="/favicon.ico" />',
      '    <link rel="manifest" href="/manifest.webmanifest" />',
      "  </head>",
      "  <body>",
      '    <div id="root"></div>',
      '    <script type="module" src="/src/main.tsx"></script>',
      "  </body>",
      "</html>",
      "",
    ].join("\n"),
  );

  emit(
    "ui/src/assets/brand/favicon.svg",
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">',
      '  <rect width="64" height="64" rx="14" fill="#275d45" />',
      '  <rect x="14" y="18" width="36" height="28" rx="6" fill="none" stroke="#ffffff" stroke-width="4" />',
      '  <circle cx="26" cy="32" r="4" fill="#ffffff" />',
      '  <circle cx="38" cy="32" r="4" fill="#ffffff" />',
      "</svg>",
      "",
    ].join("\n"),
  );

  emit(
    "ui/src/styles.css",
    [
      '@import "tailwindcss";',
      '@import "./kit/stockTokens.css";',
      "",
      "@layer base {",
      "  * { box-sizing: border-box; }",
      "  html, body {",
      "    margin: 0;",
      "    min-height: 100%;",
      "    background: var(--pc-bg);",
      "    color: var(--pc-text);",
      '    font-family: Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      "    overflow-x: clip;",
      "  }",
      "}",
      "",
    ].join("\n"),
  );

  emit(
    "extension/manifest.json",
    JSON.stringify(
      {
        manifest_version: 3,
        name: `${id.display_name} — ${src.name || "Web"} Companion`,
        version: "0.1.0",
        description: `Passive read-only companion extension for ${id.display_name}.`,
        permissions: ["storage", "tabs", "alarms"],
        host_permissions: [...(src.match_patterns || []), "http://127.0.0.1/*", "http://localhost/*", "https://*/*"],
        background: { service_worker: "background.js", type: "module" },
        action: { default_popup: "popup.html", default_title: id.display_name },
        content_scripts: [
          {
            matches: src.match_patterns || [],
            js: ["content.js"],
            run_at: "document_idle",
          },
        ],
      },
      null,
      2,
    ) + "\n",
  );

  emit(
    "docs/contract.json",
    JSON.stringify(
      {
        schema: "pocketcontext.mirror.contract/v1",
        app_id: id.app_id,
        display_name: id.display_name,
        ingest_token_header: id.ingest_token_header,
        ingest_token_prefix: id.ingest_token_prefix,
        ingest_routes: ingestRoutes,
        canonical_ops: {
          "token.create": {
            request: { op: "token.create", input: { label: "string" } },
            response: {
              token: {
                id: "string",
                label: "string",
                token_prefix: "string",
                last_used_at: "string",
                revoked_at: "string",
                created: "string",
                active: "boolean",
              },
              secret: `${id.ingest_token_prefix}<48-hex-chars>`,
            },
          },
          "workspace.info": {
            response_required_keys: ["app", "display_name", "version", "read_ops", "write_ops", "extension", "portable_backup"],
          },
        },
      },
      null,
      2,
    ) + "\n",
  );

  emit(
    "Makefile",
    [
      "SHELL := /bin/bash",
      `BIN := bin/${id.command}`,
      "",
      ".PHONY: ui ext build test",
      "ui:",
      "\tcd ui && pnpm typecheck && pnpm test && pnpm build",
      "",
      "ext:",
      "\tcd extension && pnpm typecheck && pnpm test && pnpm build",
      "",
      "build: ui ext",
      `\tCGO_ENABLED=1 go build -tags "$$(cat build-tags.txt)" -o $(BIN) ./cmd/${id.command}`,
      "",
      "test:",
      '\tCGO_ENABLED=1 go test -tags "$$(cat build-tags.txt)" ./...',
      "",
    ].join("\n"),
  );

  const kitSync = syncMirrorKitToRepo(outDir, { checkOnly: false });

  return {
    ok: true,
    outDir,
    appId: id.app_id,
    displayName: id.display_name,
    created,
    kitSynced: kitSync.written,
  };
}

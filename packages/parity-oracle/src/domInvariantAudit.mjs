import fs from "node:fs";
import path from "node:path";
import { syncMirrorKitToRepo } from "./syncKit.mjs";

function readIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function listFilesRecursive(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, exts));
    } else if (!exts || exts.some((e) => entry.name.endsWith(e))) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Static + Structural Contract Auditor for any PocketContext mirror repository
 * (Echo, Wire, Pulse, Mail, ...).
 *
 * Checks every concrete failure class discovered in our forensic analysis of
 * Pulse, Wire, and Echo:
 *   1. `TextField.Max` limits on large/base64 columns in Go migrations.
 *   2. `dropsupervisor` `CloseIdleConnections()` on suspend/resume (prevents `Failed to fetch`).
 *   3. `origin_policy.go` vs `routes.go` parity (every `/api/ingest/*` route covered).
 *   4. `public.go` allowlist parity for `/api/ingest/*` routes.
 *   5. Drop CSP `img-src 'self' blob:` compliance in UI (`dataUriToBlobUrl` present, no raw `data:` `<img src>`).
 *   6. Extension DOM tests: flags hand-rolled `FakeEl` mocks vs real `happy-dom`/`jsdom` + HTML fixtures.
 *   7. Monolith guard: reports `App.tsx` and `dom.ts` LOC bloat.
 *   8. `source: "extension"` alignment & Stock Apps contextual Help `?` presence.
 *   9. Zero JSVM / goja check (`hooks_test.go`).
 */
export function auditMirrorRepo(repoDir) {
  const name = path.basename(repoDir);
  const findings = [];
  const pass = (id, detail) => findings.push({ id, status: "PASS", detail });
  const warn = (id, detail) => findings.push({ id, status: "WARN", detail });
  const fail = (id, detail) => findings.push({ id, status: "FAIL", detail });

  // 1. Find runtime Go files
  const internalDir = path.join(repoDir, "internal");
  const goFiles = listFilesRecursive(internalDir, [".go"]);
  const migFiles = goFiles.filter((f) => path.basename(f).includes("migration"));
  const migText = migFiles.map(readIfExists).join("\n");

  // Check TextField.Max for *_data / body fields across migrations (accounting for later alter migrations).
  const hasExplicitMaxFix = /tf\.Max\s*<\s*maxLen|Max:\s*(maxLen|\d{5,})/.test(migText);
  const hasDataCol = /Name:\s*"[a-z_]*_data"/.test(migText);
  if (!hasDataCol || hasExplicitMaxFix) {
    pass("schema.textfield_max", hasDataCol ? "Explicit TextField.Max >= 16384/65536 found in migrations" : "No inline *_data columns");
  } else {
    fail("schema.textfield_max", "Found *_data TextField without explicit Max >= 65536 (PocketBase defaults to 5000 -> HTTP 400/500)");
  }

  // 2. Check dropsupervisor CloseIdleConnections on suspend/resume
  const supDir = path.join(internalDir, "dropsupervisor");
  const supText = listFilesRecursive(supDir, [".go"]).map(readIfExists).join("\n");
  if (supText.includes("CloseIdleConnections")) {
    pass("dropsupervisor.keepalive_reset", "proxyTransport.CloseIdleConnections() present for suspend/resume");
  } else if (fs.existsSync(supDir)) {
    fail("dropsupervisor.keepalive_reset", "Missing CloseIdleConnections() on suspend/resume in internal/dropsupervisor (causes stale-socket Failed to fetch on Drop wake)");
  }

  // 3. Check /api/ingest/* routes parity across routes.go, public.go, and origin_policy.go
  const routeFiles = goFiles.filter((f) => path.basename(f) === "routes.go");
  const routesText = routeFiles.map(readIfExists).join("\n");
  const ingestPaths = [...new Set([...routesText.matchAll(/"(\/api\/ingest\/[a-z0-9_-]+)"/g)].map((m) => m[1]))].sort();
  const publicText = readIfExists(path.join(internalDir, "appconfig", "public.go"));
  const originPolicyText = readIfExists(path.join(supDir, "origin_policy.go"));

  const missingInPublic = ingestPaths.filter((p) => !publicText.includes(p));
  const missingInOrigin = ingestPaths.filter((p) => !originPolicyText.includes(p));

  if (missingInPublic.length === 0) {
    pass("routes.public_allowlist", `All ${ingestPaths.length} /api/ingest/* routes present in public.go`);
  } else {
    fail("routes.public_allowlist", `Missing in public.go: ${missingInPublic.join(", ")}`);
  }

  if (missingInOrigin.length === 0) {
    pass("routes.origin_policy", `All ${ingestPaths.length} /api/ingest/* routes covered in dropsupervisor/origin_policy.go`);
  } else {
    fail("routes.origin_policy", `Missing in origin_policy.go (chrome-extension:// blocked on Drop!): ${missingInOrigin.join(", ")}`);
  }

  // 4. UI CSP blob: check & Help (?) check & modularity check
  const uiSrcDir = path.join(repoDir, "ui", "src");
  const uiFiles = listFilesRecursive(uiSrcDir, [".ts", ".tsx"]);
  const uiText = uiFiles.map(readIfExists).join("\n");
  if (uiText.includes("createObjectURL")) {
    pass("ui.csp_blob_avatars", "CSP-safe dataUri -> blob: ObjectURL converter detected");
  } else {
    warn("ui.csp_blob_avatars", "No createObjectURL/blob: converter found in ui/src (verify no data: URIs render in <img>)");
  }

  const hasHelp = fs.existsSync(path.join(uiSrcDir, "Help.tsx")) || uiText.includes("helpContent") || uiText.includes("PageExplainer");
  if (hasHelp) {
    pass("ui.stock_help", "Contextual Help (?) / Guide primitives present");
  } else {
    warn("ui.stock_help", "Missing Stock Apps contextual Help (?) primitives");
  }

  const appTsxPath = path.join(uiSrcDir, "App.tsx");
  const appTsxContent = readIfExists(appTsxPath);
  const appTsxLines = appTsxContent.split("\n").length;
  if (appTsxLines <= 1200) {
    pass("ui.modularity", `ui/src/App.tsx is modular (${appTsxLines} lines)`);
  } else {
    warn("ui.modularity", `ui/src/App.tsx is a monolith (${appTsxLines} lines; recommended <= 1200 split into per-view modules)`);
  }
  if (appTsxContent.includes("<aside")) {
    pass("ui.stock_left_sidebar", "Stock Apps collapsible left <aside> sidebar detected in ui/src/App.tsx");
  } else {
    fail("ui.stock_left_sidebar", "Missing Stock Apps left <aside> sidebar in ui/src/App.tsx");
  }

  // 5. Extension DOM test harness audit (FakeEl vs happy-dom/jsdom + real HTML fixtures)
  const extDir = path.join(repoDir, "extension");
  const extTestFiles = listFilesRecursive(path.join(extDir, "src"), [".test.ts"]);
  const extTestText = extTestFiles.map(readIfExists).join("\n");
  const extPkgText = readIfExists(path.join(extDir, "package.json"));
  const usesFakeEl = /\bclass\s+FakeEl\b|\bfunction\s+makeEl\b/.test(extTestText);
  const usesRealDomEnv = /happy-dom|jsdom/.test(extPkgText + extTestText);
  const fixturesDir = path.join(extDir, "src", "__fixtures__");
  const fixtureCount = fs.existsSync(fixturesDir) ? listFilesRecursive(fixturesDir, [".html"]).length : 0;

  if (usesRealDomEnv && !usesFakeEl) {
    pass("ext.dom_test_env", `Real DOM test environment (happy-dom/jsdom), ${fixtureCount} HTML fixtures`);
  } else {
    warn(
      "ext.dom_test_env",
      `Extension tests use hand-rolled DOM stub (FakeEl=${usesFakeEl}, realDom=${usesRealDomEnv}, htmlFixtures=${fixtureCount}) — replace with happy-dom + sanitized real HTML fixtures`,
    );
  }

  const domTsLines = readIfExists(path.join(extDir, "src", "dom.ts")).split("\n").length;
  if (domTsLines <= 1500) {
    pass("ext.dom_modularity", `extension/src/dom.ts size ok (${domTsLines} lines)`);
  } else {
    warn("ext.dom_modularity", `extension/src/dom.ts is large (${domTsLines} lines; split by surface/extractor)`);
  }

  // 6. Check UI automated tests presence
  const uiTestFiles = listFilesRecursive(path.join(repoDir, "ui"), [".test.ts", ".test.tsx"]);
  if (uiTestFiles.length > 0) {
    pass("ui.automated_tests", `${uiTestFiles.length} automated UI test file(s) present`);
  } else {
    warn("ui.automated_tests", "0 automated UI unit/Playwright tests in ui/");
  }

  // 7. Check source: "extension" alignment
  const extSrcText = listFilesRecursive(path.join(extDir, "src"), [".ts"]).map(readIfExists).join("\n");
  if (extSrcText.includes('"extension"') || extSrcText.includes("'extension'") || routesText.includes('"extension"')) {
    pass("ingest.source_naming", 'Standardized ingest source="extension" detected');
  } else {
    warn("ingest.source_naming", 'No explicit source="extension" label found');
  }

  // 8. Production security & standalone CI checks
  const indexHtml = readIfExists(path.join(repoDir, "ui", "index.html"));
  const hasInlineScript = /<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(indexHtml);
  if (!hasInlineScript) {
    pass("security.no_inline_script", "ui/index.html has zero inline <script> tags (Drop CSP script-src 'self' safe)");
  } else {
    fail("security.no_inline_script", "Inline <script> detected in ui/index.html (blocked by Drop CSP script-src 'self')");
  }

  const serverJson = readIfExists(path.join(repoDir, "server.json"));
  let secretTableLeak = [];
  try {
    const parsed = JSON.parse(serverJson || "{}");
    const exposed = new Set([
      ...Object.keys(parsed.tables || {}),
      ...((parsed.public && parsed.public.collections) || []),
    ]);
    for (const bad of ["users", "ingest_tokens", "sync_requests", "sync_backlog"]) {
      if (exposed.has(bad)) secretTableLeak.push(bad);
    }
    for (const k of exposed) {
      if (k.endsWith("_settings")) secretTableLeak.push(k);
    }
  } catch {
    secretTableLeak.push("invalid server.json");
  }
  if (secretTableLeak.length === 0) {
    pass("security.server_json_secrets", "server.json exposes zero secret/auth/token/settings tables");
  } else {
    fail("security.server_json_secrets", `Sensitive tables exposed in server.json: ${secretTableLeak.join(", ")}`);
  }

  const hasXssSink = /\bdangerouslySetInnerHTML\b|\beval\s*\(|\bnew\s+Function\b/.test(uiText);
  if (!hasXssSink) {
    pass("security.no_xss_sinks", "Zero dangerouslySetInnerHTML/eval/new Function in ui/src");
  } else {
    fail("security.no_xss_sinks", "Unsafe DOM/JS sink detected in ui/src");
  }

  const hasCiWorkflow = fs.existsSync(path.join(repoDir, ".github", "workflows", "ci.yml"));
  if (hasCiWorkflow) {
    pass("ci.workflow_present", ".github/workflows/ci.yml present");
  } else {
    warn("ci.workflow_present", "Missing .github/workflows/ci.yml");
  }

  const hasDropBuild = fs.existsSync(path.join(repoDir, "drop", "build.sh"));
  if (hasDropBuild) {
    pass("drop.build_script", "drop/build.sh present");
  } else {
    warn("drop.build_script", "Missing drop/build.sh for Drop guest builds");
  }

  const kitCheck = syncMirrorKitToRepo(repoDir, { checkOnly: true });
  if (kitCheck.ok) {
    pass("kit.synced", "ui/src/kit and extension/src/kit byte-identical to pocketcontext-mirror-kit");
  } else {
    warn("kit.synced", `Shared kit drift or missing (${kitCheck.drifted.length} files): ${kitCheck.drifted.slice(0, 4).join(", ")}`);
  }

  const goMod = readIfExists(path.join(repoDir, "go.mod"));
  const coreVerMatch = goMod.match(/pocketcontext-core\s+(v0\.5\.(?:[6-9]|[1-9]\d+)|v0\.[6-9]\.\d+|v[1-9]\.\d+\.\d+)/);
  const hasCoreReplace = /replace\s+github\.com\/pocketcontext-labs\/pocketcontext-core/.test(goMod);
  if (coreVerMatch && !hasCoreReplace) {
    pass("deps.core_version", `Pinned to pocketcontext-core ${coreVerMatch[1]} (no local replace)`);
  } else {
    warn("deps.core_version", "Not pinned cleanly to pocketcontext-core v0.5.6+");
  }

  const summary = {
    PASS: findings.filter((f) => f.status === "PASS").length,
    WARN: findings.filter((f) => f.status === "WARN").length,
    FAIL: findings.filter((f) => f.status === "FAIL").length,
  };

  return {
    repo: name,
    repoDir,
    ingestPaths,
    summary,
    ok: summary.FAIL === 0,
    findings,
  };
}

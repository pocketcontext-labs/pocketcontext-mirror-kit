#!/usr/bin/env node
import path from "node:path";
import { auditMirrorRepo } from "./domInvariantAudit.mjs";
import { startDropLocalParityProxy } from "./dropLocalProxy.mjs";
import { runMirrorUiOracle } from "./parityOracle.mjs";
import { runLiveRecon } from "./recon.mjs";
import { syncMirrorKitToRepo } from "./syncKit.mjs";
import { validateLiveMirrorApp } from "./validateLiveApp.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[k] = true;
      } else {
        args[k] = next;
        i++;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];

if (cmd === "audit-repo") {
  const dir = path.resolve(args.dir || args._[1] || ".");
  const report = auditMirrorRepo(dir);
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
} else if (cmd === "audit-all") {
  const root = path.resolve(args.root || path.join(process.cwd(), ".."));
  const names = (args.repos || "pocketcontext-echo,pocketcontext-wire,pocketcontext-pulse,pocketcontext-mail")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const reports = names.map((n) => auditMirrorRepo(path.join(root, n)));
  console.log(JSON.stringify(reports, null, 2));
  process.exit(reports.every((r) => r.ok) ? 0 : 1);
} else if (cmd === "recon") {
  const res = await runLiveRecon({
    cdpUrl: args.cdp || undefined,
    targetUrl: args.url,
    rootSelector: args.selector || "body",
    outDir: path.resolve(args.out || "./artifacts/recon"),
    name: args.name || "capture",
  });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === "oracle") {
  const routes = String(args.routes || "#/")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const res = await runMirrorUiOracle({
    baseUrl: args.url,
    routes,
    outDir: args.out ? path.resolve(args.out) : undefined,
    checkBackForward: args["no-history"] ? false : true,
    scrollBottomSelector: args["scroll-selector"] || null,
  });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.ok ? 0 : 1);
} else if (cmd === "drop-proxy") {
  const proxy = await startDropLocalParityProxy({
    upstreamBaseUrl: args.upstream,
    tokenHeader: args["token-header"] || "X-Mirror-Ingest-Token",
    listenPort: Number(args.port || 18099),
  });
  console.log(`Drop-Parity proxy listening on ${proxy.url} -> ${args.upstream}`);
} else if (cmd === "sync-kit") {
  const checkOnly = Boolean(args.check);
  if (args.dir) {
    const res = syncMirrorKitToRepo(path.resolve(args.dir), { checkOnly });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }
  const root = path.resolve(args.root || path.join(process.cwd(), ".."));
  const names = (args.repos || "pocketcontext-echo,pocketcontext-wire,pocketcontext-pulse,pocketcontext-mail")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const results = names.map((n) => syncMirrorKitToRepo(path.join(root, n), { checkOnly }));
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.every((r) => r.ok) ? 0 : 1);
} else if (cmd === "validate-app") {
  const routes = String(args.routes || "#/")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const res = await validateLiveMirrorApp({
    repoDir: path.resolve(args.dir || "."),
    cmdPkg: args.cmd || `./cmd/${path.basename(path.resolve(args.dir || "."))}`,
    tokenHeader: args["token-header"] || "X-Mirror-Ingest-Token",
    routes,
    outDir: args.out ? path.resolve(args.out) : undefined,
  });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.ok ? 0 : 1);
} else {
  console.error(
    "Usage: mirror-oracle <audit-repo|audit-all|recon|oracle|validate-app|drop-proxy> [--dir PATH] [--url URL] [--cdp URL] [--routes #/,#/chats] [--out DIR]",
  );
  process.exit(2);
}

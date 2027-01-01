"""
Zero-Human PocketContext Mirror App Factory (`run_workflow` script).

Upgraded pipeline incorporating all lessons from Pulse, Wire, Echo, Mail, and Tape:
  - Stage 1: Spec validation + deterministic `scaffold` + Chrome CDP Recon (DOM + SPA JSON globals)
  - Stage 1.5: Shared API & Ops Contract (`docs/contract.json`) before parallel build
  - Stage 2: Parallel Build Workers (Go backend, Chrome MV3 extension, Modular React UI)
  - Stage 3: Local Drop-Parity Oracle + Cold-Resume Fault Injection + Interactive Token Smoke +
             Full-Screen Visual Critique + UI/API/MCP Parity Gate

Usage with Antigravity `run_workflow`:
    ScriptPath: .../pocketcontext-mirror-kit/packages/app-factory/workflow/build_mirror_app.py
    Args: {
        "spec_path": ".../specs/pocketcontext-tape.spec.yaml",
        "target_dir": "/Users/alberto/code/pocketcontext-labs/pocketcontext-tape",
        "cdp_url": "http://127.0.0.1:9222"  # optional pre-authenticated Chrome
    }
"""
import json
import os

spec_path = args["spec_path"]
target_dir = args["target_dir"]
cdp_url = args.get("cdp_url", "")
kit_dir = os.path.abspath(os.path.join(os.path.dirname(spec_path), "..", "..", ".."))
cli_path = os.path.join(kit_dir, "packages", "parity-oracle", "src", "cli.mjs")

with phase("stage-1-scaffold-and-recon"):
    recon = agent(
        role="Scaffolder, Recon & Contract Architect",
        prompt=(
            f"Read the Product Contract at {spec_path} and {kit_dir}/README.md.\n"
            f"1. Validate all invariants (unique port, TextField.Max >= 16384/65536 for *_data/*_json/*_md/*_text, zero JSVM, source='extension', zero redundant manual tracking state duplicating the source platform).\n"
            f"2. Run deterministic scaffolder: `node {cli_path} scaffold --spec {spec_path} --out {target_dir}` (creates clean Stock Apps forest-green #275d45 tokens, synced ui/src/kit + extension/src/kit, zero inline scripts, and initial docs/contract.json).\n"
            f"3. If cdp_url ({cdp_url!r}) is non-empty, run `node {cli_path} recon --cdp {cdp_url}` (using `--globals` for SPA JSON fixtures when applicable; recon.mjs automatically falls back to raw WebSocket CDP on Chrome 159+) against canonical views and save PII-sanitized fixtures in `{target_dir}/extension/src/__fixtures__/`.\n"
            f"4. Finalize `{target_dir}/docs/contract.json` specifying EVERY read/write op input & response shape (strictly keeping `token.create` -> `{{ token: IngestTokenMeta, secret: string }}`, `workspace.info` with `extension` + `portable_backup`, and `search.global` filters) BEFORE parallel workers begin.\n"
            f"5. Return a JSON summary of scaffolded files, finalized ops contract, and captured fixtures."
        ),
    )

with phase("stage-2-parallel-build"):
    backend_task, ext_task, ui_task = parallel(
        lambda: agent(
            role="Go Backend Builder",
            prompt=(
                f"Implement the Go backend in {target_dir} strictly matching {spec_path} and {target_dir}/docs/contract.json.\n"
                "Requirements:\n"
                "- Native Go migrations only (zero JSVM).\n"
                "- Use pocketcontext-core/mirror primitives: RecordID, IngestTokenStore (AuthenticateReadOnly on GET/HEAD /api/ingest/ping -> ZERO SQLite writes; AuthenticateWrite throttled to 1h), ExtensionStatusStore (RecordReadOnly on ping, RecordWrite on batch), ExtensionOriginPolicy, CheckTextFieldLimits, NewLoopbackProxyTransport (CloseIdleConnections on suspend/resume), CheckMemoryBudget, and StripBinaryMedia / MarshalWithoutBinaryMedia on ALL MCP responses.\n"
                "- Implement local stdio MCP subcommand (`<app> mcp [--db PATH | --url URL]`) reusing the exact same 5 MCP tools as remote HTTP MCP.\n"
                "- Embed built extension ZIP under extension/bundle/extension.zip and expose GET /api/<app>/extension.zip (owner auth + public.go allowlist).\n"
                "- Add `internal/client/mcp_parity_test.go` (verifying UI/API/MCP op parity, zero base64 *_data in MCP payloads, and zero secret tables in schema) plus dirty-data + 90 KiB payload + GOMEMLIMIT=140MiB tests.\n"
                "- Run `CGO_ENABLED=1 go test -tags \"$(cat build-tags.txt)\" ./...` until 100% green."
            ),
        ),
        lambda: agent(
            role="Chrome Extension Builder",
            prompt=(
                f"Implement the Chrome MV3 extension in {target_dir}/extension strictly matching {spec_path} and {target_dir}/docs/contract.json using `extension/src/kit/`.\n"
                "Requirements:\n"
                "- Use SerializedBatchQueue (Sync now drains to 0), safeRuntimeMessage, buildIngestHeaders (sends X-Extension-Version), devHotReload (gated by DEV_HOT_RELOAD=1).\n"
                "- For passive SPA mirrors, use SpaDwellCaptureController (route dwell timer + visibility pause + hydration retries), TabCaptureStateStore + updateTabCaptureBadge (green #275d45 ✓ badge + popup Current Page card with 1-click Open in Mirror), and createPageBridgeClient when reading MAIN-world globals.\n"
                "- For sidebar-walker mirrors with opt-in Autopilot, use shouldSkipUnchangedThread + extractCleanTextWithEmoji + parseLocaleNumericDate.\n"
                "- Build both extension/dist and deterministic extension/bundle/extension.zip in extension/build.mjs.\n"
                "- Test extractors in Vitest with `happy-dom` against sanitized HTML/JSON fixtures (NEVER write FakeEl mocks).\n"
                "- Run `pnpm typecheck && pnpm test && pnpm build` until 100% green."
            ),
        ),
        lambda: agent(
            role="Modular React UI Builder",
            prompt=(
                f"Implement the modular React UI in {target_dir}/ui strictly matching {spec_path} and {target_dir}/docs/contract.json using `ui/src/kit/`.\n"
                "Requirements:\n"
                "- Keep Stock Apps forest-green palette (`ui/src/kit/stockTokens.css`: #275d45 light / #4c9a76 dark), zero raw data: URIs in <img> (use BlobUrlCache), and `.pc-prose` for markdown/guides so Tailwind v4 list markers render.\n"
                "- Split views into separate files (App.tsx <= 600 lines, each view <= 900 lines).\n"
                "- Use `extractCreatedTokenSecret` from `ui/src/kit/mirrorApiContract.ts` for token creation, `retryReadFetch` default 5-attempt cold-resume backoff + `createVisibilityRefreshController` (stale-while-revalidate: never overwrite loaded items with a red 'Failed to fetch' banner on wake).\n"
                "- Use CompactTipBar (`formatCompactTipText`) instead of tall explainer boxes, live-as-you-type zero-query Search with an on-demand `</> Syntax` popover, and Copy Prompt Studio (`ui/src/kit/promptTemplates.ts`) where appropriate.\n"
                "- Do NOT add redundant manual tracking states (e.g. unread/watch_status) that duplicate the source platform.\n"
                "- Run `pnpm typecheck && pnpm test && pnpm build` until 100% green."
            ),
        ),
    )

with phase("stage-3-parity-oracle-and-visual-gate"):
    oracle = agent(
        role="Drop-Parity, Visual & MCP Critic",
        prompt=(
            f"Verify {target_dir} end-to-end in Loop 1:\n"
            f"1. Run `node {cli_path} audit-repo --dir {target_dir}` (must have 0 FAIL and review every WARN).\n"
            f"2. Run `node {cli_path} validate-app --dir {target_dir}` (builds binary behind dropLocalProxy with Drop CSP, verifies canonical token.create contract, clicks Generate Ingest Token interactively on #/connect, checks zero horizontal overflow, zero stripped prose list markers, zero broken images, and Back/Forward history).\n"
            f"3. Test cold-resume resilience using `drop-proxy --simulate-cold-resume 2` verifying `retryReadFetch` recovers silently without showing 'Failed to fetch'.\n"
            f"4. Capture and visually inspect screenshots of EVERY view (Overview, List, Detail, Search, Prompts, Contacts/Channels, Connect, Guide) with `read_file` and fix any visual density, pill-wall, clipping, or layout issue.\n"
            f"5. Verify 100% UI/API/MCP parity (including stdio `<app> mcp` smoke check and payload size without base64 media).\n"
            f"6. When releasing, generate the exact Drop Dev catalog update prompt via `node {cli_path} catalog-snippet --repo <org/repo> --tag <vX.Y.Z>`."
        ),
    )

result = {
    "spec": spec_path,
    "target_dir": target_dir,
    "recon": recon,
    "backend": backend_task,
    "extension": ext_task,
    "ui": ui_task,
    "oracle": oracle,
}
print(json.dumps(result, indent=2, default=str))

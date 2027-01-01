# PocketContext Mirror App Factory (Autonomous Pipeline)

## Overview

Builds a new PocketContext passive-capture mirror application from a single declarative `product.spec.yaml` contract with zero manual screenshot/reload loops:

1. **Stage 1 — Spec Validation, Deterministic Scaffold & Chrome CDP Recon:**
   - Validates `product.spec.yaml` (identities, unique port, `TextField.Max` limits for `*_data`/`*_json`/`*_md`/`*_text`, zero JSVM, `source: "extension"`, passive-mirror minimalism with no redundant manual tracking states like `unread`/`watch_status`).
   - Runs `mirror-oracle scaffold --spec <spec.yaml> --out <dir>` to generate a clean Stock Apps skeleton (forest-green `#275d45` / `#4c9a76` palette, synced `ui/src/kit` + `extension/src/kit`, zero inline scripts, `docs/contract.json` seed) — zero ad-hoc copying from sibling repos.
   - Connects to a pre-authenticated Chrome dev profile (`--remote-debugging-port=9222`, with automatic raw WebSocket CDP fallback on Chrome 159+), capturing PII-sanitized HTML fixtures and SPA global JSON fixtures (`--globals`).
   - Finalizes `docs/contract.json` (shared read/write op contract, canonical `token.create` `{ token, secret }`, `workspace.info`, ingest batch schema) **before** parallel workers start.
2. **Stage 2 — Parallel Build Workers (3 isolated agents against `docs/contract.json`):**
   - `backend-worker`: Native Go schema/migrations on `pocketcontext-core/mirror` (`IngestTokenStore` with zero-write `AuthenticateReadOnly` on `/api/ingest/ping` + 1h write throttling, `ExtensionStatusStore`, `StripBinaryMedia` on MCP payloads, local stdio `<app> mcp` subcommand, FTS5 search, `mcp_parity_test.go`, dirty-data + 90 KiB + `GOMEMLIMIT` tests).
   - `extension-worker`: Chrome MV3 extension on `@pocketcontext/ext-kit` (`SerializedBatchQueue`, `SpaDwellCaptureController`, `TabCaptureStateStore` + green `✓` badge, `createPageBridgeClient`, or `shouldSkipUnchangedThread` for sidebar walkers) tested in `happy-dom` against sanitized HTML/JSON fixtures.
   - `ui-worker`: Modular React UI (`App.tsx <= 600` LoC, every view `<= 900` LoC) on `@pocketcontext/ui-kit` (`stockTokens.css` with `#275d45` + Tailwind v4 `.pc-prose` list-marker fix, `retryReadFetch` 5-attempt cold-resume backoff + `createVisibilityRefreshController`, `extractCreatedTokenSecret`, `CompactTipBar`, live zero-query Search with `</> Syntax` popover, and Copy Prompt Studio).
3. **Stage 3 — Loop 1 Drop-Parity, Cold-Resume, Interactive & Visual Gate:**
   - Runs `audit-repo` (0 `FAIL`), `validate-app` behind `dropLocalProxy` (enforcing Drop CSP, canonical `token.create`, interactive click on *Generate Ingest Token*, zero horizontal overflow, zero stripped prose list markers, zero broken `<img>`, Back/Forward history), cold-resume fault injection (`--simulate-cold-resume 2`), full-screen visual self-critique across **all** routes, and UI/API/MCP parity verification.
4. **Stage 4 — Release & Drop Catalog Snippet:**
   - Runs `mirror-oracle catalog-snippet --repo <owner/repo> --tag <vX.Y.Z>` to generate exact SHA-256 checksums, `listings.json` JSON, and a ready-to-paste Drop Dev catalog update prompt.

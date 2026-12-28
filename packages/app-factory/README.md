# PocketContext Mirror App Factory (6-Stage Autonomous Pipeline)

## Overview

Builds a new PocketContext passive-capture mirror application from a single declarative `product.spec.yaml` contract with zero manual screenshot/reload loops:

1. **Stage 1 — Product Contract:** Validates `product.spec.yaml` (identities, port, collections, `TextField.Max` limits, case-consistent `natural_key` policy, Autopilot archetype, Stock Apps invariants).
2. **Stage 2 — Live Recon (Chrome CDP):** Connects to a pre-authenticated persistent Chrome dev profile (`--remote-debugging-port=9222`), captures PII-sanitized real DOM HTML fixtures (`extension/src/__fixtures__/*.html`) and source reference screenshots.
3. **Stage 3 — Parallel Build Workers (3 isolated agents):**
   - `backend-worker`: Go schema, migrations (`pocketcontext-core/mirror` guardrails), FTS5 search, MCP tools, `public.go`, `origin_policy.go`, dirty-data + 90 KiB payload + `GOMEMLIMIT` tests.
   - `extension-worker`: Chrome MV3 extension on `@pocketcontext/ext-kit` (`SerializedBatchQueue`, `extractCleanTextWithEmoji`, `shouldSkipUnchangedThread`, `devHotReload`) tested in `happy-dom` against real HTML fixtures.
   - `ui-worker`: Modular React UI (one view per file, <= 400 LoC/file) on `@pocketcontext/ui-kit` (`dataUriToBlobUrl`, `hashRouter`, `chatScroll`, `retryReadFetch`, `helpSystem`).
4. **Stage 4 — Loop 1 Drop-Parity & Mirror Parity Oracle:** Starts the compiled binary behind `dropLocalProxy` (enforcing exact Drop CSP `img-src 'self' blob:`), runs `parityOracle` (Playwright CSP/broken-image/console/Back-Forward/scroll checks) + `domInvariantAudit` + side-by-side visual self-critique, fixing every failure automatically until green.
5. **Stage 5 — Single Drop Dev Deploy & Live Smoke:** Optional single upload via `drop-dev-builder` MCP + `drop_read(status)` log/RSS check.
6. **Stage 6 — Release Gate:** Full test/typecheck/identity/name/e2e gate.

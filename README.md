# pocketcontext-mirror-kit

Shared toolkit and zero-human app factory for PocketContext passive-capture mirror applications (`pocketcontext-pulse`, `pocketcontext-wire`, `pocketcontext-echo`, `pocketcontext-mail`, `pocketcontext-tape`, and future mirrors).

## Packages

- `packages/ui-kit` (`@pocketcontext/ui-kit`):
  - `retryFetch.ts`: Cold-resume resilient `retryReadFetch` (5 attempts, exponential backoff + jitter across ~6–8s, `AbortSignal` aware) + `createVisibilityRefreshController` (debounced wake/online refresh for stale-while-revalidate views).
  - `stockTheme.ts` & `stockTokens.css`: Canonical PocketContext Stock Apps forest-green light/dark palette (`#275d45` / `#4c9a76`), Tailwind v4 `.pc-prose` list-marker restoration (`ol`/`ul`), and `.pc-tip-bar` compact single-line tip bar.
  - `mirrorApiContract.ts`: Shared TypeScript contracts (`MirrorTokenCreateResponse`, `MirrorWorkspaceInfo`, `extractCreatedTokenSecret`) preventing UI/backend drift.
  - `promptTemplates.ts`: Pure deterministic `{{placeholder}}` Copy Prompt Studio renderer (`renderPromptTemplate`, `extractPromptPlaceholders`, `estimatePromptTokens`, `buildMcpToolVariables`, `UNTRUSTED_DATA_SECURITY_NOTICE`).
  - `blobCache.ts`, `hashRouter.ts`, `chatScroll.ts`, `helpSystem.ts`, `search.ts`, `extensionSetup.ts`.
- `packages/ext-kit` (`@pocketcontext/ext-kit`):
  - `spaDwellCapture.ts`: Passive SPA route + dwell timer controller (`SpaDwellCaptureController`) with visibility pause and bounded async hydration retries.
  - `tabCaptureState.ts`: Per-tab live capture state store (`TabCaptureStateStore`) and Stock Apps green `✓` Chrome action badge helper (`updateTabCaptureBadge`).
  - `pageBridge.ts`: Safe namespaced `MAIN`-world ↔ `ISOLATED` content-script `window.postMessage` client (`createPageBridgeClient`).
  - `queueManager.ts`, `runtimeMessaging.ts`, `autopilotSkip.ts`, `domSanitize.ts`, `devHotReload.ts`, `popupContract.ts`, `extensionMeta.ts`.
- `packages/parity-oracle` (`@pocketcontext/parity-oracle`):
  - `recon.mjs`: Live Chrome CDP / Playwright DOM & SPA global JSON recon (`--globals`) with automatic native raw WebSocket CDP fallback for Chrome 159+ and HTML/JSON PII sanitizers.
  - `dropLocalProxy.mjs`: Loop 1 Drop-Parity proxy enforcing exact Drop CSP (`img-src 'self' blob:`), `chrome-extension://` origin policy, and cold-resume fault injection (`--simulate-cold-resume` / `/dev/trigger-cold-resume`).
  - `parityOracle.mjs` & `validateLiveApp.mjs`: Playwright browser verifier checking CSP violations, broken `<img>`, console/page errors, horizontal overflow, Tailwind v4 prose list markers, interactive `#/connect` token creation, Back/Forward history, and screenshots.
  - `domInvariantAudit.mjs`: Static contract auditor checking migrations `TextField.Max`, `CloseIdleConnections`, `public.go`/`origin_policy.go` parity, read-only `/api/ingest/ping`, MCP `StripBinaryMedia` + parity tests + stdio `mcp`, Stock Apps `#275d45` palette, view modularity, embedded `extension.zip`, and `sync-kit` parity.
  - `scaffold.mjs` & `catalogSnippet.mjs`: Deterministic `product.spec.yaml` repo scaffolder (`scaffold`) and GitHub Release → Drop Catalog listing/prompt generator (`catalog-snippet`).
  - `syncKit.mjs`: Auto-discovers mirror repos and syncs `ui/src/kit/` (`*.ts` + `*.css`) and `extension/src/kit/` (`*.ts`).
- `packages/app-factory`: Declarative `product.spec.yaml` specs (`pocketcontext-mail`, `pocketcontext-tape`) and autonomous `build_mirror_app.py` pipeline.

## Validation Commands

```sh
pnpm install
pnpm typecheck
pnpm test
node packages/parity-oracle/src/cli.mjs audit-all --root ..
```

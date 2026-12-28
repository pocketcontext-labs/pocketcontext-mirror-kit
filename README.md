# pocketcontext-mirror-kit

Shared toolkit and zero-human app factory for PocketContext passive-capture mirror applications (`pocketcontext-pulse`, `pocketcontext-wire`, `pocketcontext-echo`, `pocketcontext-mail`, and future mirrors).

## Packages

- `packages/ui-kit` (`@pocketcontext/ui-kit`): CSP-safe `dataUriToBlobUrl` cache, full URL hash router with Back/Forward history, bottom-anchored chat scroll controller (`ResizeObserver` + eager image settle), cold-resume read retry fetch, and Stock Apps Help `?` primitives.
- `packages/ext-kit` (`@pocketcontext/ext-kit`): MV3 serialized queue & `Sync now` drain-to-zero manager, `lastError`-safe runtime messaging, midnight-safe `Skip unchanged` Autopilot watermark engine, DOM sanitizer (strips `<svg><title>`/`wds-ic-*`/`tail-out` leaks, extracts `<img class="emoji" alt>`, locale-safe MDY/DMY date parser with future-date guard), dev-only `DEV_HOT_RELOAD` bridge, and standardized popup contract.
- `packages/parity-oracle` (`@pocketcontext/parity-oracle`):
  - `recon.mjs`: Live Chrome CDP / Playwright DOM & network recon saving PII-sanitized HTML fixtures.
  - `dropLocalProxy.mjs`: Loop 1 local Drop-Parity proxy enforcing exact Drop CSP (`img-src 'self' blob:`) and `chrome-extension://` origin policy.
  - `parityOracle.mjs`: Playwright browser & mirror-vs-source parity verifier (CSP violations, broken `<img>` `naturalWidth === 0`, console errors, scroll-bottom, Back/Forward, side-by-side screenshots).
  - `domInvariantAudit.mjs`: Static & live contract auditor checking repo hygiene (`App.tsx` modularity, `FakeEl` detection, `TextField.Max` limits, `CloseIdleConnections` on suspend/resume, CSP-safe `blob:` usage, `source: "extension"`, `public.go`/`origin_policy.go` parity).
- `packages/app-factory`: Declarative `product.spec.yaml` schema, `pocketcontext-mail` spec, and 6-stage `run_workflow` autonomous builder pipeline.

## Validation Commands

```sh
pnpm install
pnpm test
pnpm typecheck
```

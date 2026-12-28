# PocketContext Mirror Kit — Agent Instructions

- Keep all packages product-agnostic and covered by automated tests (`pnpm test`, `pnpm typecheck`).
- Never store real personal data (LinkedIn/Telegram/WhatsApp/Gmail PII, cookies, tokens, or real message bodies) in fixtures or tests. All captured DOM fixtures must pass through the PII sanitizer.
- Never bundle `devHotReload` in production extension builds: always gate behind `DEV_HOT_RELOAD=1`.
- Never commit `node_modules/`, `dist/`, `.turbo/`, or local Chromium profiles.

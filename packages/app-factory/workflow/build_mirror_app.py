"""
6-Stage Zero-Human PocketContext Mirror App Factory (`run_workflow` script).

Usage with Antigravity `run_workflow`:
    ScriptPath: .../pocketcontext-mirror-kit/packages/app-factory/workflow/build_mirror_app.py
    Args: {
        "spec_path": ".../specs/pocketcontext-mail.spec.yaml",
        "target_dir": "/Users/alberto/code/pocketcontext-labs/pocketcontext-mail",
        "cdp_url": "http://127.0.0.1:9222"  # optional pre-authenticated Chrome
    }
"""
import json
import os

spec_path = args["spec_path"]
target_dir = args["target_dir"]
cdp_url = args.get("cdp_url", "")
kit_dir = os.path.abspath(os.path.join(os.path.dirname(spec_path), "..", "..", ".."))

with phase("stage-1-spec-and-recon"):
    recon = agent(
        role="DOM Recon & Spec Validator",
        prompt=(
            f"Read the Product Contract at {spec_path} and {kit_dir}/README.md.\n"
            f"1. Validate all invariants (unique port, TextField.Max >= 16384/65536, zero JSVM, source='extension').\n"
            f"2. If cdp_url ({cdp_url!r}) is non-empty, run `node {kit_dir}/packages/parity-oracle/src/cli.mjs recon --cdp {cdp_url}` "
            f"against the canonical views in the spec to save PII-sanitized HTML fixtures in `{target_dir}/extension/src/__fixtures__/`.\n"
            f"3. Return a JSON summary of collections, routes, and captured fixtures."
        ),
    )

with phase("stage-2-parallel-build"):
    backend_task, ext_task, ui_task = parallel(
        lambda: agent(
            role="Go Backend Builder",
            prompt=(
                f"Implement the Go backend in {target_dir} following {spec_path} and pocketcontext-core/mirror.\n"
                "Requirements:\n"
                "- Native Go migrations only (zero JSVM).\n"
                "- Use pocketcontext-core/mirror RecordID, GenerateIngestToken, ExtensionOriginPolicy, CheckTextFieldLimits, NewLoopbackProxyTransport, CheckMemoryBudget.\n"
                "- Embed built extension ZIP under extension/bundle/extension.zip, expose GET /api/<app>/extension.zip (require owner auth + public.go allowlist), record X-Extension-Version on /api/ingest/* (throttled in <app>_settings), and return workspace.info.extension metadata.\n"
                "- Add dirty-data DB tests (orphaned rows, mixed-case natural_key, 90 KiB base64 payload, GOMEMLIMIT=140MiB).\n"
                "- Run `go test -tags \"$(cat build-tags.txt)\" ./...` until 100% green."
            ),
        ),
        lambda: agent(
            role="Chrome Extension Builder",
            prompt=(
                f"Implement the Chrome MV3 extension in {target_dir}/extension following {spec_path} and {kit_dir}/packages/ext-kit.\n"
                "Requirements:\n"
                "- Use SerializedBatchQueue (Sync now drains to 0), safeRuntimeMessage, shouldSkipUnchangedThread, extractCleanTextWithEmoji, parseLocaleNumericDate, buildIngestHeaders (sends X-Extension-Version), devHotReload (gated by DEV_HOT_RELOAD=1).\n"
                "- Build both extension/dist and deterministic extension/bundle/extension.zip in extension/build.mjs (honoring EXTENSION_VERSION env).\n"
                "- Test DOM extractors in Vitest with `happy-dom` against real/sanitized HTML fixtures (NEVER write FakeEl mocks).\n"
                "- Run `pnpm typecheck && pnpm test && pnpm build` until 100% green."
            ),
        ),
        lambda: agent(
            role="Modular React UI Builder",
            prompt=(
                f"Implement the modular React UI in {target_dir}/ui following {spec_path} and {kit_dir}/packages/ui-kit.\n"
                "Requirements:\n"
                "- Split views into separate files (App.tsx <= 600 lines).\n"
                "- Use BlobUrlCache (zero raw data: URI in <img>), HashRouter (Back/Forward + deep links), attachBottomAnchor, retryReadFetch, Stock Apps Help (?), and buildExtensionSetupPlan (Copy Agent Prompt + Download .zip + terminal one-liner + update banner).\n"
                "- Run `pnpm typecheck && pnpm test && pnpm build` until 100% green."
            ),
        ),
    )

with phase("stage-3-local-parity-oracle"):
    oracle = agent(
        role="Drop-Parity & Visual Critic",
        prompt=(
            f"Verify {target_dir} end-to-end in Loop 1:\n"
            f"1. Run `node {kit_dir}/packages/parity-oracle/src/cli.mjs audit-repo --dir {target_dir}` (must have 0 FAIL).\n"
            f"2. Build the binary, start it on loopback behind `dropLocalProxy` (enforcing exact Drop CSP `img-src 'self' blob:`), seed realistic synthetic data (including 50 KiB base64 avatars + emojis + quoted replies).\n"
            f"3. Run `node {kit_dir}/packages/parity-oracle/src/cli.mjs oracle` across all routes in {spec_path} capturing screenshots.\n"
            f"4. Inspect the screenshots with `read_file` and fix any visual, CSP, broken-image, console, scroll, or Back/Forward defect until 0 failures remain."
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

import { describe, expect, it } from "vitest";
import {
  buildExtensionSetupPlan,
  compareSemver,
  isTaggedReleaseVersion,
} from "../src/index";

describe("@pocketcontext/ui-kit extensionSetup", () => {
  it("validates and compares strict semver releases", () => {
    expect(isTaggedReleaseVersion("0.8.0")).toBe(true);
    expect(isTaggedReleaseVersion("v0.8.0")).toBe(true);
    expect(isTaggedReleaseVersion("dev")).toBe(false);
    expect(isTaggedReleaseVersion("0.8.0-3-g1234567")).toBe(false);
    expect(isTaggedReleaseVersion("0.8.0-dirty")).toBe(false);

    expect(compareSemver("0.7.0", "0.8.0")).toBe(-1);
    expect(compareSemver("v0.8.0", "0.8.0")).toBe(0);
    expect(compareSemver("0.8.1", "0.8.0")).toBe(1);
    expect(compareSemver("dev", "0.8.0")).toBeNull();
  });

  it("builds a pinned GitHub Release agent prompt with SHA-256 and fixed install path", () => {
    const plan = buildExtensionSetupPlan(
      {
        app_version: "0.8.0",
        download_path: "/api/pulse/extension.zip",
        embedded_available: true,
        embedded_sha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        embedded_size_bytes: 88123,
        github_repo: "pocketcontext-labs/pocketcontext-pulse",
        github_release_tag: "v0.8.0",
        github_zip_url:
          "https://github.com/pocketcontext-labs/pocketcontext-pulse/releases/download/v0.8.0/pocketcontext-pulse-extension-v0.8.0.zip",
        github_sha256_url:
          "https://github.com/pocketcontext-labs/pocketcontext-pulse/releases/download/v0.8.0/pocketcontext-pulse-extension-v0.8.0.zip.sha256",
        install_dir: "~/.pocketcontext/extensions/pocketcontext-pulse",
      },
      {
        appId: "pocketcontext-pulse",
        displayName: "PocketContext Pulse",
        sourceName: "LinkedIn Web",
        tokenPrefix: "pulse_ing_",
        serverOrigin: "https://my-pulse.pocketcontext.store",
      },
    );

    expect(plan.versionLabel).toBe("v0.8.0");
    expect(plan.isReleaseVersion).toBe(true);
    expect(plan.usesEmbeddedFallback).toBe(false);
    expect(plan.hasUpdate).toBe(false);
    expect(plan.directDownloadUrl).toContain("/releases/download/v0.8.0/");
    expect(plan.agentPrompt).toContain("v0.8.0");
    expect(plan.agentPrompt).toContain("do NOT download `latest`");
    expect(plan.agentPrompt).toContain("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(plan.agentPrompt).toContain("~/.pocketcontext/extensions/pocketcontext-pulse");
    expect(plan.agentPrompt).toContain("Do NOT ask for, read, or store my `pulse_ing_*` Ingest Token");
    expect(plan.terminalCommand).toContain("curl -fsSL");
    expect(plan.terminalCommand).toContain("sha256sum -c -");
    expect(plan.terminalCommand).toContain("unzip -oq");
  });

  it("detects update_available and tailors prompt for in-place Reload", () => {
    const plan = buildExtensionSetupPlan(
      {
        app_version: "0.8.0",
        download_path: "/api/pulse/extension.zip",
        embedded_available: true,
        github_zip_url:
          "https://github.com/pocketcontext-labs/pocketcontext-pulse/releases/download/v0.8.0/pocketcontext-pulse-extension-v0.8.0.zip",
        last_seen_version: "0.7.0",
        last_seen_at: "2026-12-28T18:00:00Z",
      },
      {
        appId: "pocketcontext-pulse",
        displayName: "PocketContext Pulse",
        sourceName: "LinkedIn Web",
        tokenPrefix: "pulse_ing_",
        serverOrigin: "https://my-pulse.pocketcontext.store",
      },
    );

    expect(plan.hasUpdate).toBe(true);
    expect(plan.agentPrompt).toContain("Update the PocketContext Pulse Chrome extension from v0.7.0 to v0.8.0");
    expect(plan.agentPrompt).toContain("Reload (↻)");
  });

  it("falls back cleanly to embedded /api/<app>/extension.zip for private or dev builds", () => {
    const plan = buildExtensionSetupPlan(
      {
        app_version: "dev",
        download_path: "/api/mail/extension.zip",
        embedded_available: true,
        embedded_sha256: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      },
      {
        appId: "pocketcontext-mail",
        displayName: "PocketContext Mail",
        sourceName: "Gmail Web",
        tokenPrefix: "mail_ing_",
        serverOrigin: "https://acme-mail.internal",
      },
    );

    expect(plan.usesEmbeddedFallback).toBe(true);
    expect(plan.directDownloadUrl).toBe("/api/mail/extension.zip");
    expect(plan.agentPrompt).toContain("Download .zip");
    expect(plan.agentPrompt).toContain("~/Downloads");
    expect(plan.agentPrompt).toContain("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    expect(plan.terminalCommand).toContain("Downloads/pocketcontext-mail-extension-");
  });
});

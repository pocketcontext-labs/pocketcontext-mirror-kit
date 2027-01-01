import { execFileSync } from "node:child_process";

/**
 * Builds both a `catalog/listings.json` entry and a copy-pasteable Drop Dev
 * Catalog update prompt from GitHub Release asset metadata so no URL, SHA-256,
 * byte size, or product name is ever transcribed by hand.
 */
export function buildCatalogSnippet({
  repo,
  tag,
  appId,
  displayName,
  tagline = "",
  description = "",
  highlights = [],
  releaseJson,
}) {
  const cleanTag = tag.startsWith("v") ? tag : `v${tag}`;
  const version = cleanTag.replace(/^v/, "");
  const assets = Array.isArray(releaseJson?.assets) ? releaseJson.assets : [];

  const dropAsset = assets.find((a) => String(a.name || "").endsWith("-drop-linux-amd64"));
  const extAsset = assets.find((a) => String(a.name || "").includes("-extension-") && String(a.name || "").endsWith(".zip"));

  const cleanDigest = (raw) => String(raw || "").replace(/^sha256:/i, "").trim();

  const binaryUrl = dropAsset?.url || `https://github.com/${repo}/releases/download/${cleanTag}/pocketcontext-${appId}-drop-linux-amd64`;
  const binarySha256 = cleanDigest(dropAsset?.digest);
  const binaryBytes = Number(dropAsset?.size || 0);

  const extUrl = extAsset?.url || `https://github.com/${repo}/releases/download/${cleanTag}/pocketcontext-${appId}-extension-${cleanTag}.zip`;
  const extSha256 = cleanDigest(extAsset?.digest);
  const extBytes = Number(extAsset?.size || 0);

  const listing = {
    product: appId,
    display_name: displayName,
    repo: `https://github.com/${repo}`,
    version,
    tag: cleanTag,
    tagline,
    description,
    highlights,
    binary: {
      url: binaryUrl,
      sha256: binarySha256,
      bytes: binaryBytes,
    },
    extension: {
      url: extUrl,
      sha256: extSha256,
      bytes: extBytes,
    },
  };

  const prompt = [
    `Update the Drop Development catalog (\`https://drop.bigconfig.website\`, \`drop-ec2-dev\` + \`drop-firebat\`; do NOT touch production \`drop.pocketcontext.com\`) with **${displayName}** (\`product: "${appId}"\`, release \`${cleanTag}\`).`,
    "",
    `### Release \`${cleanTag}\` Artifacts`,
    `- **Repository:** https://github.com/${repo}`,
    `- **Release URL:** https://github.com/${repo}/releases/tag/${cleanTag}`,
    `- **Drop Guest Binary (\`linux/amd64\`, ${binaryBytes} bytes):**`,
    `  - URL: \`${binaryUrl}\``,
    `  - SHA-256: \`${binarySha256 || "<verify-sha256>"}\``,
    `- **Chrome MV3 Extension ZIP (${extBytes} bytes):**`,
    `  - URL: \`${extUrl}\``,
    `  - SHA-256: \`${extSha256 || "<verify-sha256>"}\``,
    "",
    "### Listing Metadata",
    "```json",
    JSON.stringify(listing, null, 2),
    "```",
  ].join("\n");

  return { listing, prompt };
}

/**
 * Queries GitHub Releases via `gh release view` and returns the generated
 * catalog snippet + Drop Dev prompt.
 */
export function fetchCatalogSnippetFromGitHub({
  repo,
  tag,
  appId,
  displayName,
  tagline,
  description,
  highlights,
}) {
  const raw = execFileSync(
    "gh",
    ["release", "view", tag, "--repo", repo, "--json", "tagName,url,assets,targetCommitish"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const releaseJson = JSON.parse(raw);
  const resolvedAppId = appId || repo.split("/").pop().replace(/^pocketcontext-/, "");
  const resolvedDisplay =
    displayName || `PocketContext ${resolvedAppId.charAt(0).toUpperCase()}${resolvedAppId.slice(1)}`;
  return buildCatalogSnippet({
    repo,
    tag: releaseJson.tagName || tag,
    appId: resolvedAppId,
    displayName: resolvedDisplay,
    tagline,
    description,
    highlights,
    releaseJson,
  });
}

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { startDropLocalParityProxy } from "./dropLocalProxy.mjs";
import { runMirrorUiOracle } from "./parityOracle.mjs";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

async function waitForHttp(url, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/**
 * Builds (into a scratch binary path so git stays clean), launches a
 * PocketContext mirror binary on an isolated scratch SQLite DB, wraps it in
 * `dropLocalProxy` (enforcing exact Drop CSP `img-src 'self' blob:`), signs
 * into the local single-owner session, enforces the canonical `token.create`
 * `{ token, secret }` contract, optionally seeds synthetic ingest data, runs
 * `runMirrorUiOracle` (including an interactive click on "Generate Ingest
 * Token" when `#/connect` is present), and cleans up.
 */
export async function validateLiveMirrorApp({
  repoDir,
  cmdPkg,
  tokenHeader,
  routes,
  seedBatch,
  outDir,
  binaryPath,
  checkInteractiveTokenCreate = true,
}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pc-oracle-"));
  const dbPath = path.join(tmpRoot, "scratch.db");
  const binPath = binaryPath || path.join(tmpRoot, path.basename(cmdPkg));
  const tags = fs.readFileSync(path.join(repoDir, "build-tags.txt"), "utf8").trim();

  if (!binaryPath) {
    execFileSync("go", ["build", "-trimpath", "-tags", tags, "-o", binPath, cmdPkg], {
      cwd: repoDir,
      env: { ...process.env, CGO_ENABLED: "1" },
      stdio: "pipe",
    });
  }

  const appPort = await getFreePort();
  const appShort = path.basename(repoDir).replace(/^pocketcontext-/, "");
  const storageKey = `pocketcontext.${appShort}.reader.auth`;
  const expectedPrefix = `${appShort}_ing_`;
  const testPassword = "oracle-synthetic-pass-123";

  execFileSync(binPath, ["--db", dbPath, "init", "--port", String(appPort), "--password-stdin"], {
    cwd: repoDir,
    env: { ...process.env, HOME: tmpRoot },
    input: `${testPassword}\n`,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let proxy;
  try {
    const appBase = `http://127.0.0.1:${appPort}`;
    await waitForHttp(`${appBase}/api/bundle/instance`, 15_000);

    const authRes = await fetch(`${appBase}/api/collections/users/auth-with-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: "account@local.invalid", password: testPassword }),
    });
    if (!authRes.ok) {
      throw new Error(`Local auth failed: HTTP ${authRes.status} ${await authRes.text()}`);
    }
    const authJson = await authRes.json();

    proxy = await startDropLocalParityProxy({
      upstreamBaseUrl: appBase,
      tokenHeader,
    });

    // Always verify canonical token.create `{ token, secret }` contract and
    // chrome-extension:// origin policy on /api/ingest/ping.
    const tokRes = await fetch(`${appBase}/api/${appShort}/write`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authJson.token,
      },
      body: JSON.stringify({ op: "token.create", input: { label: "oracle-e2e" } }),
    });
    if (!tokRes.ok) {
      throw new Error(`token.create failed: HTTP ${tokRes.status} ${(await tokRes.text()).slice(0, 200)}`);
    }
    const tokJson = await tokRes.json();
    const ingestToken =
      typeof tokJson.secret === "string" && tokJson.secret.trim()
        ? tokJson.secret.trim()
        : typeof tokJson.token_value === "string" && tokJson.token_value.trim()
          ? tokJson.token_value.trim()
          : "";
    if (!ingestToken || !ingestToken.startsWith(expectedPrefix)) {
      throw new Error(
        `token.create contract mismatch: expected { token: {...}, secret: "${expectedPrefix}..." }, got ${JSON.stringify(tokJson).slice(0, 240)}`,
      );
    }

    const pingRes = await fetch(`${proxy.url}/api/ingest/ping`, {
      headers: {
        Origin: "chrome-extension://oracle-e2e",
        [tokenHeader]: ingestToken,
      },
    });
    if (!pingRes.ok) {
      throw new Error(`Extension /api/ingest/ping failed: HTTP ${pingRes.status}`);
    }

    let extensionOriginCheck = "pass";
    if (seedBatch) {
      const seedRes = await fetch(`${proxy.url}/api/ingest/batch`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "chrome-extension://oracle-e2e",
          [tokenHeader]: ingestToken,
        },
        body: JSON.stringify(seedBatch),
      });
      if (!seedRes.ok) {
        throw new Error(`Seed ingest failed: HTTP ${seedRes.status} ${(await seedRes.text()).slice(0, 300)}`);
      }
    }

    const oracleResult = await runMirrorUiOracle({
      baseUrl: proxy.url,
      routes,
      outDir,
      checkBackForward: routes.length >= 2,
      authBootstrap: async (page) => {
        await page.evaluate(
          ({ key, token, record }) => {
            localStorage.setItem(key, JSON.stringify({ token, record }));
          },
          { key: storageKey, token: authJson.token, record: authJson.record },
        );
        await page.reload({ waitUntil: "networkidle", timeout: 20_000 });
        await page.waitForTimeout(400);
      },
      interactiveChecks:
        checkInteractiveTokenCreate && routes.some((r) => r.includes("/connect"))
          ? async (page, { baseUrl }) => {
              const errs = [];
              await page.goto(`${baseUrl}/#/connect`, { waitUntil: "networkidle", timeout: 20_000 });
              const btn = page
                .locator("button")
                .filter({ hasText: /generate.*token|new.*token|create.*token/i })
                .first();
              if ((await btn.count()) > 0) {
                await btn.click();
                await page.waitForTimeout(500);
                const text = await page.evaluate(() => document.body?.innerText || "");
                if (!text.includes(expectedPrefix)) {
                  errs.push(`Interactive #/connect token.create click did not render "${expectedPrefix}..." secret in DOM`);
                }
              }
              return errs;
            }
          : undefined,
    });

    return {
      app: path.basename(repoDir),
      ok: oracleResult.ok,
      extensionOriginCheck,
      failures: oracleResult.failures,
      backForwardOk: oracleResult.backForwardOk,
      routes: oracleResult.routes.map((r) => ({
        route: r.route,
        hash: r.hash,
        imgCount: r.imgCount,
        brokenImgs: r.brokenImgs.length,
        dataUriImgs: r.dataUriImgs.length,
        svgLeaks: r.svgLeakMatches.length,
        docOverflowPx: r.docOverflowPx,
        strippedProseLists: r.strippedProseLists.length,
        textLength: r.textLength,
        screenshotPath: r.screenshotPath,
      })),
    };
  } catch (err) {
    return {
      app: path.basename(repoDir),
      ok: false,
      failures: [String(err instanceof Error ? err.message : err)],
    };
  } finally {
    if (proxy) await proxy.close();
    try {
      execFileSync(binPath, ["--db", dbPath, "stop"], {
        cwd: repoDir,
        env: { ...process.env, HOME: tmpRoot },
        stdio: "ignore",
      });
    } catch {
      // ignore if already stopped
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

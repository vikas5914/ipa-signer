import { describe, expect, test } from "bun:test";
import { createSignedIpaPath, createSignedManifestPath } from "../worker/src/auth.ts";
import type { WorkerEnv } from "../worker/src/env.ts";
import { createWorkerHandler } from "../worker/src/index.ts";
import { buildManifestPlist } from "../worker/src/plist.ts";

function makeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    GITHUB_OWNER: "vikas5914",
    GITHUB_REPO: "ipa-signer",
    GITHUB_TOKEN: "ghp_test_secret_token",
    ACCESS_KEY: "super-secret-pin",
    OTA_TTL_SECONDS: "900",
    INCLUDE_DRAFTS: "true",
    SITE_TITLE: "Test IPA Installer",
    ...overrides,
  };
}

function createMockGitHubFetch() {
  const calls: Array<{ url: string; auth: string | null; method: string }> = [];

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const method = init?.method ?? "GET";
    calls.push({ url, auth: headers.get("authorization"), method });

    if (url.endsWith("/repos/vikas5914/ipa-signer/releases?per_page=30")) {
      return Response.json([
        {
          id: 42,
          tag_name: "demo-v2.1.0",
          name: "Demo App 2.1.0",
          draft: true,
          created_at: "2026-12-15T10:00:00Z",
          published_at: null,
          assets: [
            {
              id: 1001,
              name: "demo-2.1.0-signed.ipa",
              size: 15_728_640,
              browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v2.1.0/demo-2.1.0-signed.ipa",
            },
            {
              id: 1002,
              name: "metadata.json",
              size: 256,
              browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v2.1.0/metadata.json",
            },
          ],
        },
      ]);
    }

    if (url.endsWith("/repos/vikas5914/ipa-signer/releases/42")) {
      return Response.json({
        id: 42,
        tag_name: "demo-v2.1.0",
        name: "Demo App 2.1.0",
        draft: true,
        created_at: "2026-12-15T10:00:00Z",
        published_at: null,
        assets: [
          {
            id: 1001,
            name: "demo-2.1.0-signed.ipa",
            size: 15_728_640,
            browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v2.1.0/demo-2.1.0-signed.ipa",
          },
          {
            id: 1002,
            name: "metadata.json",
            size: 256,
            browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v2.1.0/metadata.json",
          },
        ],
      });
    }

    if (url === "https://github.com/vikas5914/ipa-signer/releases/download/demo-v2.1.0/metadata.json") {
      return Response.json({
        id: "demo",
        name: "Demo & Friends",
        version: "2.1.0",
        bundleId: "com.example.demo",
        bundleVersion: "210",
        ipaFileName: "demo-2.1.0-signed.ipa",
        ipaSizeBytes: 15_728_640,
        signedAt: "2026-12-15T10:05:00Z",
        upstreamUrl: "https://github.com/upstream/demo/releases/tag/v2.1.0",
      });
    }

    if (url.endsWith("/repos/vikas5914/ipa-signer/releases/assets/1002")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://objects.githubusercontent.com/signed-meta-1002" },
      });
    }

    if (url === "https://objects.githubusercontent.com/signed-meta-1002") {
      // Azure/GitHub signed storage rejects requests that leak an Authorization header.
      if (headers.has("authorization")) {
        return new Response("InvalidAuthenticationInfo", { status: 400 });
      }
      return Response.json({
        id: "demo",
        name: "Demo & Friends",
        version: "2.1.0",
        bundleId: "com.example.demo",
        bundleVersion: "210",
        ipaFileName: "demo-2.1.0-signed.ipa",
        ipaSizeBytes: 15_728_640,
        signedAt: "2026-12-15T10:05:00Z",
        upstreamUrl: "https://github.com/upstream/demo/releases/tag/v2.1.0",
      });
    }

    if (url.endsWith("/repos/vikas5914/ipa-signer/releases/assets/1001")) {
      return new Response(null, {
        status: 302,
        headers: { Location: "https://objects.githubusercontent.com/signed-ipa-1001?sig=abc" },
      });
    }

    if (url === "https://objects.githubusercontent.com/signed-ipa-1001?sig=abc") {
      return new Response("FAKE_IPA_BYTES", {
        status: 200,
        headers: { "Content-Length": "14" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;

  return { mockFetch, calls };
}

describe("manifest plist builder", () => {
  test("escapes XML special characters in URLs and metadata", () => {
    const xml = buildManifestPlist({
      ipaUrl: "https://example.workers.dev/ota/1/abc/42/1001/app.ipa?a=1&b=2",
      bundleId: "com.example.app",
      bundleVersion: "1.0.0",
      title: "Demo & <Test>",
    });
    expect(xml).toContain("app.ipa?a=1&amp;b=2");
    expect(xml).toContain("<string>Demo &amp; &lt;Test&gt;</string>");
    expect(xml).toContain("<string>software-package</string>");
  });
});

describe("Cloudflare Worker OTA flow", () => {
  test("serves public releases directly with zero Worker secrets when INCLUDE_DRAFTS is false", async () => {
    const publicFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith("/releases?per_page=30")) {
        return Response.json([
          {
            id: 77,
            tag_name: "demo-v3.0.0",
            name: "Demo App 3.0.0",
            draft: false,
            created_at: "2026-12-15T12:00:00Z",
            published_at: "2026-12-15T12:00:00Z",
            assets: [
              {
                id: 2001,
                name: "demo-3.0.0-signed.ipa",
                size: 12_000_000,
                browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/demo-3.0.0-signed.ipa",
              },
              {
                id: 2002,
                name: "metadata.json",
                size: 200,
                browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/metadata.json",
              },
            ],
          },
        ]);
      }
      if (url.endsWith("/releases/77")) {
        return Response.json({
          id: 77,
          tag_name: "demo-v3.0.0",
          name: "Demo App 3.0.0",
          draft: false,
          created_at: "2026-12-15T12:00:00Z",
          published_at: "2026-12-15T12:00:00Z",
          assets: [
            {
              id: 2001,
              name: "demo-3.0.0-signed.ipa",
              size: 12_000_000,
              browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/demo-3.0.0-signed.ipa",
            },
            {
              id: 2002,
              name: "metadata.json",
              size: 200,
              browser_download_url: "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/metadata.json",
            },
          ],
        });
      }
      if (url.endsWith("/metadata.json")) {
        return Response.json({
          id: "demo",
          name: "Demo App",
          version: "3.0.0",
          bundleId: "com.example.demo",
          bundleVersion: "300",
          ipaFileName: "demo-3.0.0-signed.ipa",
          ipaSizeBytes: 12_000_000,
          signedAt: "2026-12-15T12:00:00Z",
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const handle = createWorkerHandler(publicFetch);
    const openEnv: WorkerEnv = {
      GITHUB_OWNER: "vikas5914",
      GITHUB_REPO: "ipa-signer",
      INCLUDE_DRAFTS: "false",
    };

    const home = await handle(new Request("https://ipa.example.workers.dev/"), openEnv);
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain("Demo App");
    expect(html).toContain(
      encodeURIComponent("https://ipa.example.workers.dev/ota/77/manifest.plist"),
    );

    const manifest = await handle(
      new Request("https://ipa.example.workers.dev/ota/77/manifest.plist"),
      openEnv,
    );
    expect(manifest.status).toBe(200);
    const xml = await manifest.text();
    expect(xml).toContain(
      "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/demo-3.0.0-signed.ipa",
    );

    const feed = await handle(new Request("https://ipa.example.workers.dev/repo.json"), openEnv);
    expect(feed.status).toBe(200);
    const parsedFeed = (await feed.json()) as { apps: Array<{ downloadURL: string }> };
    expect(parsedFeed.apps[0]!.downloadURL).toBe(
      "https://github.com/vikas5914/ipa-signer/releases/download/demo-v3.0.0/demo-3.0.0-signed.ipa",
    );
  });

  test("fails closed with 503 when INCLUDE_DRAFTS is true without ACCESS_KEY or SIGNING_SECRET", async () => {
    const { mockFetch } = createMockGitHubFetch();
    const handle = createWorkerHandler(mockFetch);
    const res = await handle(
      new Request("https://ipa.example.workers.dev/"),
      makeEnv({ ACCESS_KEY: undefined, SIGNING_SECRET: undefined }),
    );
    expect(res.status).toBe(503);
  });

  test("authenticates via POST /login, renders install page, and serves cookie-less OTA manifest + IPA", async () => {
    const { mockFetch, calls } = createMockGitHubFetch();
    const handle = createWorkerHandler(mockFetch);
    const env = makeEnv();

    // Unauthenticated GET / shows login form
    const loginView = await handle(new Request("https://ipa.example.workers.dev/"), env);
    expect(loginView.status).toBe(200);
    expect(await loginView.text()).toContain("Enter your access key");

    // Wrong password returns 401
    const badForm = new FormData();
    badForm.set("key", "wrong-key");
    const badLogin = await handle(
      new Request("https://ipa.example.workers.dev/login", { method: "POST", body: badForm }),
      env,
    );
    expect(badLogin.status).toBe(401);

    // Correct password sets session cookie and redirects to /
    const goodForm = new FormData();
    goodForm.set("key", "super-secret-pin");
    const goodLogin = await handle(
      new Request("https://ipa.example.workers.dev/login", { method: "POST", body: goodForm }),
      env,
    );
    expect(goodLogin.status).toBe(302);
    const setCookie = goodLogin.headers.get("set-cookie");
    expect(setCookie).toContain("ipa_session=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");

    const cookiePair = setCookie!.split(";")[0]!;

    // Authenticated GET / renders signed app card with itms-services link
    const home = await handle(
      new Request("https://ipa.example.workers.dev/", {
        headers: { Cookie: cookiePair },
      }),
      env,
    );
    expect(home.status).toBe(200);
    const html = await home.text();
    expect(html).toContain("Demo &amp; Friends");
    expect(html).toContain("v2.1.0");

    const itmsMatch = html.match(/itms-services:\/\/\?action=download-manifest&amp;url=([^"]+)/);
    expect(itmsMatch).not.toBeNull();
    const manifestUrl = decodeURIComponent(itmsMatch![1]!);
    expect(manifestUrl).toMatch(/^https:\/\/ipa\.example\.workers\.dev\/ota\/\d+\/[0-9a-f]+\/42\/manifest\.plist$/);

    // iOS itunesstored fetches manifest.plist WITHOUT cookies
    const manifestRes = await handle(new Request(manifestUrl), env);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get("content-type")).toContain("application/xml");
    const plistXml = await manifestRes.text();
    expect(plistXml).toContain("<string>com.example.demo</string>");
    expect(plistXml).toContain("<string>Demo &amp; Friends</string>");

    const ipaUrlMatch = plistXml.match(/<string>(https:\/\/ipa\.example\.workers\.dev\/ota\/[^<]+\/app\.ipa)<\/string>/);
    expect(ipaUrlMatch).not.toBeNull();
    const ipaUrl = ipaUrlMatch![1]!;

    // iOS itunesstored sends HEAD and GET to app.ipa WITHOUT cookies
    const headRes = await handle(new Request(ipaUrl, { method: "HEAD" }), env);
    expect(headRes.status).toBe(302);
    expect(headRes.headers.get("location")).toBe(
      "https://objects.githubusercontent.com/signed-ipa-1001?sig=abc",
    );

    const getRes = await handle(new Request(ipaUrl, { method: "GET" }), env);
    expect(getRes.status).toBe(302);
    expect(getRes.headers.get("location")).toBe(
      "https://objects.githubusercontent.com/signed-ipa-1001?sig=abc",
    );

    // Verify metadata redirect never leaked GitHub Authorization header to objects.githubusercontent.com
    const objectCalls = calls.filter((c) => c.url.startsWith("https://objects.githubusercontent.com"));
    expect(objectCalls.length).toBeGreaterThan(0);
    for (const call of objectCalls) {
      expect(call.auth).toBeNull();
    }
  });

  test("rejects expired, tampered, and mismatched asset OTA URLs", async () => {
    const { mockFetch } = createMockGitHubFetch();
    const handle = createWorkerHandler(mockFetch);
    const env = makeEnv();

    // Expired manifest token
    const expiredPath = await createSignedManifestPath("super-secret-pin", 42, 60, 1_000_000);
    const expiredRes = await handle(new Request(`https://ipa.example.workers.dev${expiredPath}`), env);
    expect(expiredRes.status).toBe(403);

    // Tampered release ID on valid signature
    const validPath = await createSignedManifestPath("super-secret-pin", 42, 900);
    const tamperedPath = validPath.replace("/42/manifest.plist", "/99/manifest.plist");
    const tamperedRes = await handle(new Request(`https://ipa.example.workers.dev${tamperedPath}`), env);
    expect(tamperedRes.status).toBe(403);

    // Valid signature for an assetId that does not belong to release 42 -> 404
    const wrongAssetPath = await createSignedIpaPath("super-secret-pin", 42, 9999, 900);
    const wrongAssetRes = await handle(new Request(`https://ipa.example.workers.dev${wrongAssetPath}`), env);
    expect(wrongAssetRes.status).toBe(404);
  });

  test("supports PROXY_IPA streaming mode and authenticated /repo.json feed", async () => {
    const { mockFetch } = createMockGitHubFetch();
    const handle = createWorkerHandler(mockFetch);
    const env = makeEnv({ PROXY_IPA: "true" });

    // Unauthenticated /repo.json returns 401
    const unauthFeed = await handle(new Request("https://ipa.example.workers.dev/repo.json"), env);
    expect(unauthFeed.status).toBe(401);

    // Authenticated /repo.json returns AltStore/Feather JSON with signed downloadURL
    const authFeed = await handle(
      new Request("https://ipa.example.workers.dev/repo.json?key=super-secret-pin"),
      env,
    );
    expect(authFeed.status).toBe(200);
    const feed = (await authFeed.json()) as {
      apps: Array<{ bundleIdentifier: string; downloadURL: string }>;
    };
    expect(feed.apps).toHaveLength(1);
    expect(feed.apps[0]!.bundleIdentifier).toBe("com.example.demo");

    // Downloading proxied IPA returns streamed bytes directly
    const ipaRes = await handle(new Request(feed.apps[0]!.downloadURL), env);
    expect(ipaRes.status).toBe(200);
    expect(await ipaRes.text()).toBe("FAKE_IPA_BYTES");
  });
});

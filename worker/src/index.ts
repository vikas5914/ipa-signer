import {
  clearSessionCookie,
  constantTimeEqual,
  createSessionCookie,
  createSignedIpaPath,
  createSignedManifestPath,
  hasValidSessionCookie,
  verifyIpaToken,
  verifyManifestToken,
} from "./auth.ts";
import { getOtaTtlSeconds, getSigningSecret, shouldIncludeDrafts, type WorkerEnv } from "./env.ts";
import {
  getSignedReleaseById,
  listSignedReleases,
  resolveAssetDownloadUrl,
  type SignedReleaseInfo,
} from "./github.ts";
import { renderAppsPage, renderLoginPage, type AppDisplayItem } from "./html.ts";
import { buildManifestPlist } from "./plist.ts";

const PUBLIC_MANIFEST_ROUTE = /^\/ota\/(\d+)\/manifest\.plist$/i;
const SIGNED_MANIFEST_ROUTE = /^\/ota\/(\d+)\/([0-9a-f]+)\/(\d+)\/manifest\.plist$/i;
const SIGNED_IPA_ROUTE = /^\/ota\/(\d+)\/([0-9a-f]+)\/(\d+)\/(\d+)\/app\.ipa$/i;

function securityHeaders(contentType: string): Headers {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  return headers;
}

async function isAuthorizedRequest(request: Request, env: WorkerEnv): Promise<boolean> {
  const accessKey = env.ACCESS_KEY?.trim();
  if (!accessKey) {
    return true;
  }

  const secret = getSigningSecret(env);
  if (!secret) {
    return false;
  }

  if (await hasValidSessionCookie(request, secret)) {
    return true;
  }

  const authHeader = request.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const candidate = authHeader.slice("Bearer ".length).trim();
    if (await constantTimeEqual(candidate, accessKey)) {
      return true;
    }
  }

  return false;
}

async function buildDisplayItems(
  origin: string,
  secret: string | null,
  ttlSeconds: number,
  releases: SignedReleaseInfo[],
): Promise<AppDisplayItem[]> {
  return Promise.all(
    releases.map(async (release) => {
      if (!secret) {
        const manifestUrl = `${origin}/ota/${release.releaseId}/manifest.plist`;
        const installHref = `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}`;
        return {
          release,
          installHref,
          ipaHref: release.ipaDownloadUrl,
        };
      }

      const manifestPath = await createSignedManifestPath(secret, release.releaseId, ttlSeconds);
      const ipaPath = await createSignedIpaPath(
        secret,
        release.releaseId,
        release.ipaAssetId,
        ttlSeconds,
      );
      const manifestUrl = `${origin}${manifestPath}`;
      const installHref = `itms-services://?action=download-manifest&url=${encodeURIComponent(manifestUrl)}`;
      return {
        release,
        installHref,
        ipaHref: `${origin}${ipaPath}`,
      };
    }),
  );
}

export function createWorkerHandler(fetchImpl: typeof fetch = fetch) {
  return async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
    try {
      return await routeRequest(request, env, fetchImpl);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unexpected upstream error";
      console.error("Worker request failed:", message);
      return new Response(`Upstream error: ${message}`, {
        status: 502,
        headers: securityHeaders("text/plain; charset=utf-8"),
      });
    }
  };
}

async function routeRequest(
  request: Request,
  env: WorkerEnv,
  fetchImpl: typeof fetch,
): Promise<Response> {
    const url = new URL(request.url);
    const title = env.SITE_TITLE || "Personal IPA Installer";
    const repoUrl = `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}`;
    const pageCtx = { title, origin: url.origin, repoUrl };
    const isSecure = url.protocol === "https:";
    const secret = getSigningSecret(env);

    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true }), {
        headers: securityHeaders("application/json; charset=utf-8"),
      });
    }

    // Fail closed only when private/draft releases are enabled without an access/signing secret.
    if (!secret && shouldIncludeDrafts(env)) {
      return new Response(
        "Server misconfiguration: set ACCESS_KEY (or SIGNING_SECRET) when INCLUDE_DRAFTS is true.",
        { status: 503, headers: securityHeaders("text/plain; charset=utf-8") },
      );
    }

    // Public OTA manifest endpoint (available only when ACCESS_KEY / SIGNING_SECRET are unset)
    const publicManifestMatch = url.pathname.match(PUBLIC_MANIFEST_ROUTE);
    if (publicManifestMatch && (request.method === "GET" || request.method === "HEAD")) {
      if (secret) {
        return new Response("Signed install link required.", {
          status: 403,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }
      const releaseId = Number.parseInt(publicManifestMatch[1]!, 10);
      const release = await getSignedReleaseById(env, releaseId, fetchImpl);
      if (!release) {
        return new Response("Release not found.", {
          status: 404,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }
      const plistXml = buildManifestPlist({
        ipaUrl: release.ipaDownloadUrl,
        bundleId: release.bundleId,
        bundleVersion: release.bundleVersion,
        title: release.name,
      });
      return new Response(request.method === "HEAD" ? null : plistXml, {
        status: 200,
        headers: securityHeaders("application/xml; charset=utf-8"),
      });
    }

    // One-click bookmark unlock via /?key=<ACCESS_KEY>
    if (
      url.pathname === "/" &&
      request.method === "GET" &&
      url.searchParams.has("key") &&
      env.ACCESS_KEY &&
      secret
    ) {
      const supplied = url.searchParams.get("key") ?? "";
      if (await constantTimeEqual(supplied, env.ACCESS_KEY.trim())) {
        const headers = new Headers();
        headers.set("Location", "/");
        headers.set("Set-Cookie", await createSessionCookie(secret, isSecure));
        headers.set("Cache-Control", "no-store");
        return new Response(null, { status: 302, headers });
      }
      return new Response(renderLoginPage(title, "Invalid access key.", pageCtx), {
        status: 401,
        headers: securityHeaders("text/html; charset=utf-8"),
      });
    }

    if (url.pathname === "/login" && request.method === "POST") {
      if (!env.ACCESS_KEY || !secret) {
        return Response.redirect(`${url.origin}/`, 302);
      }
      const form = await request.formData();
      const key = String(form.get("key") ?? "");
      if (await constantTimeEqual(key, env.ACCESS_KEY.trim())) {
        const headers = new Headers();
        headers.set("Location", "/");
        headers.set("Set-Cookie", await createSessionCookie(secret, isSecure));
        headers.set("Cache-Control", "no-store");
        return new Response(null, { status: 302, headers });
      }
      return new Response(renderLoginPage(title, "Invalid access key.", pageCtx), {
        status: 401,
        headers: securityHeaders("text/html; charset=utf-8"),
      });
    }

    if (url.pathname === "/logout" && request.method === "POST") {
      const headers = new Headers();
      headers.set("Location", "/");
      headers.set("Set-Cookie", clearSessionCookie(isSecure));
      headers.set("Cache-Control", "no-store");
      return new Response(null, { status: 302, headers });
    }

    // Signed OTA manifest endpoint (called directly by iOS itunesstored without cookies)
    const manifestMatch = url.pathname.match(SIGNED_MANIFEST_ROUTE);
    if (manifestMatch && (request.method === "GET" || request.method === "HEAD")) {
      if (!secret) {
        return new Response("Not Found", {
          status: 404,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }
      const [, expRaw, sig, releaseIdRaw] = manifestMatch;
      const releaseId = Number.parseInt(releaseIdRaw!, 10);
      const valid = await verifyManifestToken(secret, releaseId, expRaw!, sig!);
      if (!valid) {
        return new Response("Invalid or expired install link.", {
          status: 403,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }

      const release = await getSignedReleaseById(env, releaseId, fetchImpl);
      if (!release) {
        return new Response("Release not found.", {
          status: 404,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }

      const ttlSeconds = getOtaTtlSeconds(env);
      const ipaPath = await createSignedIpaPath(secret, release.releaseId, release.ipaAssetId, ttlSeconds);
      const plistXml = buildManifestPlist({
        ipaUrl: `${url.origin}${ipaPath}`,
        bundleId: release.bundleId,
        bundleVersion: release.bundleVersion,
        title: release.name,
      });

      return new Response(request.method === "HEAD" ? null : plistXml, {
        status: 200,
        headers: securityHeaders("application/xml; charset=utf-8"),
      });
    }

    // Signed OTA IPA download endpoint (called directly by iOS itunesstored without cookies)
    const ipaMatch = url.pathname.match(SIGNED_IPA_ROUTE);
    if (ipaMatch && (request.method === "GET" || request.method === "HEAD")) {
      if (!secret) {
        return new Response("Not Found", {
          status: 404,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }
      const [, expRaw, sig, releaseIdRaw, assetIdRaw] = ipaMatch;
      const releaseId = Number.parseInt(releaseIdRaw!, 10);
      const assetId = Number.parseInt(assetIdRaw!, 10);
      const valid = await verifyIpaToken(secret, releaseId, assetId, expRaw!, sig!);
      if (!valid) {
        return new Response("Invalid or expired IPA link.", {
          status: 403,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }

      const release = await getSignedReleaseById(env, releaseId, fetchImpl);
      if (!release || release.ipaAssetId !== assetId) {
        return new Response("IPA asset not found.", {
          status: 404,
          headers: securityHeaders("text/plain; charset=utf-8"),
        });
      }

      const signedDownloadUrl = await resolveAssetDownloadUrl(env, assetId, fetchImpl);
      if (env.PROXY_IPA === "true") {
        const forwardHeaders = new Headers({ "User-Agent": "ipa-signer-worker" });
        const range = request.headers.get("range");
        if (range) forwardHeaders.set("Range", range);

        const upstream = await fetchImpl(signedDownloadUrl, {
          method: request.method,
          headers: forwardHeaders,
        });
        const responseHeaders = new Headers(upstream.headers);
        responseHeaders.set("Content-Type", "application/octet-stream");
        responseHeaders.set("Cache-Control", "no-store");
        return new Response(request.method === "HEAD" ? null : upstream.body, {
          status: upstream.status,
          headers: responseHeaders,
        });
      }

      const headers = new Headers();
      headers.set("Location", signedDownloadUrl);
      headers.set("Cache-Control", "no-store");
      return new Response(null, { status: 302, headers });
    }

    // Authenticated browser/feed routes
    const authorized = await isAuthorizedRequest(request, env);
    if (!authorized) {
      if (url.pathname === "/repo.json") {
        const keyParam = url.searchParams.get("key");
        const keyOk = Boolean(
          keyParam && env.ACCESS_KEY && (await constantTimeEqual(keyParam, env.ACCESS_KEY.trim())),
        );
        if (!keyOk) {
          return new Response("Unauthorized", {
            status: 401,
            headers: securityHeaders("text/plain; charset=utf-8"),
          });
        }
      } else {
        return new Response(renderLoginPage(title, undefined, pageCtx), {
          status: 200,
          headers: securityHeaders("text/html; charset=utf-8"),
        });
      }
    }

    if (url.pathname === "/repo.json" && request.method === "GET") {
      const releases = await listSignedReleases(env, fetchImpl);
      const ttlSeconds = getOtaTtlSeconds(env);
      const items = await buildDisplayItems(url.origin, secret, ttlSeconds, releases);
      const grouped = new Map<string, AppDisplayItem[]>();
      for (const item of items) {
        const list = grouped.get(item.release.appId) ?? [];
        list.push(item);
        grouped.set(item.release.appId, list);
      }

      const apps = Array.from(grouped.values()).map((versions) => {
        const latest = versions[0]!;
        return {
          name: latest.release.name,
          bundleIdentifier: latest.release.bundleId,
          version: latest.release.version,
          versionDate: latest.release.signedAt,
          downloadURL: latest.ipaHref,
          size: latest.release.ipaSizeBytes,
          versions: versions.map((entry) => ({
            version: entry.release.version,
            date: entry.release.signedAt,
            downloadURL: entry.ipaHref,
            size: entry.release.ipaSizeBytes,
          })),
        };
      });

      return new Response(
        JSON.stringify({ name: title, identifier: `net.personal.${env.GITHUB_REPO}`, apps }, null, 2),
        { headers: securityHeaders("application/json; charset=utf-8") },
      );
    }

    if (url.pathname === "/" && request.method === "GET") {
      const releases = await listSignedReleases(env, fetchImpl);
      const ttlSeconds = getOtaTtlSeconds(env);
      const items = await buildDisplayItems(url.origin, secret, ttlSeconds, releases);
      return new Response(renderAppsPage(title, items, Boolean(env.ACCESS_KEY), pageCtx), {
        status: 200,
        headers: securityHeaders("text/html; charset=utf-8"),
      });
    }

    return new Response("Not Found", {
      status: 404,
      headers: securityHeaders("text/plain; charset=utf-8"),
    });
}

export default {
  fetch: createWorkerHandler(),
};

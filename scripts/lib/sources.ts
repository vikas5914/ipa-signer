import type { AppSource } from "./config.ts";

export interface ResolvedIpa {
  version: string;
  downloadUrl: string;
  upstreamTag?: string;
  upstreamUrl: string;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  assets: GitHubAsset[];
}

interface AltStoreVersion {
  version: string;
  buildVersion?: string;
  downloadURL?: string;
  date?: string;
}

interface AltStoreApp {
  bundleIdentifier: string;
  version?: string;
  downloadURL?: string;
  versions?: AltStoreVersion[];
}

interface AltStoreFeed {
  apps?: AltStoreApp[];
}

export function sanitizeVersion(raw: string): string {
  const trimmed = raw.trim().replace(/^v(?=\d)/i, "");
  const cleaned = trimmed.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "unknown";
}

export function buildReleaseTag(appId: string, version: string): string {
  return `${appId}-v${sanitizeVersion(version)}`;
}

export async function resolveUpstreamIpa(
  source: AppSource,
  fetchImpl: typeof fetch = fetch,
  githubToken?: string,
): Promise<ResolvedIpa> {
  switch (source.type) {
    case "github-release":
      return resolveGitHubRelease(source, fetchImpl, githubToken);
    case "altstore-source":
      return resolveAltStoreSource(source, fetchImpl);
    case "direct-url":
      return resolveDirectUrl(source, fetchImpl);
  }
}

async function resolveGitHubRelease(
  source: Extract<AppSource, { type: "github-release" }>,
  fetchImpl: typeof fetch,
  githubToken?: string,
): Promise<ResolvedIpa> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "ipa-signer",
  };
  if (githubToken) {
    headers.Authorization = `Bearer ${githubToken}`;
  }

  const endpoint = source.includePrerelease
    ? `https://api.github.com/repos/${source.repo}/releases?per_page=10`
    : `https://api.github.com/repos/${source.repo}/releases/latest`;

  const response = await fetchImpl(endpoint, { headers });
  if (!response.ok) {
    throw new Error(`GitHub upstream request failed (${response.status}) for ${source.repo}`);
  }

  let release: GitHubRelease | undefined;
  if (source.includePrerelease) {
    const releases = (await response.json()) as GitHubRelease[];
    release = releases.find((item) => !item.draft);
  } else {
    release = (await response.json()) as GitHubRelease;
  }

  if (!release) {
    throw new Error(`No published release found for ${source.repo}`);
  }

  const matcher = new RegExp(source.assetRegex, "i");
  const asset = release.assets.find((item) => matcher.test(item.name));
  if (!asset) {
    throw new Error(
      `No IPA asset matching ${source.assetRegex} found in ${source.repo}@${release.tag_name}`,
    );
  }

  return {
    version: sanitizeVersion(release.tag_name),
    downloadUrl: asset.browser_download_url,
    upstreamTag: release.tag_name,
    upstreamUrl: release.html_url,
  };
}

async function resolveAltStoreSource(
  source: Extract<AppSource, { type: "altstore-source" }>,
  fetchImpl: typeof fetch,
): Promise<ResolvedIpa> {
  const response = await fetchImpl(source.url, {
    headers: { "User-Agent": "ipa-signer" },
  });
  if (!response.ok) {
    throw new Error(`AltStore feed request failed (${response.status}) for ${source.url}`);
  }

  const feed = (await response.json()) as AltStoreFeed;
  const app = feed.apps?.find(
    (entry) => entry.bundleIdentifier.toLowerCase() === source.bundleIdentifier.toLowerCase(),
  );
  if (!app) {
    throw new Error(`App ${source.bundleIdentifier} not found in feed ${source.url}`);
  }

  const latest = app.versions?.[0];
  const rawVersion = latest?.version ?? app.version;
  const buildVersion = latest?.buildVersion;

  if (!rawVersion) {
    throw new Error(`Feed entry for ${source.bundleIdentifier} is missing version`);
  }

  let downloadUrl = latest?.downloadURL ?? app.downloadURL;
  let version = rawVersion;

  if (source.downloadUrlTemplate) {
    if (source.downloadUrlTemplate.includes("{buildVersion}") && !buildVersion) {
      throw new Error(
        `Feed entry for ${source.bundleIdentifier} is missing buildVersion required by downloadUrlTemplate`,
      );
    }
    downloadUrl = source.downloadUrlTemplate
      .replaceAll("{version}", encodeURIComponent(rawVersion))
      .replaceAll("{buildVersion}", encodeURIComponent(buildVersion ?? ""));
    if (buildVersion) {
      version = `${rawVersion}b${buildVersion}`;
    }
  }

  if (!downloadUrl) {
    throw new Error(`Feed entry for ${source.bundleIdentifier} is missing downloadURL`);
  }

  return {
    version: sanitizeVersion(version),
    downloadUrl,
    upstreamUrl: source.url,
  };
}

async function resolveDirectUrl(
  source: Extract<AppSource, { type: "direct-url" }>,
  fetchImpl: typeof fetch,
): Promise<ResolvedIpa> {
  if (source.version) {
    return {
      version: sanitizeVersion(source.version),
      downloadUrl: source.url,
      upstreamUrl: source.url,
    };
  }

  const head = await fetchImpl(source.url, {
    method: "HEAD",
    headers: { "User-Agent": "ipa-signer" },
  });
  if (!head.ok) {
    throw new Error(`HEAD request failed (${head.status}) for ${source.url}`);
  }

  const etag = head.headers.get("etag")?.replace(/^W\//, "").replace(/"/g, "").trim();
  const lastModified = head.headers.get("last-modified")?.trim();
  const contentLength = head.headers.get("content-length")?.trim();

  let versionSource = etag;
  if (!versionSource && lastModified) {
    const parsed = new Date(lastModified);
    if (!Number.isNaN(parsed.getTime())) {
      versionSource = parsed.toISOString().replace(/[:.]/g, "-");
    }
  }
  if (!versionSource && contentLength) {
    versionSource = `len-${contentLength}`;
  }
  if (!versionSource) {
    versionSource = new Date().toISOString().slice(0, 10);
  }

  return {
    version: sanitizeVersion(versionSource),
    downloadUrl: source.url,
    upstreamUrl: source.url,
  };
}

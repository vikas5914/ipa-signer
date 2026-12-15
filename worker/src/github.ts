import { shouldIncludeDrafts, type WorkerEnv } from "./env.ts";

interface GitHubAsset {
  id: number;
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  id: number;
  tag_name: string;
  name: string | null;
  draft: boolean;
  created_at: string;
  published_at: string | null;
  assets: GitHubAsset[];
}

export interface SignedReleaseInfo {
  releaseId: number;
  tag: string;
  draft: boolean;
  appId: string;
  name: string;
  version: string;
  bundleId: string;
  bundleVersion: string;
  ipaAssetId: number;
  ipaDownloadUrl: string;
  ipaFileName: string;
  ipaSizeBytes: number;
  signedAt: string;
  upstreamUrl?: string;
}

interface StoredMetadata {
  id?: string;
  name?: string;
  version?: string;
  bundleId?: string;
  bundleVersion?: string;
  ipaFileName?: string;
  ipaSizeBytes?: number;
  signedAt?: string;
  upstreamUrl?: string;
}

function githubHeaders(env: WorkerEnv, accept = "application/vnd.github+json"): HeadersInit {
  const headers: Record<string, string> = {
    Accept: accept,
    "User-Agent": "ipa-signer-worker",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }
  return headers;
}

export async function resolveAssetDownloadUrl(
  env: WorkerEnv,
  assetId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/releases/assets/${assetId}`;
  const response = await fetchImpl(url, {
    method: "GET",
    headers: githubHeaders(env, "application/octet-stream"),
    redirect: "manual",
  });

  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) {
      throw new Error(`GitHub asset ${assetId} redirect is missing Location header`);
    }
    return location;
  }

  throw new Error(`GitHub asset download lookup failed (${response.status}) for asset ${assetId}`);
}

async function fetchMetadataAsset(
  env: WorkerEnv,
  asset: GitHubAsset,
  isDraft: boolean,
  fetchImpl: typeof fetch,
): Promise<StoredMetadata | null> {
  try {
    const downloadUrl =
      isDraft || env.GITHUB_TOKEN
        ? await resolveAssetDownloadUrl(env, asset.id, fetchImpl)
        : asset.browser_download_url;
    const response = await fetchImpl(downloadUrl, {
      headers: { "User-Agent": "ipa-signer-worker" },
      redirect: "follow",
    });
    if (!response.ok) return null;
    return (await response.json()) as StoredMetadata;
  } catch {
    return null;
  }
}

function parseTagFallback(tag: string): { appId: string; version: string } {
  const match = tag.match(/^(.+)-v(.+)$/);
  if (match && match[1] && match[2]) {
    return { appId: match[1], version: match[2] };
  }
  return { appId: tag, version: "1.0.0" };
}

async function toSignedReleaseInfo(
  env: WorkerEnv,
  release: GitHubRelease,
  fetchImpl: typeof fetch,
): Promise<SignedReleaseInfo | null> {
  const ipaAsset = release.assets.find((asset) => asset.name.toLowerCase().endsWith(".ipa"));
  if (!ipaAsset) return null;

  const metaAsset = release.assets.find((asset) => asset.name === "metadata.json");
  const meta = metaAsset
    ? await fetchMetadataAsset(env, metaAsset, release.draft, fetchImpl)
    : null;
  const fallback = parseTagFallback(release.tag_name);

  return {
    releaseId: release.id,
    tag: release.tag_name,
    draft: release.draft,
    appId: meta?.id || fallback.appId,
    name: meta?.name || release.name || fallback.appId,
    version: meta?.version || fallback.version,
    bundleId: meta?.bundleId || `com.local.${fallback.appId}`,
    bundleVersion: meta?.bundleVersion || meta?.version || fallback.version,
    ipaAssetId: ipaAsset.id,
    ipaDownloadUrl: ipaAsset.browser_download_url,
    ipaFileName: meta?.ipaFileName || ipaAsset.name,
    ipaSizeBytes: meta?.ipaSizeBytes || ipaAsset.size,
    signedAt: meta?.signedAt || release.published_at || release.created_at,
    upstreamUrl: meta?.upstreamUrl,
  };
}

interface PublicCatalogDocument {
  updatedAt?: string;
  releases?: SignedReleaseInfo[];
}

async function fetchPublicCatalog(
  env: WorkerEnv,
  fetchImpl: typeof fetch,
): Promise<SignedReleaseInfo[]> {
  // Reading from github.com release downloads avoids api.github.com's unauthenticated IP rate limit.
  const url = `https://github.com/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/releases/download/catalog/catalog.json`;
  const response = await fetchImpl(url, {
    headers: { "User-Agent": "ipa-signer-worker" },
    redirect: "follow",
  });
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw new Error(`Public catalog lookup failed (${response.status})`);
  }
  const doc = (await response.json()) as PublicCatalogDocument;
  const releases = Array.isArray(doc.releases) ? doc.releases : [];
  return releases.sort(
    (a, b) => new Date(b.signedAt).getTime() - new Date(a.signedAt).getTime(),
  );
}

export async function listSignedReleases(
  env: WorkerEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<SignedReleaseInfo[]> {
  if (!env.GITHUB_TOKEN && !shouldIncludeDrafts(env)) {
    return fetchPublicCatalog(env, fetchImpl);
  }

  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/releases?per_page=30`;
  const response = await fetchImpl(url, { headers: githubHeaders(env) });
  if (!response.ok) {
    throw new Error(`GitHub releases lookup failed (${response.status})`);
  }

  const releases = (await response.json()) as GitHubRelease[];
  const includeDrafts = shouldIncludeDrafts(env);
  const filtered = releases.filter(
    (release) => release.tag_name !== "catalog" && (includeDrafts || !release.draft),
  );

  const resolved = await Promise.all(
    filtered.map((release) => toSignedReleaseInfo(env, release, fetchImpl)),
  );
  return resolved
    .filter((item): item is SignedReleaseInfo => item !== null)
    .sort((a, b) => new Date(b.signedAt).getTime() - new Date(a.signedAt).getTime());
}

export async function getSignedReleaseById(
  env: WorkerEnv,
  releaseId: number,
  fetchImpl: typeof fetch = fetch,
): Promise<SignedReleaseInfo | null> {
  if (!env.GITHUB_TOKEN && !shouldIncludeDrafts(env)) {
    const releases = await fetchPublicCatalog(env, fetchImpl);
    return releases.find((item) => item.releaseId === releaseId) ?? null;
  }

  const url = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/releases/${releaseId}`;
  const response = await fetchImpl(url, { headers: githubHeaders(env) });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitHub release ${releaseId} lookup failed (${response.status})`);
  }

  const release = (await response.json()) as GitHubRelease;
  if (release.draft && !shouldIncludeDrafts(env)) {
    return null;
  }
  return toSignedReleaseInfo(env, release, fetchImpl);
}

import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadSigningCredentials } from "./lib/cert.ts";
import { AppsConfigSchema, type AppEntry, type ReleaseMetadata } from "./lib/config.ts";
import { readIpaInfoPlist } from "./lib/plist.ts";
import { buildReleaseTag, resolveUpstreamIpa } from "./lib/sources.ts";

interface GitHubReleaseRecord {
  id: number;
  tag_name: string;
  draft: boolean;
  created_at: string;
  upload_url: string;
}

async function githubApi<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "ipa-signer",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub API ${init.method ?? "GET"} ${path} failed (${response.status}): ${body}`);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

async function listRepoReleases(repo: string, token: string): Promise<GitHubReleaseRecord[]> {
  return githubApi<GitHubReleaseRecord[]>(`/repos/${repo}/releases?per_page=100`, token);
}

async function deleteRelease(repo: string, release: GitHubReleaseRecord, token: string): Promise<void> {
  await githubApi<void>(`/repos/${repo}/releases/${release.id}`, token, {
    method: "DELETE",
  });
  if (!release.draft) {
    await fetch(
      `https://api.github.com/repos/${repo}/git/refs/tags/${encodeURIComponent(release.tag_name)}`,
      {
        method: "DELETE",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "User-Agent": "ipa-signer",
        },
      },
    );
  }
}

async function createReleaseAndUpload(
  repo: string,
  token: string,
  draft: boolean,
  tag: string,
  metadata: ReleaseMetadata,
  signedIpaPath: string,
): Promise<void> {
  const release = await githubApi<GitHubReleaseRecord>(`/repos/${repo}/releases`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: tag,
      name: `${metadata.name} ${metadata.version}`,
      body: [
        `Signed automatically on ${metadata.signedAt}.`,
        `Bundle ID: \`${metadata.bundleId}\``,
        `Version: \`${metadata.version}\``,
        `Source: ${metadata.upstreamUrl}`,
      ].join("\n"),
      draft,
      prerelease: false,
    }),
  });

  const uploadBase = release.upload_url.replace(/\{[^}]+\}$/, "");

  const ipaBytes = await readFile(signedIpaPath);
  const ipaUpload = await fetch(
    `${uploadBase}?name=${encodeURIComponent(metadata.ipaFileName)}`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        "User-Agent": "ipa-signer",
      },
      body: ipaBytes,
    },
  );
  if (!ipaUpload.ok) {
    throw new Error(`Failed to upload IPA asset (${ipaUpload.status}): ${await ipaUpload.text()}`);
  }

  const metaUpload = await fetch(`${uploadBase}?name=metadata.json`, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "ipa-signer",
    },
    body: JSON.stringify(metadata, null, 2),
  });
  if (!metaUpload.ok) {
    throw new Error(`Failed to upload metadata.json (${metaUpload.status}): ${await metaUpload.text()}`);
  }
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  const response = await fetch(url, {
    headers: { "User-Agent": "ipa-signer" },
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(`Failed to download ${url} (${response.status})`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new Error(`Downloaded IPA from ${url} is empty`);
  }
  await writeFile(destPath, bytes);
}

async function runZsign(
  zsignBin: string,
  app: AppEntry,
  inputIpa: string,
  outputIpa: string,
  p12Path: string,
  provisionPath: string,
  password: string,
): Promise<void> {
  const args = [
    "-f",
    "-k",
    p12Path,
    "-m",
    provisionPath,
    "-o",
    outputIpa,
    "-z",
    "9",
  ];
  if (password.length > 0) {
    args.push("-p", password);
  }
  if (app.bundleId) {
    args.push("-b", app.bundleId);
  }
  if (app.bundleName) {
    args.push("-n", app.bundleName);
  }
  if (app.removeExtensions) {
    args.push("-E");
  }
  if (app.removeWatch) {
    args.push("-W");
  }
  if (app.removeUisd) {
    args.push("-U");
  }
  if (app.enableDocs) {
    args.push("-S");
  }
  args.push(inputIpa);

  const proc = Bun.spawn([zsignBin, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`zsign failed for ${app.id} (exit ${code}):\n${stdout}\n${stderr}`);
  }
}

async function pruneOldReleases(
  repo: string,
  appId: string,
  keepCount: number,
  token: string,
): Promise<void> {
  const all = await listRepoReleases(repo, token);
  const matching = all
    .filter((release) => release.tag_name.startsWith(`${appId}-v`))
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const toDelete = matching.slice(keepCount);
  for (const oldRelease of toDelete) {
    console.log(`Pruning old release ${oldRelease.tag_name} (id ${oldRelease.id})`);
    await deleteRelease(repo, oldRelease, token);
  }
}

async function main(): Promise<void> {
  const configPath = resolve(process.env.APPS_CONFIG ?? "apps.json");
  const rawConfig = JSON.parse(await readFile(configPath, "utf8"));
  const config = AppsConfigSchema.parse(rawConfig);

  const targetAppId = process.env.TARGET_APP?.trim() || "";
  const forceSign = process.env.FORCE_SIGN === "true";
  const releaseDraft = process.env.RELEASE_DRAFT === "true";
  const dryRun = process.env.DRY_RUN === "true";
  const zsignBin = process.env.ZSIGN_BIN || "zsign";
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;

  const selectedApps = config.apps.filter((app) => {
    if (targetAppId) return app.id === targetAppId;
    return app.enabled;
  });

  if (selectedApps.length === 0) {
    console.log("No enabled apps in apps.json. Add an app and set enabled to true.");
    return;
  }

  if (!dryRun && (!repo || !token)) {
    throw new Error("GITHUB_REPOSITORY and GITHUB_TOKEN must be set unless DRY_RUN=true");
  }

  const existingReleases = repo && token ? await listRepoReleases(repo, token) : [];
  const creds = await loadSigningCredentials({
    CERT_ZIP_BASE64: process.env.CERT_ZIP_BASE64,
    P12_BASE64: process.env.P12_BASE64,
    MOBILEPROVISION_BASE64: process.env.MOBILEPROVISION_BASE64,
    P12_PASSWORD: process.env.P12_PASSWORD,
  });
  const workDir = await mkdtemp(join(tmpdir(), "ipa-signer-work-"));

  try {
    for (const app of selectedApps) {
      console.log(`Checking ${app.name} (${app.id})...`);
      const resolved = await resolveUpstreamIpa(app.source, fetch, token);
      const tag = buildReleaseTag(app.id, resolved.version);
      const existing = existingReleases.find((release) => release.tag_name === tag);

      if (existing && !forceSign) {
        console.log(`Skipping ${app.id}: release ${tag} already exists.`);
        continue;
      }

      const rawIpaPath = join(workDir, `${app.id}-raw.ipa`);
      const signedFileName = `${app.id}-${resolved.version}-signed.ipa`;
      const signedIpaPath = join(workDir, signedFileName);

      console.log(`Downloading ${resolved.downloadUrl}`);
      await downloadFile(resolved.downloadUrl, rawIpaPath);

      console.log(`Signing ${app.id} with zsign...`);
      await runZsign(
        zsignBin,
        app,
        rawIpaPath,
        signedIpaPath,
        creds.p12Path,
        creds.provisionPath,
        creds.password,
      );

      const plist = await readIpaInfoPlist(signedIpaPath);
      const ipaStat = await stat(signedIpaPath);

      const metadata: ReleaseMetadata = {
        id: app.id,
        name: app.bundleName || app.name || plist.bundleName,
        version: resolved.version,
        bundleId: plist.bundleId,
        bundleVersion: plist.bundleVersion || resolved.version,
        ipaFileName: signedFileName,
        ipaSizeBytes: ipaStat.size,
        signedAt: new Date().toISOString(),
        upstreamUrl: resolved.upstreamUrl,
        upstreamTag: resolved.upstreamTag,
      };

      if (dryRun) {
        console.log(`DRY_RUN complete for ${tag}:`, JSON.stringify(metadata, null, 2));
        continue;
      }

      if (existing && forceSign && repo && token) {
        console.log(`Replacing existing release ${tag}...`);
        await deleteRelease(repo, existing, token);
      }

      console.log(`Publishing ${releaseDraft ? "draft " : ""}release ${tag}...`);
      await createReleaseAndUpload(repo!, token!, releaseDraft, tag, metadata, signedIpaPath);
      await pruneOldReleases(repo!, app.id, config.keepReleasesPerApp, token!);
      console.log(`Done: ${tag}`);
    }
  } finally {
    await creds.cleanup();
    await rm(workDir, { recursive: true, force: true });
  }
}

await main();

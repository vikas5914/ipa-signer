import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractCertZip } from "../scripts/lib/cert.ts";
import { readIpaInfoPlist } from "../scripts/lib/plist.ts";
import { buildReleaseTag, resolveUpstreamIpa, sanitizeVersion } from "../scripts/lib/sources.ts";

describe("upstream IPA source resolvers", () => {
  test("sanitizes versions and builds release tags", () => {
    expect(sanitizeVersion("v1.2.3")).toBe("1.2.3");
    expect(sanitizeVersion("release 2.0 / beta")).toBe("release-2.0-beta");
    expect(buildReleaseTag("my-app", "v3.4.5")).toBe("my-app-v3.4.5");
  });

  test("resolves github-release source and matches IPA asset regex", async () => {
    const mockFetch = (async () =>
      Response.json({
        tag_name: "v1.4.0",
        draft: false,
        prerelease: false,
        html_url: "https://github.com/acme/app/releases/tag/v1.4.0",
        assets: [
          { name: "checksums.txt", browser_download_url: "https://example.com/checksums.txt" },
          { name: "Acme-1.4.0.ipa", browser_download_url: "https://example.com/Acme-1.4.0.ipa" },
        ],
      })) as unknown as typeof fetch;

    const result = await resolveUpstreamIpa(
      {
        type: "github-release",
        repo: "acme/app",
        assetRegex: "\\.ipa$",
        includePrerelease: false,
      },
      mockFetch,
    );

    expect(result).toEqual({
      version: "1.4.0",
      downloadUrl: "https://example.com/Acme-1.4.0.ipa",
      upstreamTag: "v1.4.0",
      upstreamUrl: "https://github.com/acme/app/releases/tag/v1.4.0",
    });
  });

  test("resolves altstore-source feed by bundleIdentifier", async () => {
    const mockFetch = (async () =>
      Response.json({
        apps: [
          {
            bundleIdentifier: "com.acme.player",
            versions: [
              {
                version: "2.3.1",
                downloadURL: "https://cdn.acme.test/player-2.3.1.ipa",
              },
            ],
          },
        ],
      })) as unknown as typeof fetch;

    const result = await resolveUpstreamIpa(
      {
        type: "altstore-source",
        url: "https://cdn.acme.test/repo.json",
        bundleIdentifier: "com.acme.player",
      },
      mockFetch,
    );

    expect(result.version).toBe("2.3.1");
    expect(result.downloadUrl).toBe("https://cdn.acme.test/player-2.3.1.ipa");
  });

  test("resolves altstore-source feed with buildVersion and downloadUrlTemplate (Stremio)", async () => {
    const mockFetch = (async () =>
      Response.json({
        apps: [
          {
            bundleIdentifier: "com.stremio.pal",
            versions: [
              {
                version: "2.1.4",
                buildVersion: "29",
                downloadURL: "https://dl.strem.io/apple/altstore/stremio/2.1.4-29/manifest.json",
              },
            ],
          },
        ],
      })) as unknown as typeof fetch;

    const result = await resolveUpstreamIpa(
      {
        type: "altstore-source",
        url: "https://dl.strem.io/apple/altstore/source.json",
        bundleIdentifier: "com.stremio.pal",
        downloadUrlTemplate: "https://dl.strem.io/apple/{version}b{buildVersion}/ios/stremio_iOS.ipa",
      },
      mockFetch,
    );

    expect(result.version).toBe("2.1.4b29");
    expect(result.downloadUrl).toBe("https://dl.strem.io/apple/2.1.4b29/ios/stremio_iOS.ipa");
  });

  test("resolves direct-url using ETag header", async () => {
    const mockFetch = (async () =>
      new Response(null, {
        status: 200,
        headers: { ETag: 'W/"abc123def"' },
      })) as unknown as typeof fetch;

    const result = await resolveUpstreamIpa(
      {
        type: "direct-url",
        url: "https://cdn.acme.test/latest.ipa",
      },
      mockFetch,
    );

    expect(result.version).toBe("abc123def");
    expect(result.downloadUrl).toBe("https://cdn.acme.test/latest.ipa");
  });
});

describe("certificate zip and IPA plist utilities", () => {
  test("extracts nested .p12, .mobileprovision, and password.txt from dxsign-style zip", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipa-signer-test-cert-"));
    try {
      const bundleDir = join(dir, "dxsign-bundle");
      await mkdir(bundleDir, { recursive: true });
      await writeFile(join(bundleDir, "cert.p12"), "dummy-p12");
      await writeFile(join(bundleDir, "device.mobileprovision"), "dummy-prov");
      await writeFile(join(bundleDir, "password.txt"), "dxsign-pass-123\n");

      const zipPath = join(dir, "cert.zip");
      const zipProc = Bun.spawn(["zip", "-rq", zipPath, "dxsign-bundle"], { cwd: dir });
      expect(await zipProc.exited).toBe(0);

      const creds = await extractCertZip(zipPath);
      try {
        expect(creds.p12Path).toEndWith("cert.p12");
        expect(creds.provisionPath).toEndWith("device.mobileprovision");
        expect(creds.password).toBe("dxsign-pass-123");
      } finally {
        await creds.cleanup();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("reads binary Info.plist from an IPA archive", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ipa-signer-test-ipa-"));
    try {
      const ipaPath = join(dir, "sample.ipa");
      const pyScript = `
import plistlib, sys, zipfile
plist_bytes = plistlib.dumps({
    "CFBundleIdentifier": "com.example.sample",
    "CFBundleDisplayName": "Sample App",
    "CFBundleShortVersionString": "4.2.0",
    "CFBundleVersion": "420",
}, fmt=plistlib.FMT_BINARY)
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("Payload/Sample.app/Info.plist", plist_bytes)
`;
      const proc = Bun.spawn(["python3", "-c", pyScript, ipaPath]);
      expect(await proc.exited).toBe(0);

      const info = await readIpaInfoPlist(ipaPath);
      expect(info).toEqual({
        bundleId: "com.example.sample",
        bundleName: "Sample App",
        shortVersion: "4.2.0",
        bundleVersion: "420",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

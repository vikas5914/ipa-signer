import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

export interface SigningCredentials {
  p12Path: string;
  provisionPath: string;
  password: string;
  passwordSource?: string;
  cleanup: () => Promise<void>;
}

interface EnvInput {
  CERT_ZIP_BASE64?: string;
  P12_BASE64?: string;
  MOBILEPROVISION_BASE64?: string;
  P12_PASSWORD?: string;
}

function normalizeBase64(value: string): Buffer {
  return Buffer.from(value.replace(/\s+/g, ""), "base64");
}

function assertSafeZipEntries(entries: string[]): void {
  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (entry.startsWith("/") || entry.startsWith("\\")) {
      throw new Error(`Unsafe absolute path in certificate zip: ${entry}`);
    }
    const normalized = posix.normalize(entry.replace(/\\/g, "/"));
    if (normalized === ".." || normalized.startsWith("../")) {
      throw new Error(`Unsafe parent traversal path in certificate zip: ${entry}`);
    }
  }
}

async function listFilesRecursive(dir: string): Promise<string[]> {
  const results: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === "__MACOSX" || entry.name.startsWith("._")) {
      continue;
    }
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await listFilesRecursive(fullPath)));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

export async function extractCertZip(
  zipPath: string,
  explicitPassword?: string,
): Promise<SigningCredentials> {
  const workDir = await mkdtemp(join(tmpdir(), "ipa-signer-cert-"));
  try {
    const listProc = Bun.spawn(["unzip", "-Z1", zipPath], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const listStdout = await new Response(listProc.stdout).text();
    const listStderr = await new Response(listProc.stderr).text();
    const listCode = await listProc.exited;
    if (listCode !== 0) {
      throw new Error(`Failed to inspect certificate zip: ${listStderr.trim()}`);
    }
    assertSafeZipEntries(listStdout.split("\n"));

    const extractDir = join(workDir, "extracted");
    const unzipProc = Bun.spawn(["unzip", "-q", "-o", zipPath, "-d", extractDir], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const unzipStderr = await new Response(unzipProc.stderr).text();
    const unzipCode = await unzipProc.exited;
    if (unzipCode !== 0) {
      throw new Error(`Failed to extract certificate zip: ${unzipStderr.trim()}`);
    }

    const files = await listFilesRecursive(extractDir);
    const p12Path = files.find((file) => file.toLowerCase().endsWith(".p12"));
    const provisionPath = files.find((file) => file.toLowerCase().endsWith(".mobileprovision"));

    if (!p12Path) {
      throw new Error("No .p12 file found inside the certificate zip");
    }
    if (!provisionPath) {
      throw new Error("No .mobileprovision file found inside the certificate zip");
    }

    let password = explicitPassword ?? "";
    let passwordSource: string | undefined;
    if (!password) {
      const passwordFile = files.find((file) =>
        /(^|\/)(pass(word)?|cert[-_]?pass)\.txt$/i.test(file),
      );
      if (passwordFile) {
        password = (await readFile(passwordFile, "utf8")).trim();
        passwordSource = passwordFile.split("/").pop();
      }
    }

    return {
      p12Path,
      provisionPath,
      password,
      passwordSource,
      cleanup: async () => {
        await rm(workDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(workDir, { recursive: true, force: true });
    throw error;
  }
}

export async function loadSigningCredentials(env: EnvInput): Promise<SigningCredentials> {
  if (env.CERT_ZIP_BASE64 && env.CERT_ZIP_BASE64.trim().length > 0) {
    const tempZipDir = await mkdtemp(join(tmpdir(), "ipa-signer-zip-"));
    const zipPath = join(tempZipDir, "cert.zip");
    try {
      await writeFile(zipPath, normalizeBase64(env.CERT_ZIP_BASE64));
      const creds = await extractCertZip(zipPath, env.P12_PASSWORD);
      const originalCleanup = creds.cleanup;
      creds.cleanup = async () => {
        await originalCleanup();
        await rm(tempZipDir, { recursive: true, force: true });
      };
      return creds;
    } catch (error) {
      await rm(tempZipDir, { recursive: true, force: true });
      throw error;
    }
  }

  if (env.P12_BASE64 && env.MOBILEPROVISION_BASE64) {
    const workDir = await mkdtemp(join(tmpdir(), "ipa-signer-raw-"));
    const p12Path = join(workDir, "cert.p12");
    const provisionPath = join(workDir, "profile.mobileprovision");
    await writeFile(p12Path, normalizeBase64(env.P12_BASE64));
    await writeFile(provisionPath, normalizeBase64(env.MOBILEPROVISION_BASE64));
    return {
      p12Path,
      provisionPath,
      password: env.P12_PASSWORD ?? "",
      cleanup: async () => {
        await rm(workDir, { recursive: true, force: true });
      },
    };
  }

  throw new Error(
    "Missing signing secrets: set CERT_ZIP_BASE64 or both P12_BASE64 and MOBILEPROVISION_BASE64",
  );
}

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extractCertZip } from "./lib/cert.ts";

async function setGitHubSecret(name: string, value: string, repo?: string): Promise<void> {
  const args = ["secret", "set", name];
  if (repo) {
    args.push("--repo", repo);
  }
  const proc = Bun.spawn(["gh", ...args], {
    stdin: new Blob([value]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`gh secret set ${name} failed: ${stderr.trim()}`);
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const zipArg = args.find((arg) => !arg.startsWith("--"));
  const shouldPush = args.includes("--push");
  const repoFlagIndex = args.indexOf("--repo");
  const repo = repoFlagIndex >= 0 ? args[repoFlagIndex + 1] : undefined;
  const passwordFlagIndex = args.indexOf("--password");
  const explicitPassword = passwordFlagIndex >= 0 ? args[passwordFlagIndex + 1] : undefined;

  if (!zipArg) {
    console.error(
      "Usage: bun run prepare-secrets <path-to-cert.zip> [--password <p12-password>] [--push] [--repo owner/repo]",
    );
    process.exit(1);
  }

  const zipPath = resolve(zipArg);
  const creds = await extractCertZip(zipPath, explicitPassword);
  try {
    console.log("Certificate zip check passed.");
    console.log(`- Found .p12 file: ${creds.p12Path.split("/").pop()}`);
    console.log(`- Found .mobileprovision file: ${creds.provisionPath.split("/").pop()}`);
    console.log(`- Password detected: ${creds.password ? "yes" : "no"}`);

    if (!shouldPush) {
      console.log("");
      console.log("Run again with --push to upload CERT_ZIP_BASE64 (and P12_PASSWORD) to GitHub Secrets:");
      console.log(`  bun run prepare-secrets "${zipPath}" --push`);
      return;
    }

    const zipBytes = await readFile(zipPath);
    const zipBase64 = zipBytes.toString("base64");
    await setGitHubSecret("CERT_ZIP_BASE64", zipBase64, repo);
    console.log("Uploaded secret CERT_ZIP_BASE64.");

    if (creds.password) {
      await setGitHubSecret("P12_PASSWORD", creds.password, repo);
      console.log("Uploaded secret P12_PASSWORD.");
    } else {
      console.log("No password found. If your .p12 needs a password, set P12_PASSWORD with gh secret set.");
    }
  } finally {
    await creds.cleanup();
  }
}

await main();

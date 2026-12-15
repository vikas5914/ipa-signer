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

async function promptHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const text = await new Response(Bun.stdin.stream()).text();
    return text.replace(/[\r\n]+$/, "");
  }

  process.stdout.write(label);
  return new Promise<string>((resolvePromise, rejectPromise) => {
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    let value = "";

    const cleanup = () => {
      stdin.off("data", onData);
      if (stdin.isTTY) {
        stdin.setRawMode(wasRaw);
      }
      stdin.pause();
    };

    const onData = (chunk: Buffer) => {
      const str = chunk.toString("utf8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolvePromise(value);
          return;
        }
        if (ch === "\x03") {
          cleanup();
          process.stdout.write("\n");
          rejectPromise(new Error("Cancelled by user."));
          return;
        }
        if (ch === "\x7f" || ch === "\x08") {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function verifyP12Password(
  p12Path: string,
  password: string,
): Promise<"ok" | "wrong-password" | "skipped"> {
  const attempt = async (extraArgs: string[]) => {
    const proc = Bun.spawn(
      ["openssl", "pkcs12", ...extraArgs, "-in", p12Path, "-noout", "-passin", "env:P12_TEST_PASS"],
      {
        env: { ...process.env, P12_TEST_PASS: password },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const stderr = await new Response(proc.stderr).text();
    const code = await proc.exited;
    return { code, stderr };
  };

  try {
    let result = await attempt([]);
    if (result.code === 0) return "ok";

    if (/unsupported|legacy|digital envelope/i.test(result.stderr)) {
      result = await attempt(["-legacy"]);
      if (result.code === 0) return "ok";
    }

    if (/mac verify failure|invalid password|bad decrypt/i.test(result.stderr)) {
      return "wrong-password";
    }

    return "skipped";
  } catch {
    return "skipped";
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
    console.log(
      `- Password detected: ${creds.password ? `yes (${creds.passwordSource ?? "from --password"})` : "no"}`,
    );

    if (!shouldPush) {
      console.log("");
      console.log("Run again with --push to upload CERT_ZIP_BASE64 and P12_PASSWORD to GitHub Secrets:");
      console.log(`  bun run prepare-secrets "${zipPath}" --push`);
      return;
    }

    let finalPassword = creds.password;
    if (explicitPassword === undefined) {
      while (true) {
        const promptLabel = creds.password
          ? `Password detected in ${creds.passwordSource}. Press Enter to use it, or type a new .p12 password: `
          : "Enter .p12 certificate password (leave empty if none): ";
        const entered = await promptHidden(promptLabel);
        finalPassword = entered.length > 0 ? entered : creds.password;

        const check = await verifyP12Password(creds.p12Path, finalPassword);
        if (check === "ok") {
          console.log("Verified .p12 password.");
          break;
        }
        if (check === "wrong-password") {
          console.error("That password did not unlock the .p12 file. Try again.");
          if (!process.stdin.isTTY) {
            process.exit(1);
          }
          continue;
        }
        break;
      }
    }

    const zipBytes = await readFile(zipPath);
    const zipBase64 = zipBytes.toString("base64");
    await setGitHubSecret("CERT_ZIP_BASE64", zipBase64, repo);
    console.log("Uploaded secret CERT_ZIP_BASE64.");

    if (finalPassword) {
      await setGitHubSecret("P12_PASSWORD", finalPassword, repo);
      console.log("Uploaded secret P12_PASSWORD.");
    } else {
      console.log("Skipped P12_PASSWORD (empty password).");
    }
  } finally {
    await creds.cleanup();
  }
}

await main();

export interface IpaPlistInfo {
  bundleId: string;
  bundleName: string;
  shortVersion: string;
  bundleVersion: string;
}

const PYTHON_EXTRACT_SCRIPT = `
import json, plistlib, re, sys, zipfile

ipa_path = sys.argv[1]
with zipfile.ZipFile(ipa_path, "r") as zf:
    plist_name = None
    for name in zf.namelist():
        if re.match(r"^Payload/[^/]+\\.app/Info\\.plist$", name):
            plist_name = name
            break
    if not plist_name:
        raise SystemExit("Payload/*.app/Info.plist not found in IPA")
    data = plistlib.loads(zf.read(plist_name))
    out = {
        "bundleId": str(data.get("CFBundleIdentifier", "")),
        "bundleName": str(data.get("CFBundleDisplayName") or data.get("CFBundleName") or ""),
        "shortVersion": str(data.get("CFBundleShortVersionString") or data.get("CFBundleVersion") or ""),
        "bundleVersion": str(data.get("CFBundleVersion") or data.get("CFBundleShortVersionString") or ""),
    }
    print(json.dumps(out))
`;

export async function readIpaInfoPlist(ipaPath: string): Promise<IpaPlistInfo> {
  const proc = Bun.spawn(["python3", "-c", PYTHON_EXTRACT_SCRIPT, ipaPath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0) {
    throw new Error(`Failed to read Info.plist from ${ipaPath}: ${stderr.trim()}`);
  }

  const parsed = JSON.parse(stdout) as IpaPlistInfo;
  if (!parsed.bundleId) {
    throw new Error(`CFBundleIdentifier is missing in ${ipaPath}`);
  }
  return parsed;
}

const SESSION_COOKIE_NAME = "ipa_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

export async function signPayload(secret: string, payload: string): Promise<string> {
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyPayload(
  secret: string,
  payload: string,
  signatureHex: string,
): Promise<boolean> {
  const sigBytes = hexToBytes(signatureHex);
  if (!sigBytes) {
    return false;
  }
  const key = await importHmacKey(secret);
  return crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
}

export async function createSignedManifestPath(
  secret: string,
  releaseId: number,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const exp = nowSeconds + ttlSeconds;
  const sig = await signPayload(secret, `manifest:${releaseId}:${exp}`);
  return `/ota/${exp}/${sig}/${releaseId}/manifest.plist`;
}

export async function verifyManifestToken(
  secret: string,
  releaseId: number,
  expRaw: string,
  sig: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!/^\d+$/.test(expRaw)) return false;
  const exp = Number.parseInt(expRaw, 10);
  if (exp < nowSeconds) return false;
  return verifyPayload(secret, `manifest:${releaseId}:${exp}`, sig);
}

export async function createSignedIpaPath(
  secret: string,
  releaseId: number,
  assetId: number,
  ttlSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const exp = nowSeconds + ttlSeconds;
  const sig = await signPayload(secret, `ipa:${releaseId}:${assetId}:${exp}`);
  return `/ota/${exp}/${sig}/${releaseId}/${assetId}/app.ipa`;
}

export async function verifyIpaToken(
  secret: string,
  releaseId: number,
  assetId: number,
  expRaw: string,
  sig: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  if (!/^\d+$/.test(expRaw)) return false;
  const exp = Number.parseInt(expRaw, 10);
  if (exp < nowSeconds) return false;
  return verifyPayload(secret, `ipa:${releaseId}:${assetId}:${exp}`, sig);
}

export async function createSessionCookie(
  secret: string,
  isSecure: boolean,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const exp = nowSeconds + SESSION_TTL_SECONDS;
  const sig = await signPayload(secret, `session:${exp}`);
  const parts = [
    `${SESSION_COOKIE_NAME}=${exp}.${sig}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function clearSessionCookie(isSecure: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = val;
  }
  return cookies;
}

export async function hasValidSessionCookie(
  request: Request,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const cookies = parseCookies(request.headers.get("cookie"));
  const value = cookies[SESSION_COOKIE_NAME];
  if (!value) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const expRaw = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  if (!/^\d+$/.test(expRaw)) return false;
  const exp = Number.parseInt(expRaw, 10);
  if (exp < nowSeconds) return false;
  return verifyPayload(secret, `session:${exp}`, sig);
}

export interface WorkerEnv {
  GITHUB_OWNER: string;
  GITHUB_REPO: string;
  GITHUB_TOKEN?: string;
  ACCESS_KEY?: string;
  SIGNING_SECRET?: string;
  OTA_TTL_SECONDS?: string;
  INCLUDE_DRAFTS?: string;
  SITE_TITLE?: string;
  PROXY_IPA?: string;
}

export function getOtaTtlSeconds(env: WorkerEnv): number {
  const parsed = Number.parseInt(env.OTA_TTL_SECONDS ?? "900", 10);
  if (!Number.isFinite(parsed) || parsed < 60) {
    return 900;
  }
  return Math.min(parsed, 86400);
}

export function getSigningSecret(env: WorkerEnv): string | null {
  const secret = (env.SIGNING_SECRET || env.ACCESS_KEY || "").trim();
  return secret.length > 0 ? secret : null;
}

export function shouldIncludeDrafts(env: WorkerEnv): boolean {
  return env.INCLUDE_DRAFTS === "true";
}

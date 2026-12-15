import type { SignedReleaseInfo } from "./github.ts";

export interface AppDisplayItem {
  release: SignedReleaseInfo;
  installHref: string;
  ipaHref: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

const BASE_STYLES = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif;
  background: #0b0d12;
  color: #f3f5f8;
  padding: 20px 16px 48px;
}
.wrap { max-width: 560px; margin: 0 auto; }
header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; gap: 12px; }
h1 { font-size: 22px; margin: 0; }
.sub { color: #9aa3b2; font-size: 13px; margin: 4px 0 0; }
.card {
  background: #151924;
  border: 1px solid #262c3d;
  border-radius: 16px;
  padding: 16px;
  margin-bottom: 14px;
}
.row { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.title { font-size: 18px; font-weight: 600; margin: 0; }
.badge {
  background: #1e293b;
  color: #93c5fd;
  font-size: 12px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 999px;
  white-space: nowrap;
}
.meta { color: #9aa3b2; font-size: 12px; margin: 8px 0 14px; line-height: 1.5; word-break: break-all; }
.actions { display: flex; gap: 10px; flex-wrap: wrap; }
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-decoration: none;
  border: 0;
  border-radius: 12px;
  padding: 12px 16px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.btn-primary { background: #2563eb; color: #ffffff; flex: 1; }
.btn-secondary { background: #232a3b; color: #e2e8f0; }
.btn-ghost { background: transparent; color: #9aa3b2; border: 1px solid #2a3144; padding: 8px 12px; font-size: 13px; }
input[type="password"] {
  width: 100%;
  padding: 12px 14px;
  border-radius: 12px;
  border: 1px solid #2f374d;
  background: #0e1118;
  color: #f3f5f8;
  font-size: 16px;
  margin-bottom: 12px;
}
.error { color: #f87171; font-size: 13px; margin-bottom: 12px; }
details { margin-top: 16px; }
summary { color: #9aa3b2; font-size: 13px; cursor: pointer; margin-bottom: 10px; }
.empty { color: #9aa3b2; font-size: 14px; line-height: 1.5; }
`;

export function renderLoginPage(title: string, errorMessage?: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <h1>${escapeHtml(title)}</h1>
      <p class="sub">Enter your access key to install signed builds.</p>
      <div style="height: 16px"></div>
      ${errorMessage ? `<div class="error">${escapeHtml(errorMessage)}</div>` : ""}
      <form method="POST" action="/login">
        <input type="password" name="key" placeholder="Access key" autocomplete="current-password" required autofocus />
        <button class="btn btn-primary" style="width: 100%" type="submit">Unlock</button>
      </form>
    </div>
  </div>
</body>
</html>`;
}

function renderCard(item: AppDisplayItem): string {
  const { release } = item;
  return `<article class="card">
  <div class="row">
    <h2 class="title">${escapeHtml(release.name)}</h2>
    <span class="badge">v${escapeHtml(release.version)}</span>
  </div>
  <div class="meta">
    Bundle: ${escapeHtml(release.bundleId)}<br />
    Size: ${escapeHtml(formatBytes(release.ipaSizeBytes))} &middot; Signed: ${escapeHtml(formatDate(release.signedAt))}
  </div>
  <div class="actions">
    <a class="btn btn-primary" href="${escapeHtml(item.installHref)}">Install on iPhone</a>
    <a class="btn btn-secondary" href="${escapeHtml(item.ipaHref)}">IPA</a>
  </div>
</article>`;
}

export function renderAppsPage(
  title: string,
  items: AppDisplayItem[],
  hasAuth: boolean,
): string {
  const latestByApp = new Map<string, AppDisplayItem>();
  const older: AppDisplayItem[] = [];

  for (const item of items) {
    if (!latestByApp.has(item.release.appId)) {
      latestByApp.set(item.release.appId, item);
    } else {
      older.push(item);
    }
  }

  const latestCards = Array.from(latestByApp.values()).map(renderCard).join("\n");
  const olderSection =
    older.length > 0
      ? `<details>
  <summary>Previous builds (${older.length})</summary>
  ${older.map(renderCard).join("\n")}
</details>`
      : "";

  const bodyContent =
    items.length > 0
      ? `${latestCards}\n${olderSection}`
      : `<div class="card"><p class="empty">No signed IPA releases exist yet. Run the GitHub Actions signing workflow first.</p></div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${BASE_STYLES}</style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>${escapeHtml(title)}</h1>
        <p class="sub">Open in Safari on iPhone and tap Install.</p>
      </div>
      ${
        hasAuth
          ? `<form method="POST" action="/logout"><button class="btn btn-ghost" type="submit">Lock</button></form>`
          : ""
      }
    </header>
    ${bodyContent}
  </div>
</body>
</html>`;
}

import type { SignedReleaseInfo } from "./github.ts";

export interface AppDisplayItem {
  release: SignedReleaseInfo;
  installHref: string;
  ipaHref: string;
}

export interface PageContext {
  title: string;
  origin: string;
  repoUrl: string;
  hasAuth: boolean;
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

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sept",
  "Oct",
  "Nov",
  "Dec",
];

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.getUTCDate();
  const month = MONTHS[date.getUTCMonth()] ?? "";
  const year = date.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

function appMonogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, ""))
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }
  return (words[0] ?? name.trim()).slice(0, 2).toUpperCase() || "IP";
}

const FRAMES_SVG = `<svg class="mark" viewBox="0 0 48 48" width="32" height="32" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" d="M24 2.5 42.62 13.25 29.71 34.45M42.62 13.25 42.62 34.75 17.81 34.17M42.62 34.75 24 45.5 12.09 23.72M24 45.5 5.38 34.75 18.29 13.55M5.38 34.75 5.38 13.25 30.19 13.83M5.38 13.25 24 2.5 35.91 24.28"/></svg>`;

const ARROW_OUT_SVG = `<svg class="linkout" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>`;

const FAVICON_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'%3E%3Crect width='48' height='48' rx='8' fill='%23101215'/%3E%3Cpath fill='none' stroke='%23c6bbfa' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round' d='M24 6 40 15.2 29 33.4M40 15.2 40 32.8 18.7 32.3M40 32.8 24 42 13.8 24.2M24 42 8 32.8 19.1 14.6M8 32.8 8 15.2 29.3 15.7M8 15.2 24 6 34.2 23.8'/%3E%3C/svg%3E";

const STYLES = `
:root {
  color-scheme: dark;
  --bg: #101215;
  --surface: #1b1e23;
  --surface-hover: #23272e;
  --text: #f3f5fa;
  --text-muted: #adb5c3;
  --accent: #c6bbfa;
  --line: #7d8698;
  --display: "Anybody", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --sans: "Spline Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  --radius: 4px;
  --target: 44px;
  --ease: 180ms cubic-bezier(0.17, 0.7, 0.2, 1);
  --width: 58rem;
  --gutter: clamp(1rem, 3.5vw, 2.5rem);
}

* { box-sizing: border-box; }

html {
  background: var(--bg);
  scroll-behavior: smooth;
  overflow-x: clip;
}

body {
  display: flex;
  flex-direction: column;
  min-height: 100svh;
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 400 0.9375rem / 1.45 var(--sans);
  letter-spacing: 0.005em;
  overflow-x: clip;
  -webkit-font-smoothing: antialiased;
}

::selection {
  background: var(--text);
  color: var(--bg);
}

a {
  color: inherit;
  text-decoration: none;
}

a:focus-visible,
button:focus-visible,
summary:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.skip {
  position: absolute;
  left: -9999px;
  top: 1rem;
  padding: 0.75rem 1.25rem;
  background: var(--accent);
  color: var(--bg);
  border-radius: var(--radius);
  font-weight: 600;
}

.skip:focus {
  left: 1rem;
  z-index: 20;
}

.wrap {
  width: min(100%, var(--width));
  margin-inline: auto;
  padding-inline: var(--gutter);
}

/* Header */
.mast {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-block: 0.9rem;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
  min-height: var(--target);
  font: 600 1.1rem / 1 var(--display);
  letter-spacing: -0.025em;
}

.brand .mark {
  flex: none;
  color: var(--text);
  transition: transform var(--ease);
}

.brand:hover .mark {
  transform: rotate(-6deg);
}

.mast nav {
  display: flex;
  align-items: center;
  gap: 0.25rem 1.15rem;
  font-size: 0.875rem;
}

.mast nav a {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  min-height: var(--target);
  color: var(--text-muted);
  white-space: nowrap;
  transition: color var(--ease);
}

.mast nav a:hover {
  color: var(--text);
}

.nav-action {
  padding-inline: 0.85rem;
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--text) !important;
  font-weight: 500;
  transition: background-color var(--ease), color var(--ease);
}

.nav-action:hover {
  background: var(--surface-hover);
}

.nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--target);
  padding: 0 0.85rem;
  border: 0;
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
  transition: background-color var(--ease), color var(--ease);
}

.nav-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
}

/* Hero */
main {
  flex: 1;
}

.hero {
  padding-top: 0.65rem;
  padding-bottom: 1.5rem;
}

.hero h1 {
  margin: 0;
  font: 600 clamp(1.6rem, 3.6vw, 2.5rem) / 1.12 var(--display);
  letter-spacing: -0.035em;
  text-wrap: balance;
}

.framed {
  position: relative;
  display: inline-block;
  padding: 0.06em 0.22em 0.04em;
  color: var(--text);
}

.framed::before,
.framed::after {
  content: "";
  position: absolute;
  width: 0.32em;
  height: 0.32em;
  border-color: var(--accent);
  border-style: solid;
  pointer-events: none;
}

.framed::before {
  top: 0;
  left: 0;
  border-width: 2px 0 0 2px;
}

.framed::after {
  right: 0;
  bottom: 0;
  border-width: 0 2px 2px 0;
}

.hero p {
  margin: 0.6rem 0 0;
  max-width: 58ch;
  color: var(--text-muted);
  font-size: 0.9375rem;
  line-height: 1.5;
}

/* Surface band for builds */
.band {
  background: var(--surface);
  padding-block: 1.5rem;
}

.band-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.25rem 1rem;
  margin-bottom: 0.85rem;
}

.band-head h2 {
  margin: 0;
  font: 600 clamp(1.2rem, 1.05rem + 0.6vw, 1.5rem) / 1.2 var(--display);
  letter-spacing: -0.025em;
}

.band-summary {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.875rem;
}

.app-list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.app-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem 1.25rem;
  padding: 0.8rem 0.85rem;
  border-radius: var(--radius);
  transition: background-color var(--ease);
}

.app-row:hover {
  background: var(--surface-hover);
}

.app-info {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  min-width: 0;
}

.app-icon {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--text);
  font: 600 0.95rem / 1 var(--display);
  letter-spacing: -0.03em;
}

.app-icon::before,
.app-icon::after {
  content: "";
  position: absolute;
  width: 6px;
  height: 6px;
  border-color: var(--accent);
  border-style: solid;
  opacity: 0.55;
  transition: opacity var(--ease);
}

.app-icon::before {
  top: 3px;
  left: 3px;
  border-width: 1.5px 0 0 1.5px;
}

.app-icon::after {
  right: 3px;
  bottom: 3px;
  border-width: 0 1.5px 1.5px 0;
}

.app-row:hover .app-icon::before,
.app-row:hover .app-icon::after {
  opacity: 1;
}

.app-text {
  min-width: 0;
}

.app-name {
  margin: 0;
  font: 600 1.125rem / 1.2 var(--display);
  letter-spacing: -0.02em;
}

.app-meta {
  margin: 0.2rem 0 0;
  color: var(--text-muted);
  font-size: 0.875rem;
  line-height: 1.4;
}

.app-bundle {
  margin: 0.1rem 0 0;
  color: var(--text-muted);
  font: 400 0.78rem / 1.35 var(--mono);
  letter-spacing: 0;
  word-break: break-all;
  opacity: 0.8;
}

.app-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  min-height: var(--target);
  padding: 0 1.1rem;
  border: 0;
  border-radius: var(--radius);
  background: var(--accent);
  color: var(--bg);
  font: 600 0.9rem / 1 var(--sans);
  cursor: pointer;
  white-space: nowrap;
  transition: opacity var(--ease), transform var(--ease);
}

.action:hover {
  opacity: 0.92;
}

.action:active {
  transform: translateY(1px);
}

.secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--target);
  padding: 0 0.7rem;
  border-radius: var(--radius);
  color: var(--text);
  font-size: 0.875rem;
  text-decoration: underline;
  text-decoration-color: var(--line);
  text-underline-offset: 4px;
  white-space: nowrap;
  transition: background-color var(--ease), text-decoration-color var(--ease);
}

.secondary:hover {
  background: var(--bg);
  text-decoration-color: var(--text);
}

/* Previous builds disclosure */
.older {
  margin-top: 0.9rem;
}

.older summary {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  min-height: var(--target);
  color: var(--text-muted);
  font-size: 0.875rem;
  cursor: pointer;
  list-style: none;
}

.older summary::-webkit-details-marker {
  display: none;
}

.older summary::before {
  content: "+";
  display: inline-grid;
  place-items: center;
  width: 1.2rem;
  height: 1.2rem;
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--accent);
  font: 600 0.9rem / 1 var(--mono);
}

.older[open] summary::before {
  content: "−";
}

.older .app-list {
  margin-top: 0.4rem;
}

/* Compact feed bar */
.details-section {
  padding-top: 1.25rem;
  padding-bottom: 0.5rem;
}

.note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  background: var(--surface);
  border-radius: var(--radius);
  padding: 0.85rem 1rem;
}

.note-copy {
  min-width: 0;
}

.note h2 {
  margin: 0;
  font: 600 0.95rem / 1.25 var(--display);
  letter-spacing: -0.02em;
}

.note p {
  margin: 0.15rem 0 0;
  color: var(--text-muted);
  font-size: 0.825rem;
}

.feed-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  flex: 1 1 20rem;
  max-width: 100%;
  min-width: 0;
}

.feed-url {
  flex: 1 1 12rem;
  min-width: 0;
  max-width: 100%;
  padding: 0.65rem 0.75rem;
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--text);
  font: 400 0.8125rem / 1.35 var(--mono);
  letter-spacing: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: var(--target);
  padding: 0 0.95rem;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text);
  font: 500 0.875rem / 1 var(--sans);
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--ease), border-color var(--ease);
}

.copy-btn:hover {
  background: var(--bg);
  border-color: var(--text);
}

.empty-state {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.9375rem;
  max-width: 60ch;
}

/* Login view */
.login-shell {
  padding-block: 2rem;
}

.login-box {
  max-width: 26rem;
  background: var(--surface);
  border-radius: var(--radius);
  padding: 1.5rem;
}

.login-box h1 {
  margin: 0;
  font: 600 1.5rem / 1.15 var(--display);
  letter-spacing: -0.025em;
}

.login-box p {
  margin: 0.5rem 0 1.15rem;
  color: var(--text-muted);
  font-size: 0.9rem;
}

.field {
  display: block;
  width: 100%;
  min-height: var(--target);
  padding: 0.65rem 0.85rem;
  margin-bottom: 0.85rem;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--bg);
  color: var(--text);
  font: 400 1rem / 1.4 var(--sans);
}

.field:focus {
  border-color: var(--accent);
}

.error-msg {
  margin: 0 0 0.85rem;
  padding: 0.65rem 0.85rem;
  border-radius: var(--radius);
  background: var(--bg);
  color: #fca5a5;
  font-size: 0.875rem;
}

/* Footer */
.foot {
  padding-block: 1rem 1.35rem;
  color: var(--text-muted);
  font-size: 0.825rem;
}

.foot-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.25rem 1rem;
}

.foot-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0 1rem;
}

.foot a {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  min-height: var(--target);
  color: var(--text-muted);
  transition: color var(--ease);
}

.foot a:hover {
  color: var(--text);
}

@media (max-width: 44rem) {
  .mast {
    padding-block: 0.65rem;
  }

  .brand span {
    font-size: 0.98rem;
  }

  .mast .ext-site {
    display: none;
  }

  .app-row {
    grid-template-columns: 1fr;
    padding: 0.75rem 0.65rem;
    gap: 0.65rem;
  }

  .app-actions {
    width: 100%;
  }

  .app-actions .action {
    flex: 1 1 auto;
  }

  .feed-row {
    flex-basis: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { transition: none !important; }
  .brand:hover .mark { transform: none; }
}
`;

function renderHead(title: string): string {
  return `<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#101215" />
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anybody:wght@600&family=Spline+Sans:wght@400;500;600&display=swap" />
  <title>${escapeHtml(title)}</title>
  <style>${STYLES}</style>
</head>`;
}

function renderHeader(ctx: PageContext): string {
  const host = (() => {
    try {
      return new URL(ctx.origin).host;
    } catch {
      return ctx.title;
    }
  })();

  return `<header class="mast wrap">
  <a class="brand" href="/" aria-label="${escapeHtml(host)}, home">
    ${FRAMES_SVG}
    <span>${escapeHtml(host)}</span>
  </a>
  <nav aria-label="Main">
    <a class="ext-site" href="https://kapadiya.net" target="_blank" rel="noopener">kapadiya.net${ARROW_OUT_SVG}</a>
    <a href="/repo.json">Feed</a>
    <a class="nav-action" href="${escapeHtml(ctx.repoUrl)}" target="_blank" rel="noopener">GitHub${ARROW_OUT_SVG}</a>
    ${
      ctx.hasAuth
        ? `<form method="POST" action="/logout"><button class="nav-btn" type="submit">Lock</button></form>`
        : ""
    }
  </nav>
</header>`;
}

function renderFooter(ctx: PageContext): string {
  return `<footer class="foot">
  <div class="wrap foot-inner">
    <span>Signed automatically with GitHub Actions and served on Cloudflare Workers.</span>
    <div class="foot-links">
      <a href="https://kapadiya.net" target="_blank" rel="noopener">kapadiya.net${ARROW_OUT_SVG}</a>
      <a href="${escapeHtml(ctx.repoUrl)}" target="_blank" rel="noopener">Source${ARROW_OUT_SVG}</a>
      <a href="/repo.json">AltStore feed</a>
    </div>
  </div>
</footer>`;
}

export function renderLoginPage(
  title: string,
  errorMessage?: string,
  ctx?: Partial<PageContext>,
): string {
  const pageCtx: PageContext = {
    title,
    origin: ctx?.origin ?? "https://ipa.kapadiya.net",
    repoUrl: ctx?.repoUrl ?? "https://github.com/vikas5914/ipa-signer",
    hasAuth: false,
  };

  return `<!doctype html>
<html lang="en">
${renderHead(title)}
<body>
  <a class="skip" href="#main-content">Skip to content</a>
  ${renderHeader(pageCtx)}
  <main id="main-content" class="wrap login-shell">
    <div class="login-box">
      <h1>${escapeHtml(title)}</h1>
      <p>Enter your access key to view and install signed iOS builds.</p>
      ${errorMessage ? `<div class="error-msg" role="alert">${escapeHtml(errorMessage)}</div>` : ""}
      <form method="POST" action="/login">
        <label class="skip" for="access-key">Access key</label>
        <input id="access-key" class="field" type="password" name="key" placeholder="Access key" autocomplete="current-password" required autofocus />
        <button class="action" style="width: 100%" type="submit">Unlock</button>
      </form>
    </div>
  </main>
  ${renderFooter(pageCtx)}
</body>
</html>`;
}

function renderAppRow(item: AppDisplayItem): string {
  const { release } = item;
  const metaText = `Version ${release.version}, ${formatBytes(release.ipaSizeBytes)}, signed ${formatDate(release.signedAt)}`;
  return `<li class="app-row">
  <div class="app-info">
    <div class="app-icon" aria-hidden="true">${escapeHtml(appMonogram(release.name))}</div>
    <div class="app-text">
      <h3 class="app-name">${escapeHtml(release.name)}</h3>
      <p class="app-meta">${escapeHtml(metaText)}</p>
      <p class="app-bundle">${escapeHtml(release.bundleId)}</p>
    </div>
  </div>
  <div class="app-actions">
    <a class="action" href="${escapeHtml(item.installHref)}">Install on iPhone</a>
    <a class="secondary" href="${escapeHtml(item.ipaHref)}">Download IPA</a>
  </div>
</li>`;
}

export function renderAppsPage(
  title: string,
  items: AppDisplayItem[],
  hasAuth: boolean,
  ctx?: Partial<PageContext>,
): string {
  const pageCtx: PageContext = {
    title,
    origin: ctx?.origin ?? "https://ipa.kapadiya.net",
    repoUrl: ctx?.repoUrl ?? "https://github.com/vikas5914/ipa-signer",
    hasAuth,
  };

  const latestByApp = new Map<string, AppDisplayItem>();
  const older: AppDisplayItem[] = [];

  for (const item of items) {
    if (!latestByApp.has(item.release.appId)) {
      latestByApp.set(item.release.appId, item);
    } else {
      older.push(item);
    }
  }

  const latestList = Array.from(latestByApp.values());
  const newestDate = latestList[0] ? formatDate(latestList[0].release.signedAt) : null;
  const summaryText =
    latestList.length > 0
      ? `${latestList.length} ${latestList.length === 1 ? "app" : "apps"}${newestDate ? `, updated ${newestDate}` : ""}`
      : "No builds yet";

  const buildsMarkup =
    latestList.length > 0
      ? `<ul class="app-list">
${latestList.map(renderAppRow).join("\n")}
</ul>`
      : `<p class="empty-state">No signed IPA releases exist yet. Run the GitHub Actions signing workflow first.</p>`;

  const olderMarkup =
    older.length > 0
      ? `<details class="older">
  <summary>Previous builds (${older.length})</summary>
  <ul class="app-list">
${older.map(renderAppRow).join("\n")}
  </ul>
</details>`
      : "";

  const feedUrl = `${pageCtx.origin}/repo.json`;

  return `<!doctype html>
<html lang="en">
${renderHead(title)}
<body>
  <a class="skip" href="#main-content">Skip to content</a>
  ${renderHeader(pageCtx)}
  <main id="main-content">
    <section class="hero wrap">
      <h1>Signed iOS builds, <span class="framed">ready to install</span></h1>
      <p>Open in Safari on iPhone, tap Install on iPhone, and accept the iOS prompt.</p>
    </section>

    <section class="band" aria-labelledby="builds-heading">
      <div class="wrap">
        <div class="band-head">
          <h2 id="builds-heading">Available builds</h2>
          <p class="band-summary">${escapeHtml(summaryText)}</p>
        </div>
        ${buildsMarkup}
        ${olderMarkup}
      </div>
    </section>

    <section class="details-section wrap" aria-labelledby="feed-heading">
      <div class="note">
        <div class="note-copy">
          <h2 id="feed-heading">Feather or AltStore feed</h2>
          <p>Add this URL to install from Feather or AltStore.</p>
        </div>
        <div class="feed-row">
          <code class="feed-url" id="feed-url">${escapeHtml(feedUrl)}</code>
          <button class="copy-btn" type="button" data-copy-target="feed-url">Copy URL</button>
        </div>
      </div>
    </section>
  </main>
  ${renderFooter(pageCtx)}
  <script>
    const copyBtn = document.querySelector("[data-copy-target]");
    if (copyBtn && navigator.clipboard) {
      copyBtn.addEventListener("click", async () => {
        const target = document.getElementById(copyBtn.getAttribute("data-copy-target") || "");
        if (!target) return;
        try {
          await navigator.clipboard.writeText(target.textContent || "");
          copyBtn.textContent = "Copied";
          setTimeout(() => { copyBtn.textContent = "Copy URL"; }, 1800);
        } catch {}
      });
    }
  </script>
</body>
</html>`;
}

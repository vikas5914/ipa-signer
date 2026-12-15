# Personal IPA Signer

This project checks for new iOS IPA releases, signs them with `zsign` on GitHub Actions, and serves direct Safari install links (`itms-services://`) through a free Cloudflare Worker.

## How it works

1. A scheduled GitHub Action checks every enabled app in `apps.json`.
2. When a new version appears, the Action downloads the IPA and signs it with your certificate from GitHub Secrets.
3. The Action uploads the signed IPA and a `metadata.json` file to a public GitHub Release.
4. You open your Cloudflare Worker URL in Safari on your iPhone and tap **Install on iPhone**.
5. The Worker serves a valid Apple `manifest.plist` that points iOS directly to the signed IPA on GitHub Releases.

## Fork and CD security

- Neither workflow triggers on `pull_request` or `pull_request_target`.
- Both workflows check `!github.event.repository.fork`, so forks skip signing and deployment automatically.
- Both workflows also verify that required secrets exist before running any build or deploy step.
- Forks on GitHub never receive your repository secrets.

## Setup

### 1. Configure your app in `apps.json`

Add your app entry and set `"enabled": true`. Supported `source.type` values:
- `github-release`: `repo` (`owner/repo`), `assetRegex`, `includePrerelease`
- `altstore-source`: `url`, `bundleIdentifier`
- `direct-url`: `url`, optional `version`

### 2. Upload your certificate zip to GitHub Secrets

Check your dxsign `.zip` locally first:

```bash
bun run prepare-secrets /path/to/certificate.zip
```

Push `CERT_ZIP_BASE64` (and `P12_PASSWORD` if found) to GitHub Secrets:

```bash
bun run prepare-secrets /path/to/certificate.zip --push
```

If your `.p12` password is not inside the zip, set it manually:

```bash
gh secret set P12_PASSWORD
```

### 3. Deploy the Cloudflare Worker

Update `GITHUB_OWNER` and `GITHUB_REPO` in `wrangler.jsonc`, then deploy:

```bash
bun install
bunx wrangler login
bun run deploy
```

No Cloudflare Worker secrets are required for a public repository with public releases.

Optional Worker secrets:
- `ACCESS_KEY`: Adds a password/PIN lock screen in Safari and signs OTA links with HMAC.
- `GITHUB_TOKEN`: Raises the GitHub API rate limit (or allows reading private/draft releases).

### 4. Optional: Automatic Worker CD from GitHub Actions

Set `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_ACCOUNT_ID` if you have multiple accounts) in GitHub Secrets. Pushes to `main` will then test and deploy the Worker automatically.

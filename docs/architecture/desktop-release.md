# Releasing the desktop app

The desktop app is a shell around golemdocs.com ([desktop.md](desktop.md)), so almost every change ships by deploying the website. The installers only need rebuilding when the shell itself changes (Rust code, `tauri.conf.json`, capabilities, icons), and for each numbered release so downloads carry the current version.

## What a release does

`.github/workflows/desktop-release.yml` runs when a `v*` tag is pushed (or by hand from the Actions tab, given an existing tag):

1. **check**: the tag must equal the version in `package.json`, `desktop/src-tauri/tauri.conf.json` and `desktop/src-tauri/Cargo.toml`. If not, nothing is built.
2. **build** on three runners, each running `cargo test` first, then `tauri-action`:
   - macOS: one universal app (Apple silicon and Intel) as a `.dmg`, signed and notarized when the secrets below exist.
   - Windows: NSIS `.exe` and `.msi`, signed with Azure Artifact Signing and checked with `Get-AuthenticodeSignature`. The build fails if the signing keys are missing, for a pushed tag and for a rebuild from `main`; only a test run from the Actions tab on another branch warns and builds unsigned.
   - Linux (Ubuntu 22.04): `.AppImage`, `.deb`, `.rpm`.
3. The installers are attached to a **draft** GitHub Release named for the tag. Nothing is public until the draft is published.

The Tauri command line comes from `npx @tauri-apps/cli@<pinned>` in the workflow (`TAURI_CLI`), not from a workspace dependency; locally `cargo tauri` does the same job.

## Releasing

**The website is deployed last.** The desktop app is the live website inside a shell, so a web deploy reaches every desktop user at once, while a new shell reaches them only as they accept the update. Everything that ships with the site (the app, the home page and its Download section, the marketing copy: one Worker, one deploy) therefore waits until the installers are built, checked and published. The site is the switch.

1. Do the release in [build-and-testing.md](build-and-testing.md): changelog, version bump, commit, tag, push `main` and the tag. The version must be bumped in `tauri.conf.json`, `Cargo.toml` and the `golemdocs-desktop` entry of `Cargo.lock` too, or the check job fails. **Do not deploy the website yet.**
2. Wait for the **Desktop release** run to finish, open the draft release on GitHub, install the `.dmg` on a Mac and open it (no Gatekeeper warning on a signed build), check File › Vault Folder and the menu bar, then publish the draft. On a Mac, `pnpm release ship` does this check itself (`checkMacBuild`): the app's version, signature and hardened runtime, notarization with the ticket stapled, both architectures, and that it starts and keeps running. It does not look at the menus (reading another app's menu bar needs Accessibility access for the terminal); `--by-hand` stops for a person instead.
3. **Publish the installers on the website:** `pnpm publish:desktop` (needs `gh` and `wrangler` signed in). The repository is private, so the GitHub release cannot be linked; the script downloads the draft's installers and uploads them to the files bucket under `downloads/desktop/`, then writes `latest.json` last. See "The download page" below. Publishing the GitHub draft itself is optional. From now on installed apps are offered the new shell.
4. **Deploy the website** (`pnpm --filter @golemdocs/server deploy:prod`). Now the new page, home page and Download section go live.
5. To rebuild a tag without a new version (a failed runner, a secret fixed later): Actions › Desktop release › Run workflow from `main`, with the tag. The draft's files are replaced.

`scripts/release.ts` does the mechanical parts: `pnpm release bump X.Y.Z --commit` sets every version, dates the changelog heading, commits and tags (it never pushes); after pushing the tag, `pnpm release ship` waits for the build, checks the Mac installer (or, off a Mac or with `--by-hand`, stops so a person can), runs `publish:desktop`, deploys the website, and checks that the site serves the new downloads and build. It refuses unless `HEAD` is the tag and the checkout is clean, because the website is built from the checkout: commits made after tagging would otherwise go live unreleased. It also refuses, before waiting or publishing anything, when `server/wrangler.local.json` does not fill the Cloudflare ids a production deploy needs (`missingForProduction` in `scripts/wrangler-config.ts`): that file is git-ignored, so a fresh checkout or worktree of the tag has none, and the deploy would otherwise fail only after the installers were already published.

**Website-only releases.** A release that does not touch `desktop/` needs no new installers, and building them anyway offers every desktop user a Software Update for an app that has not changed. Release it as the website only: `pnpm release bump X.Y.Z --commit --site` sets only the `package.json` versions and the changelog date, and tags `site-vX.Y.Z`, which does not match the workflow's `v*` trigger. It refuses when anything in `desktop/` differs from the last app tag (`vX.Y.Z`), committed or not, except the iOS project (`desktop/src-tauri/gen/apple/`): no installer carries it, and the iOS build rewrites its `Info.plist` (version, link scheme), which would otherwise block every website-only release until the next app release. After `git push origin main site-vX.Y.Z`, `pnpm release ship` sees the `site-` tag, skips steps 2 and 3, deploys the website and checks that its build changed. Desktop users then get the new page as everyone does, through the reload note. The app's own version files stay at the last app release until the next one sets them all again, so the page's version can be ahead of the shell's; that is expected (see below). A website-only release that changes only the marketing site skips the full e2e run (AGENTS.md, "Changelog").

### The page and the shell are different versions

Even in that order the page and the shell are never the same version for everyone: a person who answers Later to the update, or whose app is closed, keeps the old shell while the site moves on. Two rules keep that harmless:

- **The page works with the previous shell.** A command the shell has gained is called through `desktop/bridge.ts`, which treats a "command not found" rejection (`isMissingCommand`) as a shell that is too old: an optional step is skipped (`vault_check`), and a feature says to update the app (`ShellTooOldError`). Add new calls the same way, with a test in `client/test/bridge.test.ts`. Never let a missing command surface as an error about the person's files.
- **The shell changes only by adding.** A release never removes or renames a command, or changes what one takes or returns, so a page older than its shell also keeps working.

### One message per update

The page asks for a reload when `/build.json` names a newer site (`ui/updateNotice.ts`). In the desktop app the same note, on the same check, also asks the shell whether `updater.json` names a newer shell (`updateToOffer` in `buildCheck.ts`): if so it says Restart to update, since restarting loads the current site anyway; otherwise Reload. So there is only ever one message, and it comes at the same times for both. With the order above, the site changes after the shell is on offer, so a person on the old shell is offered the restart, and a person already on the new shell only the reload.

## One-time setup: Apple signing and notarization

Needs a paid Apple Developer account. Seven secrets go into the repository's **Settings › Secrets and variables › Actions**:

| Secret | What |
| --- | --- |
| `APPLE_CERTIFICATE` | the **Developer ID Application** certificate with its private key, exported from Keychain Access as a `.p12`, then base64 encoded: `base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | the password chosen when exporting the `.p12` |
| `APPLE_SIGNING_IDENTITY` | the certificate's full name, for example `Developer ID Application: Your Name (TEAMID)` (`security find-identity -v -p codesigning` lists it) |
| `APPLE_ID` | the Apple ID email used for notarization |
| `APPLE_PASSWORD` | an **app-specific password** for that Apple ID (appleid.apple.com › Sign-In and Security › App-Specific Passwords), not the account password |
| `APPLE_TEAM_ID` | the 10-character team id (developer.apple.com › Membership details) |
| `TAURI_SIGNING_PRIVATE_KEY` | the update signing key, the contents of `~/.tauri/golemdocs-updater.key` (see "Updating the shell"); the build refuses to run without it |

The Apple rows are for the Mac build; the last one is for every platform. A *Developer ID Application* certificate is the right one for distribution outside the App Store; create it in developer.apple.com › Certificates if there is none. Missing any secret does not fail the build: the Mac job logs a warning (`Mac signing`) and produces an unsigned app.

Tauri signs with the hardened runtime and then submits the app to Apple's notary service and staples the ticket; the notarization wait is part of the job (typically a few minutes).

## One-time setup: Windows signing

Windows code-signing keys must live in hardware, so CI signs through Azure Artifact Signing, where Microsoft holds the key. Tauri's `bundle.windows.signCommand` runs `artifact-signing-cli` on the app and the installers; the workflow writes that setting into `tauri.windows.conf.json` during the Windows build, so a local build stays unsigned. The signing account and certificate profile are shared with satchel.email, so the two apps show the same publisher: **David Figatner**, the identity validated on the profile (the Mac build reads YOPEY YOPEY LLC). The certificate's details also show the city. Publishing under the company would take an identity validation for it and a new certificate profile, then a change to `AZURE_ARTIFACT_SIGNING_CERTIFICATE_PROFILE`.

| Name | Kind | What |
| --- | --- | --- |
| `AZURE_TENANT_ID` | secret | Microsoft Entra ID › Overview › Tenant ID |
| `AZURE_CLIENT_ID` | secret | the Application (client) ID of the app registration `satchel-signing-ci` |
| `AZURE_CLIENT_SECRET` | secret | a client secret of that app, named `golemdocs-ci`. **It expires**, and tagged releases then fail at signing: make a new one and set this secret again. Satchel has its own secret on the same app |
| `AZURE_ARTIFACT_SIGNING_ENDPOINT` | variable | the signing account's regional endpoint |
| `AZURE_ARTIFACT_SIGNING_ACCOUNT` | variable | the signing account's name |
| `AZURE_ARTIFACT_SIGNING_CERTIFICATE_PROFILE` | variable | the certificate profile's name |

The app registration needs the **Artifact Signing Certificate Profile Signer** role on the signing account. To try a change without releasing, run the workflow from the Actions tab on the branch, with an existing tag: it only replaces that tag's draft files, and nothing reaches the website until `pnpm publish:desktop`.

Update signatures are separate: they use the Tauri update key, so signing the installers does not affect installed apps' updates.

## Updating the shell

The page updates itself (it is the website), so only the shell, the Rust code and `tauri.conf.json`, needs this. `tauri-plugin-updater` does it, driven from the page through two commands of ours (`desktop/src-tauri/src/update.rs`: `update_check`, `update_install`), so the page never names a URL or a file.

```
 app opens (+10 s), then with the site's check (every 10 min, on coming to the front, back online)
   --> UpdateNotice.check --> updateToOffer --> UpdateService.check --> update_check --> GET /api/downloads/updater.json
   newer version --> the update toast (ui/updateNotice.ts): Restart to update / × for Later (4 hours for that version, per device: `golem.updateSnooze`)
   Help › Check for Updates … --> Software Update dialog (ui/updateDialog.ts), always answers
   Restart to update --> update_install: download, verify the signature against the public key in tauri.conf.json, replace the app, restart
```

- **The update key** is a minisign key pair, separate from the Apple certificate. The public half is `plugins.updater.pubkey` in `tauri.conf.json`; the private half signs every release's update files (CI secret `TAURI_SIGNING_PRIVATE_KEY`). **Keep a backup of the private key (a password manager, not the repository): an installed app only accepts updates signed by the key it shipped with, so losing the key means every installed copy has to be reinstalled by hand.** It was made with `npx @tauri-apps/cli signer generate -w ~/.tauri/golemdocs-updater.key -p ""` (no password, so there is no second secret; `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` is read if one is ever set).
- **What CI builds**: `src-tauri/tauri.release.conf.json` turns on `bundle.createUpdaterArtifacts` for CI only (a local `cargo tauri build` has no key). That adds a `.app.tar.gz` for the Mac (universal, so it serves both Macs), and a `.sig` file beside it and beside the Windows `-setup.exe` and the Linux `.AppImage`.
- **What publishing does** (`pnpm publish:desktop`): uploads the update files (the Mac one under a versioned name, because a name never changes its bytes once served) and writes `updater.json`: `{ version, notes (that version's changelog section), pub_date, platforms: { darwin-aarch64, darwin-x86_64, windows-x86_64, linux-x86_64: { signature, url } } }`, with each url on golemdocs.com/api/downloads. It refuses a release whose update files are unsigned or missing a platform.
- **Only builds that carry the plugin and this key can update.** Installers from before the plugin, and any build made with another key, never see updates. The first release that carries it must be installed by hand.
- **Nothing is installed unasked**, unless the person asked for it once: the app restarts only after the person chooses Restart to update (on the toast) or Update and Restart (in the dialog), and the vault sync and unsaved edits are not specially waited for (the page saves as it goes, but a restart in the middle of typing can lose the last seconds), so the note and the dialog say it will restart; both save what is open first (`installAppUpdate` in `main.ts`).
- **Updating by itself** (Tools › Options › Update automatically: off, or after 5, 15, 30 or 60 minutes without activity; a synced setting, `golem.autoUpdate`, offered only in the desktop app). `desktop/autoUpdate.ts` looks every minute (`autoUpdateTick`): once no key, click, pointer move or wheel has come for the chosen time and nothing is in flight (unsaved or saving, an upload waiting or going, a vault sync running, audio or video playing or recording, a modal dialog open, an encrypted session unlocked, which a reload would lock), it puts in what is waiting. A new shell (`UpdateService.offer`, from the note's last check) is installed and the app restarts; otherwise a site that serves another build (`isOutOfDate`) is reloaded through `reloadForUpdate`. Both save first, and the document opens again where it was. Typed text not sent yet (a comment draft, a field with text in it) also counts as in flight. A new shell's download can take a while and its restart can't be stopped, so meanwhile the update note says it is installing and every edit is saved at once (`appInstalling`); a second look never starts another update while one is going. It waits at least 30 minutes between two updates of its own (`AUTO_UPDATE_GAP_MS`, per device), so one that doesn't take can't loop. A browser tab is never reloaded on its own.
- **Not covered by automated tests**: the plugin and the restart need a real signed build. Which update is offered (`updateToOffer`), when the app updates by itself (`autoUpdate.ts`) and the manifest format (`updaterManifest`) are.

## The download page

golemdocs.com/download redirects to the site's **Download** page, `/home/download` (`client/home/pages/download.html`, strings `download.*` in every `client/home/locales/*.json`). It reads `GET /api/downloads` and shows the installer for the visitor's computer first, then the rest under *Other downloads*; before the first publish it says the app is not ready.

- **Serving** (`server/src/downloads.ts`): public, no sign-in. `GET /api/downloads` is `latest.json` (`{ version, date, files: [{ name, platform, size }] }`); `GET /api/downloads/<file>` streams the installer from R2 as an attachment, cached for a year (a name never changes its bytes). File names are restricted to `[A-Za-z0-9._+-]`, so nothing outside `downloads/desktop/` can be read, and `latest.json` is never served as a file.
- **Publishing** (`scripts/publish-desktop.ts`, `pnpm publish:desktop [vX.Y.Z] [--dry-run]`): refuses a release that lacks a Mac, a Windows or a Linux installer, or that has a file of another version; uploads the installers, then the manifest, so the page never lists a version whose files are not all there. Only the Worker needs deploying once for the route; later releases are just this script (no website deploy).
- **Windows note**: the page tells Windows visitors how to get past SmartScreen (`download.noteWindows`). A new signature can still warn until it has built up reputation, so remove the note (key, template element, JS) in every language once a signed installer has been seen to run without a warning on a real Windows machine.

## Not done yet

- **Linux/Windows window chrome**: the window uses an overlay title bar and the menus in the page; the native menu bar is Mac-only. Check both on real machines before announcing them.

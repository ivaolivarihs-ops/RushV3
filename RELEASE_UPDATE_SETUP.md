# RUSH Automated GitHub Releases & In-App Android Updates Setup

This guide explains the one-time setup required to enable automated release builds from your private source repository (`ivaolivarihs-ops/RushV3`) to your public update distribution repository (`ivaolivarihs-ops/RUSH-Updates`).

---

## 1. Create the Public Distribution Repository
1. On GitHub, create a **public** empty repository named **`RUSH-Updates`** under `ivaolivarihs-ops` (`https://github.com/ivaolivarihs-ops/RUSH-Updates`).
2. Initialize it with a default `main` branch (for example, check **Add a README file** on creation).
3. **Never** place source code or keystore files in `RUSH-Updates`. It stores only:
   - GitHub Releases (`vX.Y.Z`) containing the signed universal `RUSH-vX.Y.Z.apk`
   - `update.json` at the root of `main`
   - `CHECKSUMS.txt` at the root of `main`

---

## 2. Generate a Persistent Release Signing Keystore
Every Android update must be signed with the **same persistent release key** so Android upgrades RUSH cleanly without uninstalling or wiping decks, flashcards, notes, or FSRS history.

Run locally with JDK `keytool`:
```bash
keytool -genkeypair \
  -v \
  -keystore rush-release.jks \
  -alias rushrelease \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

Encode the keystore to Base64 (single line):
- **Linux / macOS:** `base64 -w 0 rush-release.jks` (macOS: `base64 -i rush-release.jks | tr -d '\n'`)
- **Windows PowerShell:** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("rush-release.jks"))`

> **Important:** Back up `rush-release.jks` offline (e.g., encrypted password manager). Do **not** commit it to Git.

---

## 3. Create `RUSH_RELEASE_TOKEN` (Fine-Grained Personal Access Token)
1. Go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Set **Repository access → Only select repositories → `ivaolivarihs-ops/RUSH-Updates`**.
3. Grant **Repository permissions**:
   - **Contents:** Read and write (used to create GitHub Releases, upload APKs, and push `update.json` / `CHECKSUMS.txt`)
4. Copy the generated token. It is never embedded into the APK and never printed in workflow logs.

---

## 4. Add GitHub Secrets to `ivaolivarihs-ops/RushV3`
In your private `RushV3` repository, open **Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret Name | Value |
|---|---|
| `RUSH_RELEASE_TOKEN` | Fine-grained PAT scoped to `ivaolivarihs-ops/RUSH-Updates` |
| `RUSH_KEYSTORE_BASE64` | Single-line Base64 output of `rush-release.jks` |
| `RUSH_KEYSTORE_PASSWORD` | Keystore password |
| `RUSH_KEY_ALIAS` | Key alias (e.g. `rushrelease`) |
| `RUSH_KEY_PASSWORD` | Key password |
| `RUSH_EXPECTED_CERT_SHA1` *(optional)* | Permanent colon-separated `SHA-1` (`AA:BB:...`) to hard-lock CI so a mismatched keystore can never ship |

---

## 5. Permanent Google Drive OAuth SHA-1 Consistency
Both **Build RUSH Android APK** (`build-android-apk.yml`) and **Release RUSH Android APK** (`android-release.yml`) automatically sign with your persistent `RUSH_KEYSTORE_BASE64` keystore whenever the 4 keystore secrets above are configured.

1. Read your keystore's permanent SHA-1 fingerprint once (either locally or from the GitHub Actions run summary):
   ```bash
   keytool -list -v -keystore rush-release.jks -alias rushrelease | grep SHA1
   ```
2. Register that **single** `SHA-1` fingerprint once in your Google Cloud Console Android OAuth client (`com.rush.flashcards`) for Google Drive auto-sync.
3. Every future update — both debug CI artifacts and published release APKs — keeps the **exact same SHA-1 and SHA-256** automatically.
4. `Release RUSH Android APK` also records `signingCertSha1` and `signingCertSha256` inside `update.json` and automatically **aborts** any build whose certificate differs from the previously published release or from `RUSH_EXPECTED_CERT_SHA1`, so Google Drive OAuth never breaks across updates.

---

## 6. How Automated Versioning Works
- On push to `main` (when Android sources or `.github/workflows/android-release.yml` change, unless commit message contains `[skip release]`) or via manual **Actions → Release RUSH Android APK → Run workflow**:
  1. Reads the currently published `update.json` in `RUSH-Updates`.
  2. Sets `versionCode = max(publishedVersionCode, baseVersionCode) + 1` (guaranteed monotonic increase).
  3. Increments the patch component of `versionName` (`X.Y.Z` → `X.Y.(Z+1)`), unless manually overridden in `workflow_dispatch`.
  4. Rejects duplicate tags or any manual `versionCode <= publishedVersionCode`.
  5. Runs `:app:testDebugUnitTest`, builds & signs a **single universal R8-shrunk release APK** (`isMinifyEnabled = true`, `isShrinkResources = true`), verifies signature + certificate SHA-1/SHA-256 consistency + package ID + `versionCode`, uploads the APK to the GitHub Release first, verifies the download URL returns HTTP 200, and updates `update.json` last.

---

## 7. First-Time Migration Note
If your device currently has an older **debug-signed** APK installed, Android requires one final manual uninstall/reinstall when switching to the **persistent keystore-signed** APK (because Android enforces matching signing certificates across upgrades). Export a `.rush` backup or sync Google Drive beforehand, install the new persistently signed APK, and all future updates through **Settings → App Updates** (as well as Google Drive auto-sync) will stay verified and upgrade seamlessly in-place with all data preserved.

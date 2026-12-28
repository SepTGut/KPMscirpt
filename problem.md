# Production Readiness & Problem Report — KPM Line Feeding Tracking System

- **Audit Date:** 2026-12-22
- **Repository:** `d:\MyCode\PKL\KPM&LineFeeding_scirpt` (Branch: `beta0`)
- **Status:** 🔴 **Not Ready for Full Production**
  - **Sheet-native GAS (`⚡ Menu KPM`):** Operational for internal spreadsheet use.
  - **Web Portal / Driver APK / Live Radar / QR Handover:** Blocked until deployment, URL alignment, security hardening, and repo cleanup are completed.

---

## Verified Local Checks (Passing as of 2026-12-22)

- `npm test` — **PASS**:
  - `check:gas`: 17/17 `.gs` valid, 8/8 `.html` valid, `appsscript.json` valid (`V8`, `Asia/Jakarta`), 25 unique base filenames.
  - `test:search:all`: 22 + 8 + 6 + 10 tests passed.
  - `test:search:scope`: 8 tests passed.
  - `test:router`: 10 tests passed.
  - `test:kpmmonitor`: 5 tests passed.
  - `test:rowfilter`: 18 tests passed.
  - `test:fixformat`: 4 tests passed (`scripts/tests/test_fix_format.mjs`).
  - `test:weburl`: 7 tests passed.
- `node scripts/tests/test_batch_departure.mjs` — **PASS**.
- `node scripts/tests/test_recipient_flow.mjs` — **PASS** (`0 failed test(s)`).
- `node scripts/tools/deep_scan.mjs` — **PASS** (17/17 checks).

---

## Critical / Blockers

### 1. Web Portal Decommissioned (`HTTP 404`)
- **Location:** `docs/REHOST_WEB.md:3-5, 129-141`, `apps/gas/WebConfig.gs:48`, `apps/gas/Auth.gs:113`
- **Problem:** `https://lnfd.vercel.app` has been taken offline (`HTTP 404` since `2026-12-04`).
- **Impact:**
  - Admin Monitoring & Live Fleet Radar portal is unreachable.
  - Driver Android APK login and status submissions fail.
  - Recipient QR handover (`/r/:shortId`, `/kpm/confirm`) and Checker gate verification (`/s/:shortId`) fail.
  - ID card QR login and QR codes printed on physical KPM documents point to a dead site.
- **Remediation:**
  1. Rehost `apps/web` to Vercel (`linefeeding` project) or Docker (`apps/web/server.mjs`), verifying `GET /` returns `200` and `GET /api?action=getRecipients` returns JSON (not an HTML Google login redirect).
  2. If rehosting on a different domain, set Apps Script Property `WEB_APP_BASE_URL` (or run `setWebAppBaseUrl('https://your-domain')` in `apps/gas/WebConfig.gs`) before printing new KPMs or QR cards.

### 2. Firebase RTDB URL Mismatch (GAS vs Web/Mobile)
- **Locations:**
  - GAS default (`linefeedingdb-...`): `apps/gas/WebConfig.gs:7` (used by `apps/gas/Gps.gs:13` and `apps/gas/ShortLink.gs:65, 119, 155`)
  - Web & Mobile defaults (`linefeedingdbt-...`, extra `t`): `apps/web/src/services/trackingService.js:8`, `apps/web/src/components/LiveTrackingMap.vue:142`, `apps/mobile/src/services/trackingService.js:8`
- **Problem:** Unless overridden via Script Properties (`FIREBASE_DB_URL`) and `localStorage`, GAS writes short links / reads tracking from `linefeedingdb-default-rtdb`, while the Web portal and Driver APK read/write GPS data to `linefeedingdbt-default-rtdb`.
- **Impact:** Live Fleet Radar, GPS cleanup on arrival, and Firebase short-link lookups split across two different RTDB URLs.
- **Remediation:**
  1. Confirm which Firebase Realtime Database project is the real production instance.
  2. Unify the URL across `apps/gas/WebConfig.gs`, `apps/web/src/services/trackingService.js`, `apps/web/src/components/LiveTrackingMap.vue`, and `apps/mobile/src/services/trackingService.js` (and Script Property `FIREBASE_DB_URL`).
  3. Re-test live GPS streaming (`npm run test:gps`) and `/r/...` / `/s/...` short links end-to-end.

---

## High / Security

### 3. Open Firebase RTDB Security Rules
- **Location:** `database.rules.json:5-12`
- **Problem:**
  - `active_tracking` allows public reads (`".read": true`) and public writes (`".write": true`).
  - The `.validate` rule only checks `newData.child('_writeKey').val().length > 10` (no cryptographic validation or Firebase Auth check) and permits `newData.val() == null` (allowing any unauthenticated party to wipe active fleet nodes).
- **Impact:** Anyone knowing the Firebase DB URL can read live fleet GPS coordinates or overwrite/delete active deliveries.
- **Remediation:** Require authenticated/validated writes (e.g., Firebase Auth or server-signed tokens via proxy/Cloud Functions), restrict unauthenticated reads on `active_tracking`, and remove unauthenticated deletion (`newData.val() == null`).

### 4. Hardcoded Secrets & Release Keystore Tracked in Git
- **Locations:**
  - `apps/gas/Auth.gs:97` (`ST_SECRET_MASTER_TOKEN` hardcoded in GAS source)
  - `apps/web/api/index.js:36-37, 61-62` (`DEFAULT_ADMIN_TOKEN`, `DEFAULT_DRIVER_TOKEN` fallback defaults)
  - `apps/web/server.mjs:13-14, 17-18` (`DEFAULT_ADMIN_TOKEN`, `DEFAULT_DRIVER_TOKEN` fallback defaults)
  - `apps/mobile/src/services/api.js:11, 23` (`DEFAULT_DRIVER_TOKEN` bundled into client JS/APK, contradicting the security comment on lines 5–6)
  - `apps/mobile/kpm-release.keystore` (tracked in Git per `git ls-files "*keystore*"`)
- **Impact:** Any viewer of the repository or unpacked APK can extract master/admin/driver tokens and the Android release signing keystore.
- **Remediation:**
  1. Remove hardcoded fallback tokens from `apps/web/api/index.js`, `apps/web/server.mjs`, `apps/mobile/src/services/api.js`, and `apps/gas/Auth.gs`; fail closed if `ADMIN_TOKEN` / `DRIVER_TOKEN` env vars or Script Properties are missing.
  2. Rotate `ADMIN_TOKEN`, `DRIVER_TOKEN`, and the master token in GAS Script Properties and Vercel/Docker env vars.
  3. Untrack `apps/mobile/kpm-release.keystore` from Git (`git rm --cached`), add `*.keystore` / `*.jks` to `.gitignore`, and store signing keys in a secure secret store / CI secrets (re-key if the repo was ever public).

---

## Medium / Operational

### 5. Windows Build Failure Caused by `&` in Folder Name
- **Location:** Root workspace path `d:\MyCode\PKL\KPM&LineFeeding_scirpt` (`package.json:9-10`)
- **Problem:** Running `npm run build:web` on Windows fails under `cmd.exe` (`'LineFeeding_scirpt\apps\web\node_modules\.bin\' is not recognized` / `Cannot find module 'D:\MyCode\PKL\vite\bin\vite.js'`) because `&` is interpreted as a command separator.
- **Remediation:** Rename the workspace folder without `&` (e.g., `KPM_LineFeeding_script`), or temporarily build via `node node_modules/vite/bin/vite.js build` inside `apps/web` (`docs/REHOST_WEB.md:158`).

### 6. Large Uncommitted Monorepo Refactor & Pending Updates on `beta0`
- **Location:** `git status -sb` on `beta0`
- **Problem:** 50+ files are moved, modified, or untracked (`gas/` -> `apps/gas/`, `scripts/` split into `tests/`, `bench/`, `gas/`, `tools/`, presentation assets moved to `presentation/`, edited `apps/gas/About.gs`, `apps/gas/AboutDialog.html`, `apps/gas/Auth.gs`, `apps/gas/Code.gs`, `apps/gas/FixFormat.gs`, `apps/gas/PrintKPM.html`, `apps/gas/TutorialDialog.html`, `apps/web/src/components/LoginScreen.vue`, `apps/web/src/stores/auth.js`, untracked `docs/SYSTEM_FLOW_DIAGRAMS.md`, `scripts/tests/test_batch_departure.mjs`, and `scripts/bench/fixtures/`).
- **Remediation:**
  1. Review all staged/unstaged changes (especially `apps/gas/Auth.gs`, `apps/gas/FixFormat.gs`, and `apps/web/src/stores/auth.js`).
  2. Commit cleanly on `beta0` (and sync to `main` when ready).
  3. Run `npm run gas:push` so `scripts/gas/seal_integrity.mjs` updates the SHA-256 seal and `clasp push --force` syncs `apps/gas/` to Apps Script.
  4. Build and verify both `apps/web` and `apps/mobile`.

---

## Production Go-Live Checklist

- [ ] Fix Firebase RTDB URL mismatch across GAS, Web, and Mobile.
- [ ] Harden `database.rules.json` and deploy updated rules to Firebase.
- [ ] Remove hardcoded tokens & `kpm-release.keystore` from Git; rotate all tokens in GAS Script Properties and hosting env vars.
- [ ] Commit `beta0` reorganization, run `npm test`, and run `npm run gas:push` (+ `clasp deploy` if updating production GAS version).
- [ ] Rehost `apps/web` (Vercel or Docker), verify `/api?action=getRecipients` returns JSON, and update `WEB_APP_BASE_URL` if domain changed.
- [ ] Rebuild and test the Driver APK (`apps/mobile`) against the production endpoints.

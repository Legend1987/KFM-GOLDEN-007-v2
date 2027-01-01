# Changelog

All notable changes to this project will be documented in this file.

## [v0.1] - 2027-01-01 — DIAMOND 0.1

* Blue wizard hat icon
* App name: DIAMOND
* Auto-retry on CLIENT ABORTED (no-client/no-observer) — one silent reload

## [v2.0.0] - 2026-12-30 — NOVA v1.0

### Architecture — Reviewed against HEN-Launcher, MaxHEN, AIO-Studio, BluPoint, Kraken
* **Exploit/HEN separation** [مؤكد]: WebKit exploit runs first, handoff sends payload to elfldr separately.
* **No port probing for readiness**: elfldr existence at 9021 is NOT used as proof of jailbreak or HEN_READY.
* **Handoff protection**: `attempt_id` + `handoff_count` guard prevents duplicate handoff on reload.
* **Reload → RECOVERY only**: Any reload after handoff enters WAIT_EXTERNAL_HEN. No re-exploit, no re-handoff.
* **Sequential script loading**: Exploit chain in dependency order, not `Promise.all`.

### Discovered — PS5 System (classified)
* `autoload.txt` at `/data/ps5_autoloader/autoload.txt` [مؤكد — string in binary]
* `handle_browser_app()` at vaddr 0x0ffb [مؤكد — NOP'd]
* `SceNKWebProcess` [مؤكد — string in binary]
* `return_home_after_success()` [غير مثبت — in ps5-payload-manager source ONLY, NOT in our autoload.elf]
* elfldr HTTP `127.0.0.1:9021/?uri=` [مؤكد — used by probe757]
* `/dev/klog` readable from userland [تجريبي — requires sandbox escape]
* Userland API (file I/O, dlsym, load_prx) [تجريبي — UNSTAGED in build]
* MaxHEN lifecycle: bootstrapper → util → daemon → ShellUI → WebUI [مرجع هندسي]
* HEN-Launcher delays: !20000 → !10000/!5000 [مرجع هندسي]
* BluPoint browserless via DHCPv6 RCE [مرجع هندسي — different path]

### Core Execution Path Diff (DIAMOND vs NOVA)

| Phase | DIAMOND | NOVA | Delta | Status |
|-------|---------|------|-------|--------|
| Script loading | `Promise.all()` parallel | Sequential `for` + HTML preload | Unknown | [غير مقاسة] |
| Handoff delay | 500ms fixed | 200ms default | -300ms config | [غير مقاسة] |
| waitForElfldr | opt-in probe | Optional diagnostic fallback (`?readypoll=1` / `?safe=1`); not evidence of HEN_READY | Behavioral | [مؤكد] |
| Handoff guard | sessionStorage only | `handoff_count` + `attempt_id` | Correctness fix | [مؤكد] |
| Reload behavior | "protected" block | RECOVERY -> WAIT_EXTERNAL_HEN | Behavioral change | [مؤكد] |
| Call order | state_write timing unclear | state_write BEFORE go() (CI verifies code order only; runtime persistence during crash/reload is [غير مثبت]) | Correctness fix | [مؤكد — code order] |

**Timing: [غير مقاسة]**
* Handoff delay 200ms vs 500ms is a configuration difference, NOT a measured improvement.
* Sequential vs parallel script loading: untested whether preload compensates.
* NOVA does NOT claim timing improvement until PS5 runtime A/B with:
  - Multiple runs on same device, same conditions
  - Median, worst-case, failure rate per profile
  - Handoff success verification (no P12FD_* errors, HEN activates)
* Until measured, all timing deltas are classified [غير مقاسة].

### Startup/Resume Analysis [تجريبي]

**What NOVA's lifecycle diagnostics measure (browser-side):**
* `pagehide` / `visibilitychange` / `beforeunload` / `pageshow` timestamps
* Phase at time of event, gap since last lifecycle event
* Stored in `localStorage.nova_last_lifecycle` for cross-session analysis

**What would need native support (beyond JavaScript):**
* Auto-startup after reboot: requires launch hook in PS5 service config [غير مثبت]
* Rest Mode resume: requires daemon process (like MaxHEN's daemon.elf) [تجريبي]
* Persistent jailbreak: requires kernel persistence (no known method on 14.00) [غير مثبت]
* Service registration: requires `/data/MaxHEN/config.ini` style config [مرجع هندسي من MaxHEN]

**Classification:** Lifecycle diagnostics collect data for future analysis. Converting this into actual startup/resume behavior requires native ELF development with PS5 SDK access, which is outside the browser-based exploit scope.

### Debug-Staging Analysis [تجريبي]

**Current state:** The installer creates an offline app via AppCache. Debug-staging could theoretically:
* Write a modified `autoload.txt` with different payload delays [تجريبي]
* Stage a debug payload alongside the production chain [تجريبي]
* All changes require modifying `src/main.c` (C installer code), not JavaScript

**Classification:** Debug-staging cannot be executed automatically at startup/resume from the browser layer alone. It requires native installer changes.

### What NOVA is
NOVA = DIAMOND + lifecycle guards + diagnostics + new UI + profiles.
It is NOT a re-engineering of handoff or native lifecycle. Startup/resume and
debug-staging remain theoretical analysis, not implemented features. NOVA does
not claim to be faster or more reliable than DIAMOND until PS5 runtime A/B.

### Added
* **Timing instrumentation**: Per-phase measurement code in browser [مؤكد]. Runtime timing results [غير متاحة حتى اختبار PS5].
* **Lifecycle diagnostics**: pagehide/visibilitychange/beforeunload/pageshow with localStorage [مؤكد].
* **Script preloading**: `<link rel="preload">` for chain scripts [مؤكد].
* **Configurable profiles**: `?safe=1` (500ms) vs default (200ms) [مؤكد — code exists; impact [غير مقاسة]].
* **Recovery path**: Reload after handoff enters WAIT_EXTERNAL_HEN [مؤكد].
* **Handoff protection**: `handoff_count` prevents duplicate handoff [مؤكد].
* **waitForElfldr diagnostic fallback**: Optional probe via `?readypoll=1` or `?safe=1`; not used by default and not evidence of HEN_READY [مؤكد].

### Changed
* **Independent identity**: NOVA uses Title ID `NOVA00001` and port `18186`.
* Modern dark UI with blue accent, RTL Arabic, 5-phase timeline.
* Default handoff delay configured at 200ms (vs DIAMOND 500ms) [غير مقاسة — config only].
* `waitForElfldr` retained as optional diagnostic fallback; not used by default and not evidence of HEN_READY.
* Port probing removed from default (fast) path; available only via diagnostic fallback.
* `golden_state_write` call order fixed: writes BEFORE `go()` (CI verifies code order only; runtime persistence during crash/reload is [غير مثبت]).

## [v1.1.0] - 2026-12-30 — AURORA v1.1

### Changed
* **Independent identity**: AURORA now uses its own Title ID (`AURA00001`) and port (`18185`), fully separate from DIAMOND (`DMND00001`/`18184`) and GOLDEN (`GLDN00001`/`18183`).
* **Fixed dead-code HEN polling**: `hen_ready.js` is not staged in the final artifact (`UNSTAGED_FILES` in `build_elnino_page.py`), so `diamond_file_exists()` was never defined at runtime. All prior HEN/FPKG polling was dead code. Replaced with honest status reporting.
* **Lifecycle diagnostics**: Added `pagehide`, `visibilitychange`, `beforeunload`, `pageshow` event listeners with timestamps and `__aurora_set_phase()` tracking for diagnosing PS5 system-level page reloads.
* **Deep analysis report**: `reports/aurora-audit/AURORA_v1.1_DEEP_ANALYSIS.md` — full artifact vs source analysis, call graph, load order, timing, and classified findings ([مؤكد/تجريبي/غير مثبت]).

## [v1.0.0] - 2026-12-30 — AURORA v1.0

### Changed
* **ROOT CAUSE FIX**: Removed early `handle_browser_app()` call from `autoload.elf` — the PS5 browser now stays open during the entire HEN/FPKG payload sequence instead of closing before payloads finish.
* Added `tools/apply_aurora_patch.py`: dynamic binary NOP patch that identifies `handle_browser_app()` by string cross-references and removes it from `main()`'s early execution path.
* Added build assertion `check_autoload_call_order()` in `tools/test_elnino_build.py` — fails CI if `handle_browser_app()` is called before `wait_for_elfldr()` in the autoloader binary.
* Added `.github/workflows/build-aurora.yml`: CI workflow for `aurora-v1.0` branch that applies the patch before building.
* Added `AURORA_BUILD` profile in `include/wkali.h` and `Makefile` — uses DIAMOND's port 18184 and title ID DMND00001 for seamless replacement.

## [v3.4.0] - 2026-12-30

### Changed — DIAMOND v1.2
* Restored `show_success()` call after exploit succeeds — user sees "Jailbroken" before handoff starts.
* Integrated `diamond_file_exists()` polling loop: after handoff, polls `/system_tmp/onionhen/ready/bootstrap_done` every 500 ms for 30 s to detect real HEN readiness.
* Added `frame.onload`/`onerror` callbacks to the elfldr handoff iframe — logs and updates stage when elfldr accepts or rejects the payload.
* Added `mark_time()` calls for every KARKEN stage: exploit done, elfldr start, delay elapsed, readypoll done, HEN ready/timeout.
* Fixed state ordering: `golden_run_finish('handoff')` now fires before `go()`, closing the crash-gap where state could remain 'running' after handoff.
* Increased `waitForElfldr()` ready-poll timeout from 750 ms to 2000 ms with early exit on success.
* All changes are additive (logging, polling, UI feedback) — exploit chain, kstuff, bootstrapper and !3000 timing are untouched.

## [v3.3.0] - 2026-12-29

### Changed
* DIAMOND v1.1 keeps the stable KARKEN payloads and adds a lightweight RAPID-inspired live monitor profile.
* Added an optional `?fast=1` 200 ms handoff profile; the default remains the stable 500 ms delay and `?safe=1` is an explicit rollback path.
* Bounded optional elfldr readiness polling to 750 ms so a blocked probe cannot add a multi-second delay.
* Added a distinct DIAMOND prism icon for the homescreen build.

## [v3.2.0] - 2026-12-28

### Changed
* Added a persistent in-page GOLDEN Live Monitor showing WebKit, debug,
  elfldr, kstuff, bootstrapper and HEN handoff states.
* Replaced the default top-level elfldr navigation with a hidden local
  navigation frame so the monitor remains visible while the KARKEN payload
  sequence is handed off. `?topnav=1` remains available as a compatibility
  fallback.
* Strengthened the early-exit guard: a reload after handoff is rendered as a
  protected terminal state and never starts WebKit or KARKEN a second time.
* Added explicit monitor timing and HEN confirmation messaging. The UI does
  not claim HEN is active until the console-side payload confirms it.
* Documented the phase-6 findings: `/system_tmp/onionhen/ready` is a directory
  with `ipc`, `pid`, `boot_session` and `bootstrap.lock`; readiness must be
  treated as a state tree rather than a text file.

## [v1.0.7] - 2026-12-27

### Changed
* Synced the embedded ElNino page with the latest fork optimizations:
  parallel script loading with ordered execution, minified
  `boot.fast.min.js` default boot, inlined boot helpers so `rop.js`,
  `call.js`, `arena.js` and `userland.js` are no longer loaded, and dead
  native diagnostics removed.
* Added detailed phase timing marks and the final `[time] counters:` summary
  (`frStage`, wait/spin calls, probe/beacon counts).
* Kept the v1.0.6-safe wait/yield defaults on every firmware: `wait=1`,
  `copywait=1`, `spin=2`, FontRanges yield/stage delays 10 ms. Faster tuning
  (0/2 ms waits, 3 ms yields) caused `P12FD_UCRED_MISMATCH` /
  `P12FD_PIPE_BUF_FAIL` on 14.42 and intermittent `P12FD_PIPE_FP_BAD` on
  14.23, so it remains available only through URL overrides.
* Autoloader handoff keeps the fixed 500 ms delay by default (explicit
  `?autoloaddelay=`/`?plddelay=` still overrides); elfldr polling is available
  as an opt-in diagnostic with `?readypoll=1` but is not the default on the
  offline AppCache page, where a blocked probe could delay the handoff by 5 s.
* Staged page now embeds only `boot.fast.min.js`; the readable source and
  retired helper modules are excluded from the AppCache page.
* Frontend version bumped to 1.0.7 so WebKit AppCache refreshes the pages.

## [v1.0.6] - 2026-12-26

### Changed
* Compact autoloader UI: rem-based scale clamped to 8-10 px, smaller logo,
  title and credits, tighter page padding and gaps.
* More room for logs: removed the console max-height cap, reduced log font size,
  line height, bottom padding and scrollbar width.
* Installer page redesigned to match the autoloader: black monochrome theme,
  monospace font, compact scale, logo/title/credits header, console-style
  status/progress/log panel and matching repair dialog.
* Install-complete instructions (reboot, open from homescreen, you can close
  this page) are shown in a large bordered banner.
* Frontend version bumped to 1.0.6 so WebKit AppCache refreshes the pages.
* Moved the local cache server to port 18183 to avoid stale PS5-LiteJB
  AppCache entries.

## [v1.0.5] - 2026-12-25

### Changed
* Faster ElNino jailbreak chain: FontRanges redirect yield 80 -> 10 ms
  (`?fryield=`), stage delays 100 -> 10 ms (`?frdelay=`), kernel wait default
  1 ms (`?wait=`) and spin cap 2 ms (`?spin=`).
* Autoload handoff delay reduced from 3000 ms to 500 ms
  (`?autoloaddelay=` / `?plddelay=`).
* Optional live detailed probe/timing logging with `?livedetail=1` (after the
  FontRanges handoff) or `?liveall=1` (from the start); off by default to keep
  the exploit stable.

## [v1.0.4] - 2026-12-25

### Changed
* Switched the embedded payload back to the original Payload Manager v0.6.6
  stock theme (no UI theme overrides).

## [v1.0.3] - 2026-12-25

### Changed
* Switched the embedded payload from Payload Manager NG to the original
  Payload Manager v0.6.6, rebuilt with the PS5 Payload SDK (`dfcd88c`,
  firmware 1.00-14.42) and a minimal monochrome UI.
* Installer asset renamed to `eymenhuda-elninoautoloader.elf`.

## [v1.0.2] - 2026-12-24

### Changed
* Embedded the unified autoloader (Payload Manager NG v0.7.8) in the installer
  and wrote it to `/data/elnino_autoloader/autoload.elf`.
* The cached page now hands the payload to elfldr with a local `file:/` URI;
  the post-jailbreak handoff works fully offline.

## [v1.0.1] - 2026-12-24

### Changed
* Updated `frontend/elnino` with upstream ElNino 14.42 support by BreadJS
  (offsets `14.42.js`, boot/FontRanges `14.40 || 14.42` branches, commits
  `3a15add` and `d5c21ce`).
* Branding: **ElNino eymenhuda's Fork** title, project logo icon, rewritten
  README, installer asset named `eymenhuda-elninoautoloader.elf` and updated
  release notes.

## [v1.0.0] - 2026-12-24

### Added
* Offline ElNino autoloader fork for PS5 firmware 14.00-14.42: the ElNino page
  is embedded in the installer ELF, cached by the PS5 browser (AppCache) and
  installed as a homescreen app (title ID `ELNA00001`, process name `elna.elf`).
* Self-contained ElNino frontend under `frontend/elnino/` with its own
  WebKit/kernel chain, bundled `elfldr.elf`, firmware offsets and calibrations,
  and offline AppCache-safe script loading.
* Automatic payload handoff after a successful chain via elfldr on
  `127.0.0.1:9021`, with `?noautoload=1` / `?autoloaddelay=` / `?autoload=`
  diagnostics.
* Installer page, pointer page and HTTP server firmware gate updated to
  14.00-14.42; GitHub Actions build workflow (`build.yml`).

## [v0.9.0] - 2026-12-07

### Dependencies
* Updated Wobkot to [`728f988`](https://github.com/ufm42/wobkot/tree/728f988)
  - Relapse now works fully offline.
* Updated [ps5-unified-autoloader](https://github.com/itsPLK/ps5-unified-autoloader) to v0.1.8
  - includes bundled [Payload Manager](https://github.com/itsPLK/ps5-payload-manager) v0.6.6
* Updated [ps5-elfldr](https://github.com/itsPLK/ps5-elfldr) to v0.28

### Changed
* Dropped the Poops payload; Wobkot Relapse is the only kernel exploit.

## [v0.8.4] - 2026-11-23

### Dependencies
* Updated Wobkot to [`452046e`](https://github.com/ufm42/wobkot/tree/452046e)
  - Added Relapse support for FW 3.00, 3.10, 3.20, 4.00, 4.02, 4.03, 4.50, and 4.51.

This expands supported firmware to **3.00–13.60**.

## [v0.8.3] - 2026-11-21

### Dependencies
* Updated Wobkot to [`8abe4a9`](https://github.com/ufm42/wobkot/tree/8abe4a9)
  - Updated offsets for FW 5.00, 5.02, 5.10, 5.50, 6.00, 6.02, and 6.50.

## [v0.8.2] - 2026-11-20

* Fixed FW 5.xx being rejected by the Wobkot adapter before exploitation.

### Dependencies
* Updated [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader)
  to commit [`073718c`](https://github.com/itsPLK/ps5-webkit-remote-loader/tree/073718c) (v0.3.1).

## [v0.8.1] - 2026-11-20

### Dependencies
* Updated Wobkot to [`38ad28e`](https://github.com/ufm42/wobkot/tree/38ad28e)
  - Added Relapse support for FW 5.00, 5.02, 5.10, and 5.50.
  - Updated offsets for FW 6.00, 6.02, 13.40, and 13.60.

This expands supported firmware to **5.00–13.60**.

## [v0.8.0] - 2026-11-20

* **Migrated to Wobkot**: Now uses [ufm42's Wobkot](https://github.com/ufm42/wobkot)
  base and Relapse implementation as the preferred exploit,
  with Poops used automatically as the fallback where appropriate.
  This expands supported firmware to **6.00–13.60**.

### Dependencies
* Updated [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader)
  to commit `2c87626`.

## [v0.7.1] - 2026-11-08

* **Fixed Poops stability**: A stability fix for Relapse in v0.7.0 was unintentionally affecting Poops, causing slower runs and more kernel panics.
* **Cleaned up Poops logging**: Poops now shows cleaner, less noisy output.

### Dependencies
* Updated [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader) to v0.2.2

## [v0.7.0] - 2026-11-06

Most of this release is changes in [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader), the shared base this project builds on. Main changes:

* **Switched Relapse to [notmaj0r](https://github.com/notmaj0r)'s [Lua implementation](https://github.com/notmaj0r/remote_lua_loader)**: Adapted to run through the remote loader's new Lua runtime (LuaK1t)
* **Fixed freezes/hangs during loading**: Resolved several causes of the loader hanging or freezing mid-load in the shared exploit runner.
* **Modular AppCache loading**: Replaced the monolithic single-file HTML bundle (with payloads inlined as base64) with a modular architecture staged into AppCache, cutting build artifact sizes substantially (`host.py` ~11.9MB → ~3.7MB, installer `.elf` ~3.9MB → ~2.1MB).
* **Automatic exploit selection**: Automatically selects the best exploit based on firmware version and network status:
  - **FW > 12.00 and FW <= 13.60**: Relapse (Poops does not support > 12.00)
  - **FW == 9.05**: Poops (Relapse does not support 9.05)
  - **Active network connection**: Relapse
  - **Offline (FW <= 12.00)**: Poops (works without active network connection)

### Dependencies
* Updated [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader) to v0.2.0
* Updated [ps5-unified-autoloader](https://github.com/itsPLK/ps5-unified-autoloader) to v0.1.7

## [v0.6.2] - 2026-10-28

- Updated [ps5-unified-autoloader](https://github.com/itsPLK/ps5-unified-autoloader) to v0.1.6
  - includes bundled [Payload Manager](https://github.com/itsPLK/ps5-payload-manager) v0.6.3
- Updated [ps5-elfldr](https://github.com/itsPLK/ps5-elfldr) to v0.27
- Updated [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader) to v0.1.2
  - Added Relapse support for FW 11.40 (credit: [@tidewell](https://github.com/tidewell), [@notmaj0r](https://github.com/notmaj0r))
## [v0.6.1] - 2026-10-08

* **9.05, 11.40 & 11.60**: Added missing offsets to fix Poops support.
  *(Note: Relapse remains unsupported on 9.05 and 11.40)*

## [v0.6.0] - 2026-10-07

### Unified Architecture & Upstream Remote Loader Base
* **Single Shared Base**: WebKit Autoloader is now built on top of [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader), unifying the userland exploit runner, ROP primitives, and payload pipeline across both Poops and Relapse.
* **Developer Iteration & Contributions**: Developers looking to experiment with, test, or improve Poops or Relapse can now do so easily in [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader) by loading payloads over the network (port 9027). Any improvements made in that repo can be contributed upstream to directly benefit both projects.

### Dropped umtx2 (FW <= 5.50)
* **Dropped Legacy umtx2 Support**: Support for firmwares 1.00–5.50 via umtx2 has been dropped in this release. That path was not receiving updates and was blocking development and architectural changes.
* **Future Lower Firmware Support**: Support for lower firmwares may be added back in the future if it is added to [ps5-webkit-remote-loader](https://github.com/itsPLK/ps5-webkit-remote-loader). Contributions to bring lower firmware support to the new unified base are welcome!

### Exploit & Stability Improvements
* **Relapse Stability**: Stability and reliability improvements for the Relapse chain.

---
For changelogs of previous releases, see [GitHub Releases](https://github.com/itsPLK/ps5-webkit-autoloader/releases).

## [v2.0.0] - KARKEN profile

* Added the KARKEN HEN profile for firmware 14.00.
* The installer embeds the user-supplied `kstuff` and `bootstrapper` payloads
  and creates an internal autoload sequence: `kstuff`, `!3000`, `bootstrapper`.
* Payload Manager is not started automatically when the KARKEN configuration
  is present.

## [v3.1.0] - Handoff guard and session reliability

* Protects `running`, `handoff` and `complete` states from a WebKit reload.
* Keeps the post-handoff guard for ten minutes and shows an explicit
  “do not reload / press PS” message.
* Preserves the existing KARKEN payload sequence and external HEN confirmation
  boundary; no exploit-stage code or payload binaries were changed.

## [v3.0.0] - Reliability, state machine and live handoff monitor

* Added a single-attempt state machine to prevent duplicate GOLDEN launches
  during browser reloads or repeated home-screen clicks.
* Added a lightweight KARKEN progress monitor with elapsed time and explicit
  distinction between Debug enabled, payload launched and HEN confirmation.
* Added one bounded AppCache wake-up retry to the pointer page.
* Preserved the proven KARKEN order and payload timing; no payload binaries were
  changed.


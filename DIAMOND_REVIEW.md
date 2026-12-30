# DIAMOND v1.1 Engineering Review

## Executive Summary

DIAMOND v1.1 is an 8-commit evolution of GOLDEN v3.2.0 that removes the Live Monitor UI, adds `hen_ready.js` (a kernel-level file-existence check for HEN readiness), introduces `?fast=1` / `?safe=1` mode switches, reduces the elfldr ready-poll timeout from 5000ms to 750ms, and builds as a separate PS5 homescreen app (title ID `DMND00001`, port 18184). A `patch_diamond_autoloader.py` script defers `handle_browser_app()` to the end of the autoloader so WebKit stays open during payload delivery.

The core exploit chain is **unchanged** — FontRanges WebKit exploit, kernel chain, elfldr handoff — which is correct. The main changes target lifecycle management and diagnostics. However, several critical issues remain unresolved.

---

## Comparison: GOLDEN v3.2.0 vs DIAMOND v1.1

| Aspect | GOLDEN v3.2.0 | DIAMOND v1.1 | Verdict |
|--------|--------------|--------------|---------|
| Exploit chain | FontRanges → kernel → elfldr | Identical | [Correct] |
| Live Monitor UI | 6-card grid (WEBKIT → DEBUG → ELFLDR → KSTUFF → BOOTSTRAPPER → HEN) | **Removed entirely** | [Risk: lost visibility] |
| Monitor JS code | `monitor_update()`, `monitor_start_clock()`, `monitor_stop_clock()` (~46 lines) | **Removed** | [Risk: no stage tracking] |
| HEN readiness | None — declares "handoff" after fixed delay | `hen_ready.js` with `diamond_file_exists()` checking `/system_tmp/onionhen/ready/bootstrap_done` | [Good addition, unused] |
| Handoff delay | Fixed 500ms | `?fast=1` → 200ms, default 500ms, `?safe=1` → forces 500ms | [Good flexibility] |
| elfldr ready-poll | 5000ms timeout, opt-in `?readypoll=1` | **750ms timeout**, opt-in unchanged | [Risk: too aggressive] |
| Browser lifecycle | autoloader calls `handle_browser_app()` early → closes WebKit | `patch_diamond_autoloader.py` defers it to end | [Key fix attempt] |
| sessionStorage guard | Present, TTL 120s run / 10min handoff | Identical | [Correct] |
| Title ID | `GLDN00001` | `DMND00001` (via `#ifdef DIAMOND_BUILD`) | [Correct separation] |
| Port | 18183 | 18184 | [Correct: no collision] |
| `show_success()` call | Called after exploit, before handoff | **Removed from post-exploit** | [Problem: no visual feedback] |
| frame.onload/onerror | Updates monitor cards | **Empty callback** | [Problem: no error handling] |
| Build system | Single GOLDEN build | Makefile `APP_BRAND=DIAMOND`, separate CI workflow | [Good] |

---

## Strengths

| # | Strength | Evidence | Classification |
|---|----------|----------|----------------|
| 1 | `hen_ready.js` — kernel-level HEN detection via `/system_tmp/onionhen/ready/bootstrap_done` file existence check | [hen_ready.js:1-16] | [Confirmed from code] |
| 2 | `patch_diamond_autoloader.py` — defers `handle_browser_app()` to after all payloads, addressing the WebKit early-close problem | [patch_diamond_autoloader.py:1-28] | [Confirmed from code, needs PS5 test] |
| 3 | Separate build identity (`DMND00001`, port 18184) — DIAMOND and GOLDEN can coexist on the same PS5 | [wkali.h `#ifdef DIAMOND_BUILD`] | [Confirmed from code] |
| 4 | `?fast=1` / `?safe=1` mode switches — user can trade speed vs reliability | [main.js delay calculation] | [Confirmed from code] |
| 5 | Removed the 46-line monitor code that did DOM updates during the heap-sensitive exploit phase | [diff: -46 lines monitor functions] | [Confirmed from code] |
| 6 | `sessionStorage` guard prevents duplicate exploit runs within a browser session | [main.js `golden_run_begin()`] | [Confirmed from code, inherited from GOLDEN] |
| 7 | `embed_binary.py` — xxd-free binary embedding for cross-platform builds | [embed_binary.py:1-16] | [Confirmed from code] |

---

## Weaknesses & Risks

| # | Weakness | File:Line | Severity | Classification |
|---|----------|-----------|----------|----------------|
| 1 | **`hen_ready.js` is loaded but never called** — `diamond_file_exists()` is defined but no code in `main.js` invokes it after handoff | hen_ready.js, main.js | Critical | [Confirmed from code] |
| 2 | **`show_success()` removed from post-exploit flow** — after exploit succeeds, no visual feedback before handoff begins | main.js:229 (diff) | High | [Confirmed from code] |
| 3 | **Empty `frame.onload` callback** — when elfldr iframe loads, nothing happens (no logging, no stage update, no error detection) | main.js handoff_frame() | High | [Confirmed from code] |
| 4 | **No timing instrumentation** — `mark_time()` calls exist for script loading but NOT for handoff stages (elfldr, kstuff, bootstrapper, HEN) | main.js | Medium | [Confirmed from code] |
| 5 | **750ms ready-poll timeout may be too short** — if elfldr needs >750ms to initialize after kernel exploit, the poll returns `ok=false` and handoff proceeds anyway (no-op) | main.js `waitForElfldr(750)` | Medium | [Inference, needs PS5 test] |
| 6 | **`golden_run_finish('handoff')` called AFTER `go()`** — the handoff state is recorded after the iframe/navigation fires, so a crash between go() and finish() leaves state as 'running' | main.js setTimeout callback | Low-Medium | [Confirmed from code] |
| 7 | **No `@defer_home` implementation in main.js** — the concept is mentioned in the brief but `main.js` has no parameter or logic for it. It exists only in `patch_diamond_autoloader.py` (C-side) | main.js, patch_diamond_autoloader.py | Info | [Confirmed from code] |
| 8 | **Monitor removal loses runtime diagnostics** — the monitor was the only visual indicator of which stage the payload chain reached; console log is the only remaining channel | main.js, index.html, styles.css | Medium | [Confirmed from code] |

---

## Problem Analysis

### Problem 1: WebKit Early Close
**Root cause** [Confirmed from code]: The standard `ps5-unified-autoloader` calls `handle_browser_app()` at the start of its `main()` — this sends the PS5 browser to Home, terminating WebKit and all JS execution, before kstuff/bootstrapper have finished.

**DIAMOND fix attempt**: `patch_diamond_autoloader.py` moves `handle_browser_app()` to after the payload loop completes. This is **architecturally correct** but:
- The patch is applied at build time to vendored C source
- The patch's string-matching is fragile (depends on exact whitespace)
- **No timeout protection**: if a payload hangs, `handle_browser_app()` never fires

**Status**: Fix direction is correct, implementation needs hardening.

### Problem 2: False "Autoload complete"
**Root cause** [Confirmed from code]: After the fixed delay (500ms or 200ms), `go()` fires the iframe navigation to elfldr and immediately calls `golden_run_finish('handoff')`. This marks "handoff complete" before:
- elfldr has accepted the request
- kstuff has started
- bootstrapper has launched
- HEN has activated

**DIAMOND status**: Problem **not solved**. `hen_ready.js` exists with the right approach but is never called.

### Problem 3: No Reliable HEN_READY Signal
**Root cause**: The browser-side JS has no way to know when console-side payloads finish. GOLDEN used `monitor_update('hen', ...)` which was cosmetic only. DIAMOND adds `diamond_file_exists()` which checks `/system_tmp/onionhen/ready/bootstrap_done` via kernel syscall — this is the **correct approach** but needs:
- A polling loop after handoff
- UI update when file appears
- Timeout if file never appears

**Status**: Foundation built (`hen_ready.js`), integration missing.

### Problem 4: Timing Data
**Root cause**: No `mark_time()` calls for the payload stages. Only script loading and exploit phases are timed.

**Status**: Not addressed in DIAMOND v1.1.

### Problem 5: elfldr Hang Risk
**Root cause** [Inference]: elfldr's `recv(MSG_WAITALL)` has no timeout. If the hidden iframe connection is interrupted mid-transfer, elfldr blocks indefinitely. This is a **C-side issue** in elfldr itself.

**Status**: Cannot be fixed from JS side. The `waitForElfldr()` probe only checks if elfldr is listening, not if it completes the transfer. This is a known limitation.

### Problem 6: Reload Protection
**Root cause**: `sessionStorage` guard works for same-session reloads. GOLDEN also had server-side ACTIVE flag in `host.js` for the PC-based setup. The autoloader (offline) relies solely on `sessionStorage`.

**Status**: Adequately handled for the autoloader use case. `sessionStorage` clears on reboot (new session), which is the desired behavior.

---

## Files & Functions Reference

| File | Function/Section | Role | Modified in DIAMOND |
|------|-----------------|------|-------------------|
| `frontend/elnino/src/main.js` | `main()` | Exploit orchestrator, handoff | Yes — removed monitor, added fast/safe |
| `frontend/elnino/src/main.js` | `golden_run_begin/finish()` | Session guard | No |
| `frontend/elnino/src/main.js` | `golden_stage()` | Progress tracking | Yes — removed monitor calls |
| `frontend/elnino/src/main.js` | `show_success()` | Post-exploit UI | Yes — removed monitor call |
| `frontend/elnino/src/main.js` | `handoff_frame()` | iframe to elfldr | Yes — emptied callbacks |
| `frontend/elnino/src/hen_ready.js` | `diamond_file_exists()` | Kernel-level file check | **New file** |
| `frontend/elnino/index.html` | Live monitor section | 6-card UI | **Removed** |
| `frontend/elnino/styles.css` | `.live-monitor` etc | Monitor styling | **Removed** |
| `tools/patch_diamond_autoloader.py` | Main | Defers browser close | **New file** |
| `tools/embed_binary.py` | Main | xxd replacement | **New file** |
| `include/wkali.h` | `#ifdef DIAMOND_BUILD` | Build identity | Yes |
| `Makefile` | `APP_BRAND` conditional | Build switch | Yes |
| `tools/build_elnino_page.py` | `--brand` arg | Branding injection | Yes |
| `tools/gen_version.py` | Placeholder expansion | DIAMOND port/titleId | Yes |

---

## Priority-Ordered Fixes for DIAMOND v1.2

| Priority | Fix | Risk | Expected Gain | Classification |
|----------|-----|------|---------------|----------------|
| **P0** | Restore `show_success()` call after exploit succeeds | None | User sees jailbreak confirmed | [Safe, implement now] |
| **P1** | Add `frame.onload` logging + stage update in `handoff_frame()` | None | Know when elfldr accepted request | [Safe, implement now] |
| **P2** | Integrate `diamond_file_exists()` polling loop after handoff | Low | Real HEN_READY signal | [Safe, implement now] |
| **P3** | Add `mark_time()` calls for every KARKEN stage | None | Timing data for all stages | [Safe, implement now] |
| **P4** | Reorder `golden_run_finish()` before `go()` to prevent state gap | None | Correct state on crash | [Safe, implement now] |
| **P5** | Add lightweight inline status strip (replaces removed monitor) | None | Visual stage feedback without heavy DOM | [Safe, implement now] |
| **P6** | Increase `waitForElfldr()` timeout from 750ms to 2000ms with early exit | Low | Better elfldr detection | [Safe, implement now] |
| **P7** | Add `?defer_home=1` JS-side parameter to control autoloader browser-close behavior | Low | User control over WebKit lifetime | [Safe, needs PS5 test] |

---

## DIAMOND v1.2 Specification

### Changes from v1.1:
1. **Restore post-exploit success feedback** — call `show_success()` after chain returns ok
2. **Implement HEN readiness polling** — after handoff, poll `diamond_file_exists('/system_tmp/onionhen/ready/bootstrap_done')` every 500ms for up to 30 seconds
3. **Add timing instrumentation** — `mark_time()` at every KARKEN stage transition
4. **Add handoff frame callbacks** — log + stage update on iframe load/error
5. **Fix state ordering** — `golden_run_finish('handoff')` before `go()`
6. **Add lightweight status line** — single-line text strip showing current stage (not the heavy 6-card grid)
7. **Adjust ready-poll timeout** — 2000ms with early-exit on success
8. **Keep all KARKEN/kstuff/bootstrapper/!3000 unchanged**

### Not changing:
- Exploit chain (FontRanges, kernel, offsets)
- kstuff payloads or timing
- bootstrapper sequence
- !3000 delay
- elfldr C code (no probing on port 9021)

---

## PS5 FW 14.00 Test Plan

| Test | What to verify | Pass criteria |
|------|---------------|---------------|
| 1. Basic exploit | Chain completes, "Jailbroken" shown | `show_success()` visible, `mark_time('main: chain returned')` logged |
| 2. Handoff timing | Measure exploit→elfldr→kstuff→bootstrapper→HEN | All `mark_time()` values logged in console |
| 3. HEN detection | `diamond_file_exists()` finds bootstrap_done | Status changes from "Waiting for HEN" to "HEN Ready" |
| 4. Fast mode | `?fast=1` uses 200ms delay | Handoff starts 300ms earlier, no regression |
| 5. Safe mode | `?safe=1` forces 500ms, disables ready-poll | Identical to GOLDEN v3.2.0 behavior |
| 6. Reload protection | Reload page after handoff | "Payload handoff already sent" shown, no re-exploit |
| 7. WebKit lifetime | Browser stays open during payload delivery | No "Home" navigation until all payloads complete |
| 8. FPKG check | After HEN ready, check if FPKG installs work | FPKG installation succeeds from Package Installer |
| 9. Reboot cycle | Reboot PS5, reopen DIAMOND app | Fresh exploit run (sessionStorage cleared), no stale state |
| 10. Coexistence | GOLDEN and DIAMOND both installed | Both apps visible on Home, no port collision |

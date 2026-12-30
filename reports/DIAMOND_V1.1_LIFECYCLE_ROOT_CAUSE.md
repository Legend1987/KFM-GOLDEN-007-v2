# DIAMOND v1.1 lifecycle/reopen root-cause analysis

## Conclusion

The project has two distinct close paths:

1. The old early-close path was `autoload.elf -> handle_browser_app() ->
   sceShellUIUtilLaunchByUri(pshomeui:navigateToHome...)`. The audited payload
   was patched in commit `6f7761f`; the call is no longer in the pre-elfldr
   path.
2. The remaining report — the app page closing after HEN/FPKG and appearing
   again — cannot be attributed to a project navigation from the available
   source/binaries. The v1.1 page has only one intentional top-level navigation
   (`?topnav=1`); the normal handoff is a hidden iframe to `127.0.0.1:9021`.

The bootstrapper contains ShellUI-related notifications such as
`notify.app.reload_scenes` and `notify.vsh.background.reload_requested`, but no
`pshomeui:navigateToHome` string. This proves ShellUI interaction, not a direct
browser navigation. A PS5 trace is required to identify whether the close is a
ShellUI/system lifecycle event or a bootstrapper side effect.

## How the new build distinguishes the cases

`frontend/elnino/src/main.js` now records:

- `visibilitychange` — foreground/background transition only;
- `pagehide` — document hidden or unloaded, with `persisted`;
- `beforeunload` — teardown/navigation signal;
- `pageshow` — page shown, with `persisted`;
- `startup` — new script/document startup;
- `handoff-guard` — return suppressed because handoff was already recorded.

The durable marker is `localStorage['diamond-v1.1-handoff']`, with a five-minute
TTL. It is written only after `go()` successfully starts either the iframe
handoff or `?topnav=1` navigation. The session state distinguishes
`handoff_scheduled` from `handoff_dispatched`. On startup or a bfcache
`pageshow`, a dispatched marker returns before `main()` can start the exploit or
handoff and shows only `Payload handoff already sent` and `Waiting for external
HEN/FPKG confirmation`.

Interpretation on PS5:

- `pageshow persisted=true` without a new `startup`: same document restored
  from bfcache.
- `startup` after `pagehide/beforeunload`, with the handoff marker present:
  new document/WebKit context; the guard must prevent a second exploit.
- `beforeunload`/`pagehide` immediately after the bootstrapper log and no
  project `topnav=1`: likely external ShellUI/system/payload lifecycle; the
  new page should show the dispatched-handoff state and remain inert; it must
  not claim that HEN/FPKG itself has completed.

## Rollback

The previous independently buildable state is commit `6f7761f` on branch
`diamond-v1.1-audit-fix`. The lifecycle guard is commit `1831f1f` on branch
`diamond-v1.1-lifecycle-guard`.

## Verification

Local checks passed:

- `python tools/test_lifecycle_guard.py`
- `python tools/test_elnino_build.py`
- `node tools/test_installer.js`

PS5 runtime verification remains required for ShellUI/Toolbox behavior,
event ordering, and proof of whether the returning page is a new WebKit
context or a bfcache restore.

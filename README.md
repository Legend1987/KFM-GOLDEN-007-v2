# GOLDEN v3 — KARKEN HEN Edition

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-support%20my%20work-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/eymenhuda)

An offline homescreen installer for PS5 firmware **14.00 - 14.42**, combining:

- **[ElNino](https://github.com/BreadJS/elnino)** - [eymenhuda's fork](https://github.com/eymenhuda/elnino) as the WebKit + kernel exploit chain, and
- **[ps5-webkit-autoloader](https://github.com/itsPLK/ps5-webkit-autoloader)** as the installer / AppCache framing.

The ElNino page is embedded inside the installer ELF, cached by the PS5 browser (AppCache), and installed on the homescreen as **GOLDEN**. Launching the app runs the chain from the local cache - **no PC, DNS or web server required after installation**.

After the kernel chain succeeds and elfldr is listening on `127.0.0.1:9021`, the page hands off to the bundled **ps5-unified-autoloader** payload. v3.2 keeps the GOLDEN Live Monitor visible during that local handoff and installs a KARKEN profile that loads `kstuff`, waits 3000 ms, and loads the KARKEN bootstrapper. Payload Manager is not started automatically.

## Download

The v3 release artifact is `golden-v3-karken.elf`. It is built from this
repository and contains the KARKEN 14.00 profile.

## Features

- **Firmware 14.00 - 14.42** support (14.00, 14.10, 14.20, 14.22, 14.23, 14.40 and 14.42 offsets/calibrations bundled).
- **Fully offline chain**: the ElNino page is embedded in the installer, verified by AppCache, and served from the local cache afterwards. Cache-busting query strings and the remote `breadjs.github.io` fallback were removed so offline loading always hits the cache.
- **Faster boot**: the chain scripts load in parallel with ordered execution, the minified `boot.fast.min.js` bundle is embedded instead of the full source, unused helper modules are no longer loaded, and the waits use the proven v1.0.6-safe defaults (`wait=1`, `copywait=1`, `spin=2`, FontRanges yield/stage 10 ms); faster values remain opt-in through URL overrides.
- **Homescreen app** named **GOLDEN**, with title ID `GLDN00001`.
- **KARKEN HEN profile**: embeds the 14.00 `kstuff` and bootstrapper payloads and creates `/data/ps5_autoloader/autoload.txt` with the exact legacy order.
- **No automatic Payload Manager**: because the KARKEN configuration exists, the autoloader loads the two listed payloads instead of falling back to Payload Manager.
- **Live Monitor and early exit**: the page shows each handoff stage and refuses to restart a protected run after a browser reload. The default handoff uses a hidden local navigation frame so the page does not disappear before the KARKEN sequence begins; `?topnav=1` restores the legacy top-level navigation if a WebKit build needs it.
- **HEN state model**: the console-side `onionHEN` state is a directory tree (`ready/`, `ipc/`, `pid/`, `boot_session`, `bootstrap.lock`), not a text file. GOLDEN reports the handoff and waits for console-side confirmation instead of inventing a false browser-only HEN status.
- **v3.1 run safety**: running, handoff and complete states are protected from duplicate launches for the active session; a post-handoff reload shows a clear “do not reload / press PS” guard.
- **v3 live monitor**: the cached page shows elapsed time and separates exploit, Debug, elfldr handoff and payload-launch states. It does not claim HEN completion without external confirmation.
- **Atomic payload install**: ELF files and manifests are written through temporary files and renamed into place, avoiding partial payloads after an interrupted install.
- **Self-contained installer**: exposes the cached page over `127.0.0.1:18183`, serves `/install` and shuts down after installing.
- **Diagnostics without required parameters**: sensible defaults work out of the box; optional URL switches are listed below.
- **No Wobkot / Relapse dependency**: only the lean ElNino page files are staged into the installer.

## Install (on the PS5)

While the console is already jailbroken (Payload Manager / elfldr running):

1. Send `golden-v3-karken.elf` to the PS5 via elfldr or Payload Manager.
2. The browser opens and caches the GOLDEN page; the **GOLDEN** app is added to the homescreen and the installer exits by itself.
3. Reboot the PS5 once.
4. Launch **GOLDEN** from the homescreen. The kernel chain runs automatically, then KARKEN loads in the order `kstuff → 3000 ms → bootstrapper`.

If an exploit attempt fails, fully power-cycle the PS5 (standby/restart is not enough) before trying again.

## KARKEN payload profile

The installer embeds `payloads/autoload.elf` and writes it to `/data/golden/autoload.elf`. It also writes the KARKEN payloads to `/data/golden/karken/` and creates `/data/ps5_autoloader/autoload.txt` containing:

```
/data/golden/karken/kstuff-14.00.elf
!3000
/data/golden/karken/bootstrapper-14.00.elf
```

After the ElNino chain succeeds, the page hands that local file to elfldr:

```
http://127.0.0.1:9021/?uri=file:/data/golden/autoload.elf
```

The payload finds `/data/ps5_autoloader/autoload.txt`:

- **File found** - listed payloads are loaded (same format as upstream unified-autoloader; `@sync` and `!<ms>` delays supported).
- **No file** - the embedded Payload Manager is the fallback, but v2 creates the file so this fallback is not used during normal KARKEN startup.

The ElNino chain and the final payload handoff both work without internet access.

### Diagnostics (optional URL switches)

Append to the app's library URL (or to the ElNino page URL when testing in a browser). Defaults work without any parameters.

| Parameter | Default | Effect |
| :-------- | :-----: | :----- |
| `?noautoload=1` or `?nopld=1` | off | Stop after the jailbreak, stay on the result page |
| `?autoloaddelay=<ms>` or `?plddelay=<ms>` | `500` | Wait before handing off to elfldr (0-60000) |
| `?readypoll=1` | off | Opt-in diagnostic: poll `127.0.0.1:9021` before the handoff instead of the fixed delay |
| `?probe9021=1` | off | Diagnostic: probe elfldr after the chain and log the result |
| `?autoload=<url>` | `file:/data/golden/autoload.elf` | Override the autoloader payload ELF URL |
| `?livedetail=1` | off | Stream detailed probe/timing logs after the heap-sensitive FontRanges phase |
| `?liveall=1` | off | Stream detailed logs from the very start (may affect exploit stability) |
| `?timing=0` | on | Silence the `[time]` phase summary |
| `?fryield=<ms>` / `?frdelay=<ms>` | `10` / `10` | FontRanges redirect yield / stage delay (0-500) |
| `?wait=<ms>` / `?copywait=<ms>` / `?spin=<ms>` / `?gpuwait=<ms>` | `1` / `1` / `2` / `1000` | Kernel wait default, GPU-copy wait safety floor, spin cap and GPU DMA wait |

ElNino's own timing/tuning switches are also documented in the [ElNino fork README](https://github.com/eymenhuda/elnino#url-options-fork-additions).

## What changed from upstream ps5-webkit-autoloader

- **v1.0.7:** synced with the latest ElNino fork optimizations: parallel ordered script loading, minified `boot.fast.min.js` default boot (only the minified boot is embedded in the installer), inlined boot helpers with retired `rop.js`/`call.js`/`arena.js`/`userland.js` loads removed, detailed phase timing marks and `[time]` counters, the proven v1.0.6-safe wait/yield defaults kept (`wait=1`, `copywait=1`, `spin=2`, FontRanges yield/stage `10 ms`; faster values remain opt-in via URL overrides after `P12FD_PIPE_FP_BAD`/`P12FD_UCRED_MISMATCH` showed the 0/2 ms and 3 ms tuning was unstable), and opt-in elfldr ready-poll diagnostic (`?readypoll=1`; the fixed 500 ms handoff delay remains the default for the offline AppCache app); frontend version bumped to 1.0.7.
- **v1.0.6:** compact autoloader UI (smaller rem-based scale, smaller logo/title/credits, tighter padding) and a log panel that fills the screen; installer page restyled to match (black monochrome theme, monospace font, console-style status/log panel and repair dialog); install-complete instructions highlighted in a bordered banner; frontend version bumped so AppCache refreshes.
- **v1.0.5:** faster ElNino jailbreak (tighter kernel/FontRanges waits, URL-tunable timing), opt-in live probe/timing logging (`?livedetail=1`), and 500 ms elfldr handoff delay.
- **v1.0.4:** switched the embedded payload back to the original **Payload Manager v0.6.6** stock theme (no UI theme overrides).
- **v1.0.3:** switched the embedded payload from Payload Manager NG to the original **Payload Manager v0.6.6**, rebuilt with the PS5 Payload SDK (`dfcd88c`, firmware 1.00-14.42) and a minimal monochrome UI.
- **v1.0.2 (upstream history):** embedded the unified autoloader and installed it to internal storage; the page now uses `file:/` handoff, fully offline.
- **v1.0.1:** updated `frontend/elnino` with upstream ElNino 14.42 support by BreadJS (offsets `14.42.js`, boot/FontRanges `14.40 || 14.42` branches, commits `3a15add` and `d5c21ce`).
- **v1.0.0:** replaced the Wobkot/Relapse `frontend/autoloader` page with the self-contained **ElNino** frontend under `frontend/elnino/` (own WebKit/kernel chain, bundled `elfldr.elf`, offsets/calibrations for 14.00-14.42), renamed the app to **ElNino eymenhuda's Fork** (title ID `ELNA00001`, process name `elna.elf`), rewrote the installer page and pointer page for 14.00-14.42, and added the offline fallback-free ElNino page casing (fixed AppCache paths, no cache-busting query strings).
- Installer port moved from 18181 to `18183` to avoid a stale PS5-LiteJB AppCache; earlier builds used 18182.

## Repository layout

```
frontend/elnino/            Embedded ElNino page (index.html, styles.css, logo, src/, elfldr.elf)
frontend/installer-page/    Browser installer page served by the installer ELF
frontend/pointer/           Homescreen app entry page (firmware check + cache marker check)
payloads/autoload.elf       Bundled ps5-unified-autoloader; Payload Manager remains only as fallback
payloads/karken/*.elf       User-supplied KARKEN 14.00 payload pair, embedded by the installer
payloads/*.js               Upstream legacy payload helpers (not used by the ElNino page)
tools/build_elnino_page.py  Stages the ElNino page into build/autoloader
tools/gen_embedded_autoload.py  Compresses payloads/autoload.elf into embedded_autoload.[ch]
tools/gen_file_registry.py  Builds the compressed file registry embedded in the installer
tools/gen_version.py        Version header + assets/param.json (app title from param.json.template)
src/                        Installer C sources (HTTP server + embedded payload writer)
include/                    Headers (wkali.h, installer_config.h, generated registry/version)
assets/                     param.json.template, committed icon0.png / icon.ico (from project-logo.png)
.github/workflows/build.yml Docker SDK build + release upload
```

## Build and tests

No local Docker is required. Every push to `main`, pull request and manual dispatch runs **GitHub Actions - Build ElNino Autoloader**, which:

1. checks out the repository with submodules (`third_party/ps5-webkit-remote-loader` supplies the shared installer helpers and SDK Dockerfile),
2. reads the version from `WKAL_VERSION` in `include/wkali.h` (`golden-v<version>` tag),
3. runs the local test suites (`make test`, Python 3 + Node.js),
4. builds the SDK Docker image (with GitHub Actions layer cache) and runs `make clean all` (`BUILD_TYPE=stable`),
5. uploads `installer.elf` as a build artifact,
6. on `main`, if the `golden-v<version>` release does not exist yet, publishes `golden-v3-karken.elf` to it with release notes taken from the matching `CHANGELOG.md` section.

Pull requests never publish a release. To publish a new version, bump `WKAL_VERSION`, add a matching `## [v<version>]` section to `CHANGELOG.md` and push to `main`; pushes that do not change the version leave the existing release untouched.

The build can also be started manually from the Actions tab (`workflow_dispatch`).

Local checks (Linux / macOS / WSL or the SDK container; needs Python 3 and Node.js): `make test` (ElNino page staging, firmware data, embedded payload, installer/pointer flows). See [ARCHITECTURE.md](ARCHITECTURE.md) for the architecture and test details.

## Troubleshooting

- **"Unsupported firmware" on the installer page** - the installer only supports 14.00-14.42; update the console or use the appropriate exploit.
- **App not on homescreen after installer exits** - make sure the console was rebooted once after install.
- **Chain failed** - power-cycle the PS5 completely and launch the app again.
- **Jailbreak succeeds but KARKEN does not load** - verify that the installer completed before rebooting and that the console is firmware 14.00. The installer creates `/data/ps5_autoloader/autoload.txt`; no USB or internet connection is required.
- **Stuck on result page** - verify you are not using `?noautoload=1`/`?nopld=1` and that the delay is sufficient (`?autoloaddelay=5000`).

## Support my work

If this autoloader saved you time or helped you out, you can buy me a coffee. It goes toward more testing, hardware time and keeping the project free for everyone.

[Buy Me a Coffee](https://buymeacoffee.com/eymenhuda)

## Credits

- **BreadJS**, **Ascend**, **GK1899** - ElNino
- **eymenhuda** - ElNino fork (speed/timing tuning, autoloader integration) and this autoloader
- **itsPLK** - ps5-webkit-autoloader, ps5-unified-autoloader, ps5-elfldr
- **ufm42, soniciso1, john-tornblom** and contributors - upstream WebKit / Relapse / SDK work
- **sidharthify**, **n13ldo** and ElNino contributors - firmware 14.00 / 14.40 support

## License

GPL-3.0 - see [LICENSE](LICENSE).

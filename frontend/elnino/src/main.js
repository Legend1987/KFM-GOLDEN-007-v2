//#region Errors
window.onerror = function (message, source, line, column, error) {
  let msg = message;

  if (error && error.stack) {
    msg += `\n${error.stack}`;
  } else {
    msg += `\n@${source}:${line}:${column}`;
  }

  logger.error(msg);
  return true;
};

window.onunhandledrejection = function (event) {
  const err = event.reason;

  let msg = err && err.message ? err.message : String(err);

  if (err && err.stack) {
    msg += `\n${err.stack}`;
  }

  logger.error(msg);
};
//#endregion

//#region Loader
const LOAD_TIMEOUT_MS = 15000;

// v3: one browser session owns one exploit attempt. This protects the
// kernel/payload chain from duplicate clicks and reloads without persisting a
// stale lock across a reboot.
const GOLDEN_RUN_KEY = 'golden-v3-karken-run';
const GOLDEN_RUN_TTL_MS = 120000;
// A browser reload can happen after the ELF handoff. Keep the handoff state
// longer than the exploit window so a WebKit reload cannot start the chain a
// second time. This is only browser-session state; it is not a claim that HEN
// is active.
const GOLDEN_HANDOFF_TTL_MS = 10 * 60 * 1000;
const KARKEN_STAGES = {
  start: ['Preparing secure launch', 4],
  exploit: ['WebKit exploit running', 22],
  debug: ['Debug enabled', 45],
  elfldr: ['elfldr handoff ready', 58],
  kstuff: ['kstuff launched', 72],
  bootstrapper: ['AniketosHEN bootstrapper launched', 88],
  verify: ['Waiting for HEN confirmation', 96],
  complete: ['Payload handoff complete', 100],
};
function golden_state_read() {
  try { return JSON.parse(sessionStorage.getItem(GOLDEN_RUN_KEY) || 'null'); } catch (e) { return null; }
}
function golden_state_write(state) {
  try { sessionStorage.setItem(GOLDEN_RUN_KEY, JSON.stringify(state)); } catch (e) {}
}
function golden_run_begin() {
  const previous = golden_state_read();
  const now = Date.now();
  const age = previous && now - (previous.updated || previous.started || 0);
  const protected_status = previous &&
    (previous.status === 'running' || previous.status === 'handoff' || previous.status === 'complete');
  const protected_ttl = previous && previous.status === 'running'
    ? GOLDEN_RUN_TTL_MS
    : GOLDEN_HANDOFF_TTL_MS;
  if (protected_status && age >= 0 && age < protected_ttl) {
    return { duplicate: true, state: previous };
  }
  const state = { id: `${now}-${Math.floor(Math.random() * 10000)}`, status: 'running', stage: 'start', started: now };
  golden_state_write(state);
  return { duplicate: false, state };
}
function golden_stage(stage, detail, silent) {
  const state = golden_state_read() || { started: Date.now() };
  state.stage = stage;
  state.detail = detail || '';
  state.updated = Date.now();
  golden_state_write(state);
  const item = KARKEN_STAGES[stage];
  if (silent) return;
  try {
    const bar = document.getElementById('progress-bar');
    const label = document.getElementById('progress-stage');
    const elapsed = document.getElementById('progress-elapsed');
    const eta = document.getElementById('progress-eta');
    const now = Date.now();
    const started = state.started || now;
    const elapsedMs = now - started;
    if (bar && item) bar.style.width = `${item[1]}%`;
    if (label && item) label.textContent = detail ? `${item[0]} — ${detail}` : item[0];
    if (elapsed) elapsed.textContent = `${(elapsedMs / 1000).toFixed(1)}s`;
    // DIAMOND: estimate remaining time based on stage progress percentage.
    if (eta && item) {
      const pct = item[1] / 100;
      const estTotal = pct > 0 ? elapsedMs / pct : 0;
      const remaining = Math.max(0, estTotal - elapsedMs);
      eta.textContent = remaining > 1000 ? `ETA: ~${Math.round(remaining / 1000)}s` : 'ETA: <1s';
    }
  } catch (e) {}
}
function golden_run_finish(status, detail) {
  const state = golden_state_read() || {};
  state.status = status;
  state.detail = detail || '';
  state.updated = Date.now();
  golden_state_write(state);
}

// DIAMOND: speed preset mirror (same values as boot.fast.js / fontranges-entry.js)
// so the handoff delay can follow the selected mode.
const DIAMOND_MODE = (function () {
  try {
    const q = window.location.search || '';
    const m = /[?&]diamond=(safe|fast|turbo)/.exec(q);
    if (m) return m[1];
    if (/[?&]turbo=1\b/.test(q)) return 'turbo';
    if (/[?&]fast=1\b/.test(q)) return 'fast';
    return 'safe';
  } catch (e) { return 'safe'; }
})();

// Base URL for the rest of the src/ chain. Derived from where main.js itself
// was loaded from, so all dependencies resolve next to the cached page.
const CHAIN_BASE = (function () {
  const self = document.currentScript && document.currentScript.src;
  // Strip the trailing "src/main.js" (and any query string) to get the root
  // that contains the src/ directory.
  const m = self && self.match(/^(.*\/)src\/main\.js(?:\?.*)?$/);
  return m ? m[1] : '';
})();

function load_script(src) {
  if (CHAIN_BASE && src.indexOf('://') === -1) {
    src = CHAIN_BASE + src;
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timeout loading script: ${src}`));
    }, LOAD_TIMEOUT_MS);

    function cleanup() {
      clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      script.remove();
    }

    // Ordered execution even when several scripts are fetched in parallel.
    script.async = false;
    // Keep the URL exactly as written: the offline AppCache manifest keys
    // include the query string, so cache-busting `?v=` URLs would miss it.
    script.src = src;
    script.onload = () => {
      cleanup();
      resolve();
    };
    script.onerror = () => {
      cleanup();
      reject(new Error(`Failed to load script: ${src}`));
    };

    document.head.appendChild(script);
  });
}
//#endregion

//#region Bootstrap
async function main() {
  await load_script('src/core.js');
  logger.init();
  const run = golden_run_begin();
  if (run.duplicate) {
    const detail = run.state.status === 'handoff' || run.state.status === 'complete'
      ? 'Payload handoff already sent — do not reload'
      : 'A previous attempt is still active';
    golden_stage(run.state.stage || 'verify', detail);
    logger.info(`GOLDEN session protected: ${detail}.`);
    show_handoff_guard(detail);
    set_status(run.state.status === 'handoff' || run.state.status === 'complete'
      ? 'HEN handoff complete'
      : 'Already running');
    return;
  }
  golden_stage('start');
  mark_time('load: src/core.js');
  mark_time('main: start');

  version.init();

  await load_script('src/firmware/supported.js');
  mark_time('load: src/firmware/supported.js');

  if (version.console !== 5) throw new Error(`Unsupported console ${version.console}`);

  // Autodetect firmware, show it under the brand, and gate on the supported list.
  const fw_supported =
    typeof SUPPORTED_FIRMWARES !== 'undefined' && SUPPORTED_FIRMWARES.indexOf(FW_VERSION) !== -1;
  show_firmware(FW_VERSION, fw_supported);
  show_diamond_mode();

  if (!fw_supported) {
    const list =
      typeof SUPPORTED_FIRMWARES !== 'undefined' ? SUPPORTED_FIRMWARES.join(', ') : '(none)';
    logger.info(`Firmware ${FW_VERSION} is not supported.`);
    logger.info(`Supported firmwares: ${list}.`);
    set_status('Unsupported firmware');
    return;
  }

  logger.info(`Detected PS5 firmware ${FW_VERSION} - supported.`);
  // Do not touch the DOM during the heap-sensitive exploit phase.
  golden_stage('exploit', null, true);

  // Fetch the independent chain scripts in parallel; script.async=false keeps
  // execution in insertion order so dependencies (offsets -> calibration ->
  // impl -> arw/boot -> fontranges-entry) stay identical. The minified fast
  // boot bundle is the default on the offline page as well.
  const chainScripts = [
    `src/firmware/offsets/${FW_VERSION}.js`,
    `src/firmware/calibration/${FW_VERSION}.js`,
    'src/firmware/impl.js',
    'src/webkit/arw.js',
    'src/native/boot.fast.min.js',
    'src/webkit/fontranges-entry.js',
  ];
  await Promise.all(
    chainScripts.map((src) => load_script(src).then(() => mark_time(`load: ${src}`))),
  );

  if (typeof OFFSETS === 'undefined' || OFFSETS.firmware !== FW_VERSION) {
    throw new Error(`Offsets do not match firmware ${FW_VERSION}`);
  }
  if (OFFSETS.calibrated === false) {
    logger.info(`offsets: placeholder values for ${FW_VERSION}`);
  }
  if (typeof GEOMETRY === 'undefined' || GEOMETRY.firmware !== FW_VERSION) {
    throw new Error(`Calibration does not match firmware ${FW_VERSION}`);
  }
  if (!GEOMETRY.calibrated) {
    logger.info(`geometry: placeholder values for ${FW_VERSION}`);
  }
  // Native helper modules (rop.js, call.js, arena.js, userland.js) are no
  // longer loaded; the handful of boot-path helpers live in src/core.js.
  mark_time('main: scripts loaded');

  const result = await fontranges_main();
  mark_time('main: chain returned');

  if (!result.ok) {
    logger.error(`verdict: ${result.verdict}`);
    golden_run_finish('failed', result.verdict);
    // DIAMOND: Auto-retry on failure (up to 2 attempts) unless ?noretry=1
    const params = new URLSearchParams(window.location.search || '');
    const noRetry = params.get('noretry') === '1';
    let attempts = 0;
    const maxAttempts = 2;
    if (!noRetry) {
      while (!result.ok && attempts < maxAttempts) {
        attempts++;
        logger.info(`DIAMOND auto-retry ${attempts}/${maxAttempts} after failure: ${result.verdict}`);
        await new Promise((r) => setTimeout(r, 2000));
        const retryResult = await fontranges_main();
        mark_time(`main: chain retry ${attempts} returned`);
        if (retryResult.ok) {
          Object.assign(result, retryResult);
          break;
        }
        result.verdict = retryResult.verdict;
      }
    }
    if (!result.ok) {
      logger.error(`verdict (final): ${result.verdict}`);
      golden_run_finish('failed', result.verdict);
      return;
    }
  }

  show_success();
  logger.info(`pid = ${result.verdict}`);
  golden_stage('debug');

  // Chain is done and elfldr is up on 127.0.0.1:9021. Hand it the autoloader
  // payload with a local navigation to elfldr's ?uri endpoint (not XHR: a
  // navigation to http://127.0.0.1 is not mixed-content-blocked, and elfldr's
  // sceHttp fetch then downloads + spawns the ELF itself). The default uses a
  // hidden frame so the GOLDEN page remains visible; ?topnav=1 restores the old
  // top-level navigation if a WebKit build requires it. The payload looks
  // for ps5_autoloader/autoload.txt on USB or /data. v2 installs this file
  // before the app is created, so the normal path is the KARKEN profile.
  try {
    // Diagnostic switches: ?noautoload=1 (or ?nopld=1) skips the handoff and
    // leaves the console on this page; ?autoloaddelay=<ms> (or ?plddelay=<ms>)
    // forces a fixed wait; ?autoload=<url> overrides the payload ELF URL.
    const params = new URLSearchParams(window.location.search || '');
    const probeFetch = (url, timeoutMs) => new Promise((resolve, reject) => {
      let settled = false;
      let controller = null;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(value);
      };
      const timer = setTimeout(() => {
        try { if (controller) controller.abort(); } catch (ignore) {}
        finish(reject, new Error('probe-timeout'));
      }, timeoutMs);
      try {
        if (typeof fetch !== 'function') { finish(reject, new Error('fetch-unavailable')); return; }
        const init = { mode: 'no-cors', cache: 'no-store' };
        if (typeof AbortController === 'function') {
          controller = new AbortController();
          init.signal = controller.signal;
        }
        fetch(url, init).then((response) => finish(resolve, response), (error) => finish(reject, error));
      } catch (e) {
        finish(reject, e);
      }
    });
    const waitForElfldr = async (timeoutMs) => {
      const started = perf_now();
      let attempts = 0;
      let lastErr = '';
      while (perf_now() - started < timeoutMs) {
        attempts++;
        try {
          await probeFetch('http://127.0.0.1:9021/?probe=' + attempts, 400);
          return { ok: true, ms: Math.round(perf_now() - started), attempts, lastErr };
        } catch (e) {
          lastErr = `${(e && e.name) || 'Error'}:${(e && e.message) || e}`;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return { ok: false, ms: Math.round(perf_now() - started), attempts, lastErr };
    };
    if (params.get('probe9021') === '1') {
      logger.info('probe9021: probing elfldr 127.0.0.1:9021...');
      const probe = await waitForElfldr(3000);
      logger.info(`probe9021: ok=${probe.ok} ms=${probe.ms} attempts=${probe.attempts} err=${probe.lastErr}`);
      if (params.get('noautoload') === '1' || params.get('nopld') === '1') return;
    }
    if (params.get('noautoload') === '1' || params.get('nopld') === '1') {
      logger.info('Autoload skipped (?noautoload=1) - console stays on this page.');
      set_status('Jailbroken (autoload skipped)');
      return;
    }
    // DIAMOND TURBO: shorten the handoff delay when a speed preset is active.
    const delayRaw = params.get('autoloaddelay') || params.get('plddelay') || '';
    const delayMatch = /^(\d+)$/.exec(delayRaw);
    const presetDelay = DIAMOND_MODE === 'turbo' ? 200 : (DIAMOND_MODE === 'fast' ? 300 : 500);
    const delay = delayMatch ? Math.max(0, Math.min(60000, Number(delayMatch[1]))) : presetDelay;
    // The installer writes the bundled unified autoloader and KARKEN profile
    // to internal storage, so handoff is fully offline.
    // elfldr's ?uri= endpoint accepts file:/ paths.
    const defaultUrl = 'file:/data/golden/autoload.elf';
    const payloadUrl = params.get('autoload') || defaultUrl;
    const dest = 'http://127.0.0.1:9021/?uri=' + encodeURIComponent(payloadUrl);
    logger.info('');
    logger.info('=== Debug enabled — starting KARKEN HEN profile ===');
    logger.info('KARKEN sequence: kstuff -> 1000ms -> bootstrapper');
    logger.info(`via elfldr: ${dest}`);
    set_status('Starting KARKEN HEN...');
    golden_stage('elfldr');
    const handoff_frame = (url) => {
      const existing = document.getElementById('golden-handoff-frame');
      if (existing) return existing;
      const frame = document.createElement('iframe');
      frame.id = 'golden-handoff-frame';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.hidden = true;
      frame.onload = () => {
      };
      document.body.appendChild(frame);
      frame.src = url;
      return frame;
    };
    const go = () => {
      try {
        const topNavigation = params.get('topnav') === '1';
        if (topNavigation) {
          window.location.href = dest;
        } else {
          handoff_frame(dest);
        }
      } catch (e) {
        logger.error(`handoff error: ${(e && e.message) || e}`);
      }
    };
    // The offline app page is served from AppCache, where polling
    // 127.0.0.1:9021 can fail until its 5 s timeout and delay the handoff.
    // Keep the proven 500 ms fixed delay as the default; ready-poll is opt-in
    // with ?readypoll=1 for diagnostics.
    const readyQuery = params.get('readypoll');
    const useReadyPoll = readyQuery === '1';
    if (useReadyPoll) {
      logger.info('readypoll: waiting for elfldr...');
      const ready = await waitForElfldr(5000);
      logger.info(`readypoll: ok=${ready.ok} ms=${ready.ms} attempts=${ready.attempts} err=${ready.lastErr}`);
      go();
      return;
    }
    setTimeout(() => {
      golden_stage('kstuff', 'autoloader sequence started');
      golden_stage('bootstrapper', 'awaiting AniketosHEN result');
      golden_stage('verify');
      golden_run_finish('handoff', 'Payloads launched; HEN confirmation is external');
      go();
    }, delay);
  } catch (e) {
    logger.error(`autoload: ${(e && e.message) || e}`);
    golden_run_finish('failed', (e && e.message) || String(e));
  }
}
//#endregion

//#region Firmware UI
// Shows the autodetected firmware under the brand line and colours it by support.
function show_firmware(fw, supported) {
  try {
    const el = document.getElementById('fw-detect');
    if (!el) return;
    el.textContent = `PS5 firmware ${fw} - ${supported ? 'supported' : 'not supported'}`;
    el.classList.remove('fw-ok', 'fw-bad');
    el.classList.add(supported ? 'fw-ok' : 'fw-bad');
    el.hidden = false;
  } catch (ignore) {}
}

// DIAMOND: show the selected speed mode under the brand.
function show_diamond_mode() {
  try {
    const q = window.location.search || '';
    const m = /[?&]diamond=(safe|fast|turbo)/.exec(q);
    let mode = m ? m[1] : (/[?&]turbo=1\b/.test(q) ? 'turbo' : (/[?&]fast=1\b/.test(q) ? 'fast' : 'safe'));
    const el = document.getElementById('diamond-mode');
    if (el) {
      const labels = { safe: 'Safe mode (v1.0.6 defaults)', fast: 'Fast mode (~2x speed)', turbo: 'Turbo mode (~4x speed)' };
      el.textContent = `DIAMOND: ${mode.toUpperCase()} — ${labels[mode]}`;
      el.className = 'diamond-mode diamond-' + mode;
    }
  } catch (ignore) {}
}

// DIAMOND: update ETA line under progress bar.
function update_eta(secondsEstimate) {
  try {
    const el = document.getElementById('progress-eta');
    if (!el) return;
    if (secondsEstimate == null) {
      el.textContent = 'ETA: --s';
      return;
    }
    const s = Math.max(0, Math.round(secondsEstimate));
    el.textContent = `ETA: ~${s}s`;
  } catch (ignore) {}
}

// Updates the console status pill (e.g. "Ready" -> "Unsupported firmware").
function set_status(text) {
  try {
    const t = document.getElementById('status-text');
    if (t) t.textContent = text;
  } catch (ignore) {}
}

// Shown once when the chain succeeds: a success banner at the bottom (the green
// twin of the red restart banner) telling the user the jailbreak is done.
function show_success() {
  try {
    const el = document.getElementById('success-banner');
    if (el) {
      el.textContent =
        'Debug enabled. KARKEN payload handoff is starting — HEN confirmation follows.';
      el.hidden = false;
    }
    set_status('Jailbroken');
  } catch (ignore) {}
}

// Displayed on a reload after handoff. The exploit chain must not be restarted
// from this page: the payload has already been given to elfldr and HEN status
// is owned by the console-side payloads.
function show_handoff_guard(detail) {
  try {
    const el = document.getElementById('success-banner');
    if (el) {
      el.textContent = `HEN handoff already completed. ${detail}. Press the PS button.`;
      el.hidden = false;
    }
    const label = document.getElementById('progress-stage');
    if (label) label.textContent = 'HEN handoff complete — do not reload';
    const bar = document.getElementById('progress-bar');
    if (bar) bar.style.width = '100%';
  } catch (ignore) {}
}
//#endregion

main().catch((error) => logger.error((error && error.stack) || error));

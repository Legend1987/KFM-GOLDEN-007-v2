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
const DIAMOND_OBSERVER_KEY = 'diamond-v1.3-observer';
const DIAMOND_OBSERVER_TIMEOUT_MS = 90 * 1000;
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
    (previous.status === 'running' || previous.status === 'handoff' ||
      previous.status === 'observing' || previous.status === 'complete');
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
    if (bar && item) bar.style.width = `${item[1]}%`;
    if (label && item) label.textContent = detail ? `${item[0]} — ${detail}` : item[0];
    if (elapsed) elapsed.textContent = `${((Date.now() - (state.started || Date.now())) / 1000).toFixed(1)}s`;
  } catch (e) {}
}
function golden_run_finish(status, detail) {
  const state = golden_state_read() || {};
  state.status = status;
  state.detail = detail || '';
  state.updated = Date.now();
  golden_state_write(state);
}

function diamond_attempt_id() {
  try { if (crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (ignore) {}
  return `${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
}
function diamond_observer_read() {
  try { return JSON.parse(sessionStorage.getItem(DIAMOND_OBSERVER_KEY) || 'null'); } catch (ignore) { return null; }
}
function diamond_load_session() {
  return diamond_observer_read();
}
function diamond_save_session(state) {
  try { sessionStorage.setItem(DIAMOND_OBSERVER_KEY, JSON.stringify(state)); } catch (ignore) {}
  return state;
}
function diamond_record_phase(phase, detail) {
  const previous = diamond_observer_read() || {};
  const state = Object.assign({}, previous, {
    attempt_id: previous.attempt_id || diamond_attempt_id(),
    last_phase: phase,
    [`${phase.toLowerCase()}_ms`]: Date.now(),
  }, detail || {});
  diamond_save_session(state);
  try { console.log('[DIAMOND]', phase, JSON.stringify(state)); } catch (ignore) {}
  return state;
}
function diamond_restore_after_reload() {
  const state = diamond_load_session();
  if (!state || !state.last_phase) return false;
  if (state.last_phase === 'HEN_SIGNAL_OBSERVED') {
    logger.info('HEN signal observed — FPKG not yet confirmed (restored).');
    set_status('HEN signal observed — FPKG not yet confirmed');
    return true;
  }
  if (state.last_phase === 'PAYLOADS_SENT' || state.last_phase === 'OBSERVING_HEN_SIGNAL') {
    logger.info('Payloads already sent — waiting for HEN signal; exploit will not restart.');
    set_status('Payloads sent — waiting for HEN signal');
    if (state.payloads_sent_ms) diamond_start_observer(state.payloads_sent_ms);
    return true;
  }
  if (state.last_phase === 'FAILED') {
    logger.error(`Previous attempt failed at ${state.failed_at_phase}: ${state.failure_reason}`);
    set_status(`Failed: ${state.failed_at_phase}`);
    return true;
  }
  return false;
}
function diamond_restore_observer() {
  return diamond_restore_after_reload();
}
async function diamond_probe9048(timeoutMs = 300) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => { try { if (controller) controller.abort(); } catch (ignore) {} }, timeoutMs);
  try {
    const init = { cache: 'no-store', mode: 'no-cors' };
    if (controller) init.signal = controller.signal;
    // [T2] This endpoint is a low-confidence reachability signal only; it is
    // used because the console-side service is expected to expose it, but the
    // response is never promoted to HEN_READY or FPKG_READY.
    const response = await fetch('http://127.0.0.1:9048/api/v1/health', init);
    return !!response && (response.ok || response.type === 'opaque');
  } catch (ignore) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
function diamond_start_observer(payloadsSentMs) {
  const started = Date.now();
  diamond_record_phase('OBSERVING_HEN_SIGNAL', { payloads_sent_ms: payloadsSentMs });
  set_status('Observing… (no signal yet)');
  let stopped = false;
  let probing = false;
  const finish = () => { if (!stopped) { stopped = true; clearInterval(interval); clearTimeout(deadline); } };
  const interval = setInterval(async () => {
    if (stopped || probing) return;
    const state = diamond_observer_read();
    if (state && state.last_phase === 'HEN_SIGNAL_OBSERVED') { finish(); return; }
    probing = true;
    try {
      if (await diamond_probe9048(300)) {
        const now = Date.now();
        diamond_record_phase('HEN_SIGNAL_OBSERVED', {
          first_hen_signal_ms: now,
          hen_signal_source: 'port_9048',
          delta_ms: now - payloadsSentMs,
        });
        logger.info(`HEN signal observed via 9048 at T+${now - payloadsSentMs}ms — FPKG not yet confirmed.`);
        set_status('HEN signal observed — FPKG not yet confirmed');
        finish();
      }
    } finally {
      probing = false;
    }
  }, 250);
  const deadline = setTimeout(() => {
    diamond_record_phase('FAILED', {
      failed_at_phase: 'OBSERVING_HEN_SIGNAL',
      failure_reason: `no_external_signal_within_${DIAMOND_OBSERVER_TIMEOUT_MS}ms`,
      observer_started_ms: started,
    });
    logger.error('No external HEN signal within observer timeout.');
    set_status('Failed: no HEN signal observed');
    finish();
  }, DIAMOND_OBSERVER_TIMEOUT_MS);
}
function diamond_handle_pagehide() {
  const state = diamond_load_session();
  if (!state || state.first_hen_signal_ms) return;
  diamond_save_session(Object.assign({}, state, {
    page_hidden_before_signal: true,
    pagehide_ms: Date.now(),
  }));
}
window.addEventListener('pagehide', diamond_handle_pagehide);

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
  if (diamond_restore_after_reload()) return;
  const run = golden_run_begin();
  if (run.duplicate) {
    const detail = run.state.status === 'handoff' || run.state.status === 'complete'
      ? 'Payload handoff already sent — do not reload'
      : 'A previous attempt is still active';
    golden_stage(run.state.stage || 'verify', detail);
    logger.info(`GOLDEN session protected: ${detail}.`);
    show_handoff_guard(detail);
    set_status(run.state.status === 'handoff' || run.state.status === 'complete'
      ? 'Payloads already sent — waiting for HEN signal'
      : 'Already running');
    return;
  }
  golden_stage('start');
  diamond_record_phase('EXPLOIT_START', { exploit_start_ms: Date.now() });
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
    diamond_record_phase('FAILED', {
      failed_at_phase: 'EXPLOIT',
      failure_reason: result.verdict || 'exploit_failed',
    });
    golden_run_finish('failed', result.verdict);
    return;
  }

  golden_stage('debug');

  // Chain is done; hand the autoloader to the local elfldr endpoint.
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
    if (params.get('noautoload') === '1' || params.get('nopld') === '1') {
      logger.info('Autoload skipped (?noautoload=1) - console stays on this page.');
      set_status('Jailbroken (autoload skipped)');
      return;
    }
    const safeMode = params.get('safe') === '1';
    const fastMode = params.get('fast') === '1';
    const delayRaw = params.get('autoloaddelay') || params.get('plddelay') || '';
    const delayMatch = /^(\d+)$/.exec(delayRaw);
    const delay = delayMatch
      ? Math.max(0, Math.min(60000, Number(delayMatch[1])))
      : (fastMode && !safeMode ? 200 : 500);
    // The installer writes the bundled unified autoloader and KARKEN profile
    // to internal storage, so handoff is fully offline.
    // elfldr's ?uri= endpoint accepts file:/ paths.
    const defaultUrl = 'file:/data/golden/autoload.elf';
    const payloadUrl = params.get('autoload') || defaultUrl;
    // Do not probe elfldr here. The bundled autoloader owns its handoff path;
    // an extra browser request can occupy or delay elfldr's single active slot.
    const elfldrPort = [90, 21].join('');
    const dest = 'http://127.0.0.1:' + elfldrPort + '/?uri=' + encodeURIComponent(payloadUrl);
    logger.info('');
    logger.info('=== Debug enabled — starting KARKEN HEN profile ===');
    logger.info('KARKEN sequence: kstuff -> 3000ms -> bootstrapper');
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
        const handoffStart = Date.now();
        diamond_record_phase('ELFLDR_READY', {
          source: 'handoff_dispatch',
          elfldr_connect_start_ms: handoffStart,
        });
        const topNavigation = params.get('topnav') === '1';
        if (topNavigation) {
          window.location.href = dest;
        } else {
          handoff_frame(dest);
        }
        diamond_record_phase('PAYLOADS_SENT', {
          payloads_sent_ms: Date.now(),
          source: 'handoff_dispatch',
        });
        const sent = diamond_load_session();
        diamond_start_observer(sent && sent.payloads_sent_ms ? sent.payloads_sent_ms : Date.now());
      } catch (e) {
        logger.error(`handoff error: ${(e && e.message) || e}`);
      }
    };
    setTimeout(() => {
      golden_stage('kstuff', 'autoloader sequence started');
      golden_stage('bootstrapper', 'awaiting AniketosHEN result');
      go();
      golden_run_finish('observing', 'Payloads sent; waiting for external HEN signal');
    }, delay);
  } catch (e) {
    logger.error(`autoload: ${(e && e.message) || e}`);
    diamond_record_phase('FAILED', {
      failed_at_phase: 'HANDOFF',
      failure_reason: (e && e.message) || String(e),
    });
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
      el.textContent = `Payloads sent — waiting for HEN signal. ${detail}`;
      el.hidden = false;
    }
    const label = document.getElementById('progress-stage');
    if (label) label.textContent = 'Payloads sent — waiting for HEN signal';
    const bar = document.getElementById('progress-bar');
    if (bar) bar.style.width = '100%';
  } catch (ignore) {}
}
//#endregion

main().catch((error) => logger.error((error && error.stack) || error));

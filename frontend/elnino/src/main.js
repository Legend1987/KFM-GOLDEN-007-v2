//#region Errors
window.onerror = function (message, source, line, column, error) {
  var msg = message;
  if (error && error.stack) msg += '\n' + error.stack;
  else msg += '\n@' + source + ':' + line + ':' + column;
  logger.error(msg);
  return true;
};
window.onunhandledrejection = function (event) {
  var err = event.reason;
  var msg = err && err.message ? err.message : String(err);
  if (err && err.stack) msg += '\n' + err.stack;
  logger.error(msg);
};
//#endregion

//#region NOVA Timing Engine
var NOVA = {
  t0: performance.now(),
  phases: {},
  current: null,
  _log_count: 0,

  phase_start: function (name) {
    this.phases[name] = { start: performance.now(), end: null };
    this.current = name;
    var el = document.getElementById('ph-' + name);
    if (el) { el.classList.add('active'); el.classList.remove('done', 'fail'); }
  },

  phase_end: function (name, ok) {
    var p = this.phases[name];
    if (!p) return;
    p.end = performance.now();
    var ms = Math.round(p.end - p.start);
    var el = document.getElementById('ph-' + name);
    if (el) { el.classList.remove('active'); el.classList.add(ok !== false ? 'done' : 'fail'); }
    var t = document.getElementById('pt-' + name);
    if (t) t.textContent = ms < 1000 ? ms + 'ms' : (ms / 1000).toFixed(1) + 's';
    return ms;
  },

  elapsed: function () {
    return ((performance.now() - this.t0) / 1000).toFixed(1) + 's';
  },

  update_elapsed: function () {
    var el = document.getElementById('elapsed');
    if (el) el.textContent = this.elapsed();
  },

  set_progress: function (pct) {
    var bar = document.getElementById('progress-bar');
    if (bar) bar.style.width = Math.min(100, Math.max(0, pct)) + '%';
  },

  set_status: function (text, type) {
    var t = document.getElementById('status-text');
    if (t) t.textContent = text;
    var dot = document.getElementById('status-dot');
    if (dot) { dot.className = 'status-dot'; if (type) dot.classList.add(type); }
  },

  inc_log: function () {
    this._log_count++;
    var el = document.getElementById('log-count');
    if (el) el.textContent = String(this._log_count);
  },

  timing_report: function () {
    var total = Math.round(performance.now() - this.t0);
    var lines = ['=== NOVA Timing Report ==='];
    var order = ['init', 'exploit', 'kernel', 'handoff', 'hen'];
    for (var i = 0; i < order.length; i++) {
      var p = this.phases[order[i]];
      if (p && p.end) {
        lines.push(order[i] + ': ' + Math.round(p.end - p.start) + 'ms');
      }
    }
    lines.push('total: ' + total + 'ms');
    return lines.join('\n');
  }
};

var _nova_elapsed_timer = setInterval(function () { NOVA.update_elapsed(); }, 200);
//#endregion

//#region Lifecycle diagnostics
(function () {
  var _phase = 'init';
  var _t0 = Date.now();
  window.__nova_set_phase = function (phase) { _phase = phase; };

  function _lf(ev, detail) {
    var elapsed = ((Date.now() - _t0) / 1000).toFixed(2);
    var msg = '[lifecycle] ' + ev + ' @' + elapsed + 's phase=' + _phase;
    if (detail) msg += ' ' + detail;
    try { if (typeof logger !== 'undefined') logger.info(msg); } catch (e) {}
    try {
      localStorage.setItem('nova_last_lifecycle', JSON.stringify({
        event: ev, phase: _phase, elapsed: elapsed, ts: Date.now(), detail: detail || ''
      }));
    } catch (e) {}
  }

  window.addEventListener('pagehide', function (e) { _lf('pagehide', 'persisted=' + e.persisted); });
  window.addEventListener('visibilitychange', function () { _lf('visibilitychange', 'state=' + document.visibilityState); });
  window.addEventListener('beforeunload', function () { _lf('beforeunload', ''); });
  window.addEventListener('pageshow', function (e) {
    _lf('pageshow', 'persisted=' + e.persisted);
    var prev = null;
    try { prev = JSON.parse(localStorage.getItem('nova_last_lifecycle') || 'null'); } catch (e) {}
    if (prev && prev.event === 'pagehide') {
      _lf('restore_after_hide', 'prev_phase=' + prev.phase + ' gap=' + ((Date.now() - prev.ts) / 1000).toFixed(1) + 's');
    }
  });
})();
//#endregion

//#region Loader
const LOAD_TIMEOUT_MS = 15000;

const GOLDEN_RUN_KEY = 'nova-v2-karken-run';
const GOLDEN_RUN_TTL_MS = 120000;
const GOLDEN_HANDOFF_TTL_MS = 10 * 60 * 1000;

function golden_state_read() {
  try { return JSON.parse(sessionStorage.getItem(GOLDEN_RUN_KEY) || 'null'); } catch (e) { return null; }
}
function golden_state_write(state) {
  try { sessionStorage.setItem(GOLDEN_RUN_KEY, JSON.stringify(state)); } catch (e) {}
}
function golden_run_begin() {
  var previous = golden_state_read();
  var now = Date.now();
  var age = previous && now - (previous.updated || previous.started || 0);
  var protected_status = previous &&
    (previous.status === 'running' || previous.status === 'handoff' || previous.status === 'complete');
  var protected_ttl = previous && previous.status === 'running' ? GOLDEN_RUN_TTL_MS : GOLDEN_HANDOFF_TTL_MS;
  if (protected_status && age >= 0 && age < protected_ttl) {
    return { duplicate: true, state: previous };
  }
  var attempt_id = now.toString(36) + Math.floor(Math.random() * 0xFFFF).toString(16);
  var state = {
    id: now + '-' + Math.floor(Math.random() * 10000),
    attempt_id: attempt_id,
    status: 'running',
    stage: 'start',
    started: now,
    handoff_count: 0
  };
  golden_state_write(state);
  return { duplicate: false, state: state };
}
function golden_stage(stage, detail) {
  var state = golden_state_read() || { started: Date.now() };
  state.stage = stage;
  state.detail = detail || '';
  state.updated = Date.now();
  golden_state_write(state);
}
function golden_run_finish(status, detail) {
  var state = golden_state_read() || {};
  state.status = status;
  state.detail = detail || '';
  state.updated = Date.now();
  golden_state_write(state);
}

const CHAIN_BASE = (function () {
  var self = document.currentScript && document.currentScript.src;
  var m = self && self.match(/^(.*\/)src\/main\.js(?:\?.*)?$/);
  return m ? m[1] : '';
})();

function load_script(src) {
  if (CHAIN_BASE && src.indexOf('://') === -1) src = CHAIN_BASE + src;
  return new Promise(function (resolve, reject) {
    var script = document.createElement('script');
    var timer = setTimeout(function () { cleanup(); reject(new Error('Timeout: ' + src)); }, LOAD_TIMEOUT_MS);
    function cleanup() { clearTimeout(timer); script.onload = null; script.onerror = null; script.remove(); }
    script.async = false;
    script.src = src;
    script.onload = function () { cleanup(); resolve(); };
    script.onerror = function () { cleanup(); reject(new Error('Failed: ' + src)); };
    document.head.appendChild(script);
  });
}
//#endregion

//#region Recovery Path
function try_recovery() {
  var prev = golden_state_read();
  if (!prev) return false;
  if (prev.status === 'handoff' || prev.status === 'complete') {
    var age = Date.now() - (prev.updated || prev.started || 0);
    if (age < GOLDEN_HANDOFF_TTL_MS) {
      NOVA.set_status('RECOVERY — انتظار HEN خارجي', 'ok');
      NOVA.set_progress(100);
      var bar = document.getElementById('progress-bar');
      if (bar) bar.classList.add('ok');
      var badge = document.getElementById('profile-badge');
      if (badge) { badge.textContent = 'RECOVERY'; badge.className = 'profile-badge recovery'; }
      var banner = document.getElementById('recovery-banner');
      if (banner) {
        banner.textContent = 'تم handoff (attempt ' + (prev.attempt_id || '?') + '). انتظر تفعيل HEN — اضغط PS.';
        banner.hidden = false;
      }
      logger.info('RECOVERY: handoff already completed ' + (age / 1000).toFixed(1) + 's ago');
      logger.info('RECOVERY: attempt_id=' + (prev.attempt_id || 'none') + ' status=' + prev.status + ' stage=' + prev.stage);
      logger.info('RECOVERY: NO re-exploit, NO re-handoff — WAIT_EXTERNAL_HEN');
      var order = ['init', 'exploit', 'kernel', 'handoff', 'hen'];
      for (var i = 0; i < order.length; i++) {
        var el = document.getElementById('ph-' + order[i]);
        if (el) el.classList.add('done');
      }
      return true;
    }
  }
  return false;
}
//#endregion

//#region Bootstrap
async function main() {
  NOVA.phase_start('init');
  __nova_set_phase('init');

  await load_script('src/core.js');
  logger.init();
  mark_time('load: core.js');

  var run = golden_run_begin();
  if (run.duplicate) {
    if (try_recovery()) return;
    var detail = run.state.status === 'handoff' || run.state.status === 'complete'
      ? 'Handoff سابق — لا تعد التحميل' : 'محاولة سابقة نشطة';
    NOVA.set_status(detail, 'warn');
    logger.info('NOVA session protected: ' + detail);
    show_handoff_guard(detail);
    return;
  }

  NOVA.set_status('تحميل...', '');
  mark_time('main: start');
  version.init();

  await load_script('src/firmware/supported.js');
  mark_time('load: supported.js');

  if (version.console !== 5) throw new Error('Unsupported console ' + version.console);

  var fw_supported = typeof SUPPORTED_FIRMWARES !== 'undefined' && SUPPORTED_FIRMWARES.indexOf(FW_VERSION) !== -1;
  show_firmware(FW_VERSION, fw_supported);

  if (!fw_supported) {
    logger.info('Firmware ' + FW_VERSION + ' is not supported.');
    NOVA.set_status('فيرموير غير مدعوم', 'err');
    NOVA.phase_end('init', false);
    return;
  }

  logger.info('PS5 firmware ' + FW_VERSION + ' — مدعوم');
  var init_ms = NOVA.phase_end('init', true);
  logger.info('init: ' + init_ms + 'ms');

  // ── EXPLOIT PHASE ──
  NOVA.phase_start('exploit');
  __nova_set_phase('exploit');
  golden_stage('exploit');
  NOVA.set_status('WebKit exploit...', '');
  NOVA.set_progress(10);

  var chainScripts = [
    'src/firmware/offsets/' + FW_VERSION + '.js',
    'src/firmware/calibration/' + FW_VERSION + '.js',
    'src/firmware/impl.js',
    'src/webkit/arw.js',
    'src/native/boot.fast.min.js',
    'src/webkit/fontranges-entry.js',
  ];
  for (var i = 0; i < chainScripts.length; i++) {
    await load_script(chainScripts[i]);
    mark_time('load: ' + chainScripts[i]);
  }

  if (typeof OFFSETS === 'undefined' || OFFSETS.firmware !== FW_VERSION)
    throw new Error('Offsets mismatch: ' + FW_VERSION);
  if (typeof GEOMETRY === 'undefined' || GEOMETRY.firmware !== FW_VERSION)
    throw new Error('Calibration mismatch: ' + FW_VERSION);

  mark_time('scripts loaded');
  NOVA.set_progress(20);

  var result = await fontranges_main();
  mark_time('chain returned');

  if (!result.ok) {
    logger.error('verdict: ' + result.verdict);
    golden_run_finish('failed', result.verdict);
    NOVA.phase_end('exploit', false);
    NOVA.set_status('فشل — ' + result.verdict, 'err');
    return;
  }

  var exploit_ms = NOVA.phase_end('exploit', true);
  logger.info('exploit: ' + exploit_ms + 'ms');
  NOVA.set_progress(60);

  // ── KERNEL PHASE (implicit — exploit includes kernel) ──
  NOVA.phase_start('kernel');
  NOVA.phase_end('kernel', true);
  NOVA.set_progress(70);

  show_success();
  mark_time('exploit done');

  // ── HANDOFF PHASE ──
  NOVA.phase_start('handoff');
  __nova_set_phase('handoff');
  golden_stage('elfldr');
  NOVA.set_status('KARKEN handoff...', '');
  NOVA.set_progress(75);

  try {
    var params = new URLSearchParams(window.location.search || '');

    if (params.get('noautoload') === '1' || params.get('nopld') === '1') {
      logger.info('Autoload skipped (?noautoload=1)');
      NOVA.set_status('Jailbroken (بدون autoload)', 'ok');
      NOVA.phase_end('handoff', true);
      NOVA.set_progress(100);
      return;
    }

    var safeMode = params.get('safe') === '1';
    var fastMode = !safeMode && params.get('fast') !== '0';
    var badge = document.getElementById('profile-badge');
    if (badge) {
      if (safeMode) { badge.textContent = 'SAFE'; badge.classList.add('safe'); }
      else { badge.textContent = 'FAST'; }
    }

    var delayRaw = params.get('autoloaddelay') || params.get('plddelay') || '';
    var delayMatch = /^(\d+)$/.exec(delayRaw);
    var delay = delayMatch
      ? Math.max(0, Math.min(60000, Number(delayMatch[1])))
      : (safeMode ? 500 : 200);

    var defaultUrl = 'file:/data/golden/autoload.elf';
    var payloadUrl = params.get('autoload') || defaultUrl;
    var dest = 'http://127.0.0.1:9021/?uri=' + encodeURIComponent(payloadUrl);

    logger.info('');
    logger.info('=== KARKEN HEN — ' + (safeMode ? 'SAFE' : 'FAST') + ' ===');
    logger.info('delay=' + delay + 'ms url=' + dest);
    mark_time('handoff: start');

    // waitForElfldr: safe fallback — opt-in via ?readypoll=1 or implicit in ?safe=1.
    // Does NOT prove HEN_READY. Only confirms elfldr TCP socket is listening.
    // Removed from default (fast) path per review: "لا probe افتراضي إلى 9021".
    var waitForElfldr = function (timeoutMs) {
      var started = perf_now();
      var attempts = 0;
      var lastErr = '';
      var check = function (resolve) {
        if (perf_now() - started >= timeoutMs) {
          resolve({ ok: false, ms: Math.round(perf_now() - started), attempts: attempts, lastErr: lastErr });
          return;
        }
        attempts++;
        var img = new Image();
        var done = false;
        var timer = setTimeout(function () {
          if (done) return; done = true;
          lastErr = 'timeout';
          setTimeout(function () { check(resolve); }, 50);
        }, 400);
        img.onload = img.onerror = function () {
          if (done) return; done = true;
          clearTimeout(timer);
          resolve({ ok: true, ms: Math.round(perf_now() - started), attempts: attempts, lastErr: lastErr });
        };
        img.src = 'http://127.0.0.1:9021/?probe=' + attempts + '&t=' + Date.now();
      };
      return new Promise(function (resolve) { check(resolve); });
    };

    var useReadyPoll = params.get('readypoll') === '1' || (safeMode && params.get('readypoll') !== '0');
    if (useReadyPoll) {
      logger.info('readypoll: waiting for elfldr (safe fallback)...');
      var ready = await waitForElfldr(2000);
      logger.info('readypoll: ok=' + ready.ok + ' ms=' + ready.ms + ' attempts=' + ready.attempts);
      mark_time('readypoll: ' + (ready.ok ? 'found' : 'timeout'));
    }

    var handoff_frame = function (url) {
      var existing = document.getElementById('golden-handoff-frame');
      if (existing) return existing;
      var frame = document.createElement('iframe');
      frame.id = 'golden-handoff-frame';
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.hidden = true;
      frame.onload = function () {
        mark_time('handoff: elfldr accepted');
        logger.info('elfldr frame loaded — payload accepted');
      };
      frame.onerror = function () {
        logger.error('elfldr frame failed');
      };
      document.body.appendChild(frame);
      frame.src = url;
      return frame;
    };

    var go = function () {
      var topNavigation = params.get('topnav') === '1';
      if (topNavigation) {
        window.location.href = dest;
      } else {
        handoff_frame(dest);
      }
    };

    var current_state = golden_state_read();
    if (current_state && current_state.handoff_count > 0) {
      logger.info('handoff: BLOCKED — attempt_id ' + (current_state.attempt_id || '?') + ' already sent handoff');
      logger.info('handoff: state=WAIT_EXTERNAL_HEN — no re-handoff without ACK');
      NOVA.set_status('WAIT_EXTERNAL_HEN — اضغط PS', 'ok');
      NOVA.phase_end('handoff', true);
      NOVA.set_progress(100);
      var bar2 = document.getElementById('progress-bar');
      if (bar2) bar2.classList.add('ok');
      clearInterval(_nova_elapsed_timer);
      return;
    }

    await new Promise(function (resolve) { setTimeout(resolve, delay); });
    mark_time('handoff: delay elapsed (' + delay + 'ms)');

    var state_before_handoff = golden_state_read() || {};
    state_before_handoff.handoff_count = (state_before_handoff.handoff_count || 0) + 1;
    state_before_handoff.status = 'handoff';
    state_before_handoff.detail = 'Payloads launched';
    state_before_handoff.updated = Date.now();
    golden_state_write(state_before_handoff);

    go();

    var handoff_ms = NOVA.phase_end('handoff', true);
    logger.info('handoff: ' + handoff_ms + 'ms');
    NOVA.set_progress(90);

    // ── HEN PHASE (WAIT_EXTERNAL_HEN — no port probing, no readiness claim) ──
    NOVA.phase_start('hen');
    __nova_set_phase('hen');
    golden_stage('complete', 'payloads sent — awaiting external HEN');

    logger.info('hen: payload sent via elfldr — WAIT_EXTERNAL_HEN');
    logger.info('hen: HEN_READY/FPKG_READY cannot be confirmed from browser');
    logger.info('hen: HEN core / ShellUI / Toolbox / FPKG — all external [غير مثبت]');
    NOVA.set_status('WAIT_EXTERNAL_HEN — اضغط PS', 'ok');
    NOVA.set_progress(100);
    var bar = document.getElementById('progress-bar');
    if (bar) bar.classList.add('ok');
    NOVA.phase_end('hen', true);

    clearInterval(_nova_elapsed_timer);
    logger.info('');
    logger.info(NOVA.timing_report());

  } catch (e) {
    logger.error('handoff: ' + ((e && e.message) || e));
    golden_run_finish('failed', (e && e.message) || String(e));
    NOVA.phase_end('handoff', false);
  }
}
//#endregion

//#region UI Helpers
function show_firmware(fw, supported) {
  try {
    var el = document.getElementById('fw-detect');
    if (!el) return;
    el.textContent = 'PS5 ' + fw + ' — ' + (supported ? 'مدعوم' : 'غير مدعوم');
    el.className = 'fw ' + (supported ? 'fw-ok' : 'fw-bad');
    el.hidden = false;
  } catch (e) {}
}

function set_status(text) {
  NOVA.set_status(text);
}

function show_success() {
  try {
    var el = document.getElementById('success-banner');
    if (el) {
      el.textContent = 'تم التفعيل. KARKEN handoff جارٍ — انتظر تأكيد HEN.';
      el.hidden = false;
    }
  } catch (e) {}
}

function show_handoff_guard(detail) {
  try {
    var el = document.getElementById('success-banner');
    if (el) {
      el.textContent = 'تم handoff سابقاً. ' + detail + '. اضغط PS.';
      el.hidden = false;
    }
  } catch (e) {}
}
//#endregion

main().catch(function (error) { logger.error((error && error.stack) || error); });

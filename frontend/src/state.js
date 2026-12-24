(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  App.VIEW_ORDER = ['prehled', 'chyby', 'ziva', 'pruvodce', 'historie', 'chat', 'nastaveni'];

  App.VIEW_TITLES = {
    prehled: 'Auto-Scan',
    chyby: 'Výběr jednotky',
    ziva: 'Jednotka',
    pruvodce: 'Servisní funkce',
    historie: 'Protokoly',
    chat: 'Chat',
    nastaveni: 'Nastavení'
  };

  App.VEHICLE = {
    connected: false,
    name: 'Nepřipojeno k vozidlu',
    shortName: '',
    chassis: '',
    year: null,
    vin: '',
    mileage: '',
    protocol: '',
    voltage: '',
    firmware: ''
  };

  App.STORAGE_KEY = 'autodiag_desktop_v1';

  App.DEFAULT_SETTINGS = {
    adapter: 'Autocom CDP+ USB',
    port: 'Automaticky',
    wsc: '73430',
    interval: 500,
    pressureUnit: 'bar',
    tempUnit: 'C',
    exportFormat: 'txt',
    autoSave: true,
    soundAlert: false,
    geminiModel: 'gemini-4-hydrogen',
    safetyMode: 'read_only',
    webSearchEnabled: true
  };

  const ALLOWED_ADAPTERS = ['Autocom CDP+ USB', 'ELM327 / vLinker'];
  const ALLOWED_INTERVALS = [250, 500, 1000];
  const ALLOWED_PRESSURE_UNITS = ['bar', 'kPa', 'psi'];
  const ALLOWED_TEMP_UNITS = ['C', 'F'];
  const ALLOWED_EXPORT_FORMATS = ['txt', 'json'];
  const ALLOWED_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-neon'];
  const ALLOWED_SAFETY_MODES = ['read_only', 'ask'];

  const gliderObservers = new WeakMap();

  App.INITIAL_FAULTS = [];
  App.GUIDE_STEPS = [];
  App.CHANNEL_DEFS = [];
  App.MODULES = [];
  App.INITIAL_HISTORY = [];

  function sanitizeWsc(val) {
    const clean = String(val == null ? '' : val).replace(/\D/g, '').slice(0, 5);
    return clean.length > 0 ? clean : App.DEFAULT_SETTINGS.wsc;
  }

  function loadSettings() {
    const fallback = Object.assign({}, App.DEFAULT_SETTINGS);
    try {
      if (typeof window.localStorage === 'undefined') return fallback;
      const raw = window.localStorage.getItem(App.STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;

      const intervalNum = Number(parsed.interval);
      const port = typeof parsed.port === 'string' && parsed.port.trim()
        ? parsed.port.trim()
        : fallback.port;

      return {
        adapter: ALLOWED_ADAPTERS.indexOf(parsed.adapter) !== -1 ? parsed.adapter : fallback.adapter,
        port,
        wsc: parsed.wsc ? sanitizeWsc(parsed.wsc) : fallback.wsc,
        interval: ALLOWED_INTERVALS.indexOf(intervalNum) !== -1 ? intervalNum : fallback.interval,
        pressureUnit:
          ALLOWED_PRESSURE_UNITS.indexOf(parsed.pressureUnit) !== -1
            ? parsed.pressureUnit
            : fallback.pressureUnit,
        tempUnit: ALLOWED_TEMP_UNITS.indexOf(parsed.tempUnit) !== -1 ? parsed.tempUnit : fallback.tempUnit,
        exportFormat:
          ALLOWED_EXPORT_FORMATS.indexOf(parsed.exportFormat) !== -1
            ? parsed.exportFormat
            : fallback.exportFormat,
        autoSave: typeof parsed.autoSave === 'boolean' ? parsed.autoSave : fallback.autoSave,
        soundAlert: typeof parsed.soundAlert === 'boolean' ? parsed.soundAlert : fallback.soundAlert,
        geminiModel:
          ALLOWED_GEMINI_MODELS.indexOf(parsed.geminiModel) !== -1
            ? parsed.geminiModel
            : fallback.geminiModel,
        safetyMode:
          ALLOWED_SAFETY_MODES.indexOf(parsed.safetyMode) !== -1
            ? parsed.safetyMode
            : fallback.safetyMode,
        webSearchEnabled:
          typeof parsed.webSearchEnabled === 'boolean'
            ? parsed.webSearchEnabled
            : fallback.webSearchEnabled
      };
    } catch (_) {
      return fallback;
    }
  }

  App.state = {
    view: 'prehled',
    connected: false,
    lastScanError: '',
    lastScanNote: '',
    settings: loadSettings(),
    modules: [],
    activeModuleId: null,
    controllerTab: '02',
    selectCategory: 'installed',
    autoScanSelectedId: null,
    autoScanRunning: false,
    autoScanDoneCount: 0,
    sriPreset: 'fixed',
    sriRemainingKm: null,
    sriRemainingDays: null,
    epbOpen: null,
    batteryTech: 'AGM',
    batteryAh: '',
    batteryBrand: 'Varta',
    faults: [],
    faultFilter: 'all',
    selectedFaultCode: null,
    selectedChannelId: null,
    channels: [],
    liveRunning: false,
    checkedSteps: {},
    qa: [],
    chatMessages: [],
    historyRecords: [],
    selectedHistoryId: null,
    historyQuery: '',
    exportTarget: 'current',
    isScanning: false,
    connCheckText: 'Kontrola komunikace zatím neproběhla.',
    connCheckOk: false,
    geminiKeySaved: false,
    geminiKeyMasked: '',
    availablePorts: [],
    ftdiDriverHint: '',
    pendingAction: null
  };

  App.getModule = function (id) {
    if (!id) return null;
    const key = String(id).trim().toUpperCase();
    return (
      App.state.modules.find(function (m) {
        return String(m.id).toUpperCase() === key;
      }) || null
    );
  };

  App.getActiveModule = function () {
    return App.getModule(App.state.activeModuleId) || App.state.modules[0] || null;
  };

  App.getInstalledModules = function () {
    return App.state.modules.filter(function (m) {
      return Boolean(m && m.installed);
    });
  };

  App.getTotalFaultCount = function () {
    return App.getInstalledModules().reduce(function (sum, mod) {
      return sum + (Array.isArray(mod.faults) ? mod.faults.length : 0);
    }, 0);
  };

  App.clearModuleFaults = function (id) {
    const mod = App.getModule(id || App.state.activeModuleId);
    if (!mod || !mod.installed || !Array.isArray(mod.faults)) return 0;
    const removed = mod.faults.length;
    mod.faults.length = 0;
    if (mod.id === '01') {
      App.state.faults = mod.faults;
      App.state.selectedFaultCode = null;
    }
    return removed;
  };

  App.clearAllFaults = function () {
    let removed = 0;
    App.getInstalledModules().forEach(function (mod) {
      if (Array.isArray(mod.faults)) {
        removed += mod.faults.length;
        mod.faults.length = 0;
      }
    });
    const m01 = App.getModule('01');
    App.state.faults = m01 && Array.isArray(m01.faults) ? m01.faults : [];
    App.state.selectedFaultCode = null;
    return removed;
  };

  App.saveSettings = function () {
    try {
      if (typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(App.STORAGE_KEY, JSON.stringify(App.state.settings));
      }
    } catch (_) {
      // Ignore storage quota or sandbox restrictions
    }
    if (App.bridge && typeof App.bridge.saveSettings === 'function') {
      App.bridge.saveSettings(App.state.settings).catch(function () {});
    }
  };

  App.resetSettings = function () {
    App.state.settings = Object.assign({}, App.DEFAULT_SETTINGS);
    App.state.connCheckText = 'Kontrola komunikace zatím neproběhla.';
    App.state.connCheckOk = false;
    App.saveSettings();
  };

  /* ------------------------------------------------------------------------
     Persistent Gliding Spring Selection Helpers
     ------------------------------------------------------------------------ */

  function ensureGliderEl(containerEl, className) {
    let el = containerEl.querySelector(':scope > .' + className);
    if (!el) {
      el = document.createElement('span');
      el.className = className;
      el.setAttribute('aria-hidden', 'true');
      containerEl.insertBefore(el, containerEl.firstChild);
    }
    return el;
  }

  App.syncHorizontalGlider = function (containerEl, activeEl, immediate) {
    if (!containerEl) return null;
    const thumb = ensureGliderEl(containerEl, 'glider-thumb');
    if (!activeEl || activeEl.offsetWidth === 0 || !containerEl.contains(activeEl)) {
      thumb.style.opacity = '0';
      thumb.dataset.ready = '0';
      return thumb;
    }

    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    const shouldSnap = Boolean(immediate) || thumb.dataset.ready !== '1';

    if (shouldSnap) {
      thumb.style.transition = 'none';
      thumb.style.transform = 'translate3d(' + left + 'px, 0, 0)';
      thumb.style.width = width + 'px';
      thumb.style.opacity = '1';
      thumb.getBoundingClientRect();
      thumb.style.transition = '';
    } else {
      thumb.style.transform = 'translate3d(' + left + 'px, 0, 0)';
      thumb.style.width = width + 'px';
      thumb.style.opacity = '1';
    }
    thumb.dataset.ready = '1';
    return thumb;
  };

  App.syncVerticalGlider = function (containerEl, activeEl, immediate) {
    if (!containerEl) return null;
    const glider = ensureGliderEl(containerEl, 'list-glider');
    if (!activeEl || activeEl.offsetHeight === 0 || !containerEl.contains(activeEl)) {
      glider.style.opacity = '0';
      glider.dataset.ready = '0';
      return glider;
    }

    const top = activeEl.offsetTop;
    const height = activeEl.offsetHeight;
    const shouldSnap = Boolean(immediate) || glider.dataset.ready !== '1';

    if (shouldSnap) {
      glider.style.transition = 'none';
      glider.style.transform = 'translate3d(0, ' + top + 'px, 0)';
      glider.style.height = height + 'px';
      glider.style.opacity = '1';
      glider.getBoundingClientRect();
      glider.style.transition = '';
    } else {
      glider.style.transform = 'translate3d(0, ' + top + 'px, 0)';
      glider.style.height = height + 'px';
      glider.style.opacity = '1';
    }
    glider.dataset.ready = '1';
    return glider;
  };

  App.observeGlider = function (containerEl, getActiveEl, axis) {
    if (!containerEl || typeof getActiveEl !== 'function') return;
    if (typeof window.ResizeObserver !== 'function') return;

    const existing = gliderObservers.get(containerEl);
    if (existing) {
      existing.getActiveEl = getActiveEl;
      existing.axis = axis === 'y' ? 'y' : 'x';
      return;
    }

    const entry = {
      getActiveEl,
      axis: axis === 'y' ? 'y' : 'x',
      observer: null
    };

    const observer = new window.ResizeObserver(function () {
      const target = entry.getActiveEl();
      if (entry.axis === 'y') {
        App.syncVerticalGlider(containerEl, target, true);
      } else {
        App.syncHorizontalGlider(containerEl, target, true);
      }
    });

    entry.observer = observer;
    gliderObservers.set(containerEl, entry);
    observer.observe(containerEl);
  };

  /* ------------------------------------------------------------------------
     Number Formatting & Unit Conversion
     ------------------------------------------------------------------------ */

  App.fmtNum = function (val, dec) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    const d = typeof dec === 'number' ? dec : 0;
    const normalized = Math.abs(n) < 1e-9 ? 0 : n;
    return normalized.toFixed(d).replace('.', ',');
  };

  App.convertPressure = function (barVal) {
    const unit = App.state.settings.pressureUnit;
    const bar = Number(barVal);
    if (!Number.isFinite(bar)) return { num: NaN, text: '—', unit, dec: 0 };
    if (unit === 'kPa') {
      const num = bar * 100;
      return { num, text: App.fmtNum(num, 0) + ' kPa', unit: 'kPa', dec: 0 };
    }
    if (unit === 'psi') {
      const num = bar * 14.5038;
      return { num, text: App.fmtNum(num, 1) + ' psi', unit: 'psi', dec: 1 };
    }
    return { num: bar, text: App.fmtNum(bar, 2) + ' bar', unit: 'bar', dec: 2 };
  };

  App.convertTemp = function (cVal) {
    const c = Number(cVal);
    if (!Number.isFinite(c)) return { num: NaN, text: '—', unit: '°C', dec: 0 };
    if (App.state.settings.tempUnit === 'F') {
      const num = (c * 9) / 5 + 32;
      return { num, text: App.fmtNum(num, 0) + ' °F', unit: '°F', dec: 0 };
    }
    return { num: c, text: App.fmtNum(c, 0) + ' °C', unit: '°C', dec: 0 };
  };

  App.formatChannelNumber = function (ch, val) {
    const v = val === undefined ? ch.value : val;
    if (ch.kind === 'pressure') {
      const p = App.convertPressure(v);
      return App.fmtNum(p.num, p.dec);
    }
    if (ch.kind === 'temp') {
      const t = App.convertTemp(v);
      return App.fmtNum(t.num, t.dec);
    }
    return App.fmtNum(v, ch.dec);
  };

  App.formatChannelValue = function (ch, val) {
    const v = val === undefined ? ch.value : val;
    if (ch.kind === 'pressure') return App.convertPressure(v).text;
    if (ch.kind === 'temp') return App.convertTemp(v).text;
    return App.fmtNum(v, ch.dec) + ' ' + (ch.unit || '');
  };

  App.formatChannelNorm = function (ch) {
    if (ch.normText) return ch.normText;
    if (typeof ch.target === 'number') {
      return 'požadavek ' + App.convertPressure(ch.target).text;
    }
    return 'živá hodnota';
  };

  function clampPct(v) {
    return Math.max(0, Math.min(100, v));
  }

  function pctInScale(val, ch) {
    const span = (ch.scaleMax || 100) - (ch.scaleMin || 0);
    if (!Number.isFinite(span) || span <= 0) return 50;
    return clampPct(((val - (ch.scaleMin || 0)) / span) * 100);
  }

  App.calcMarkerPct = function (ch) {
    const raw = pctInScale(ch.value, ch);
    return Math.max(3, Math.min(97, raw));
  };

  App.getSummaryText = function () {
    if (!App.state.connected || App.state.modules.length === 0) {
      return 'Připojte diagnostický kabel k vozidlu a spusťte Auto-Scan.';
    }
    const faults = Array.isArray(App.state.faults) ? App.state.faults : [];
    if (faults.length === 0) {
      return 'V paměti závad nejsou aktuálně žádné aktivní chyby.';
    }
    const codes = faults.map(function (f) { return f.code; }).join(', ');
    return 'V paměti závad jsou zaznamenány kódy: ' + codes + '. Podrobnosti a ověřený postup vyřešíte v záložce Chat.';
  };

  App.buildQaAnswer = function () {
    return 'Pro dotazy k aktuálnímu stavu vozidla použijte záložku Chat.';
  };

  App.generateReply = function () {
    return '';
  };

  App.nowTimeStr = function () {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  };

  App.escapeHtml = function (str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  App.maybeBeep = function () {
    if (!App.state.settings.soundAlert) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
      osc.onended = function () {
        if (typeof ctx.close === 'function') ctx.close().catch(function () {});
      };
    } catch (_) {
      // Ignore audio restrictions
    }
  };

  App.buildAutoScanText = function () {
    const v = App.VEHICLE;
    const s = App.state.settings;
    const header = [
      'AUTODIAG — PROTOKOL AUTO-SCAN',
      '=============================',
      'Datum:        ' + App.nowTimeStr(),
      'VIN:          ' + (v.vin || '—'),
      'Vozidlo:      ' + (v.name || 'Nepřipojeno k vozidlu'),
      'WSC:          ' + (s.wsc || '73430'),
      'Rozhraní:     ' + s.adapter + ' (' + s.port + ')',
      '',
      'NAČTENÉ ŘÍDICÍ JEDNOTKY',
      '-----------------------'
    ];

    const mods = App.getInstalledModules();
    const tableRows = mods.length
      ? mods.map(function (mod) {
          const addr = mod.id + '-' + mod.name;
          const padded = addr + ' '.repeat(Math.max(2, 28 - addr.length));
          const fCount = Array.isArray(mod.faults) ? mod.faults.length : 0;
          if (fCount > 0) return padded + 'Chyby ' + fCount + ' (' + (mod.sw || '—') + ')';
          return padded + 'OK 0000 (' + (mod.sw || '—') + ')';
        })
      : ['(Žádné jednotky nebyly zatím načteny)'];

    const detailBlocks = [];
    mods.forEach(function (mod) {
      detailBlocks.push('');
      detailBlocks.push('-------------------------------------------------------------------------------');
      detailBlocks.push('Adresa ' + mod.id + ': ' + mod.name);
      detailBlocks.push('   SW: ' + (mod.sw || '—') + '    HW: ' + (mod.hw || '—'));
      detailBlocks.push('   Protokol: ' + (mod.protocol || '—'));
      const faults = Array.isArray(mod.faults) ? mod.faults : [];
      if (faults.length === 0) {
        detailBlocks.push('   0000 — Nebyla nalezena žádná závada.');
      } else {
        detailBlocks.push('   Nalezeny chyby: ' + faults.length);
        faults.forEach(function (f) {
          detailBlocks.push('   ' + f.code + ' — ' + f.title + ' [' + (f.sevLabel || '') + ']');
        });
      }
    });

    const liveLines = App.state.channels.length
      ? App.state.channels.map(function (ch) {
          return '- ' + ch.name + ': ' + App.formatChannelValue(ch);
        })
      : ['(Žádné živé hodnoty nejsou k dispozici)'];

    return header
      .concat(tableRows)
      .concat(detailBlocks)
      .concat(['', 'MĚŘENÉ HODNOTY', '--------------'])
      .concat(liveLines)
      .concat(['', 'SHRNUTÍ', '-------', App.getSummaryText()])
      .join('\n');
  };

  App.buildExportContent = function (recordId) {
    const fmt = App.state.settings.exportFormat === 'json' ? 'json' : 'txt';
    const isCurrent = !recordId || recordId === 'current';
    const rec = isCurrent
      ? null
      : App.state.historyRecords.find(function (r) {
          return r.id === recordId;
        });

    if (rec) {
      const boostText = rec.boostBar != null ? App.convertPressure(rec.boostBar).text : '—';
      const waterText = rec.waterC != null ? App.convertTemp(rec.waterC).text : '—';
      const voltText = rec.volt != null ? App.fmtNum(rec.volt, 1) + ' V' : '—';
      const dpfText = rec.dpfPct != null ? App.fmtNum(rec.dpfPct, 0) + ' %' : '—';
      const wsc = App.state.settings.wsc || '73430';

      if (fmt === 'json') {
        return {
          ext: 'json',
          mime: 'application/json;charset=utf-8',
          text: JSON.stringify(
            {
              app: 'Autodiag',
              type: 'history-protocol',
              id: rec.id,
              date: rec.date,
              vehicle: rec.vehicle,
              vin: rec.vin || '',
              mileage: rec.mileage || '—',
              wsc,
              adapter: rec.adapter,
              port: rec.port,
              faults: Array.isArray(rec.faults) ? rec.faults.slice() : [],
              values: { boost: boostText, dpf: dpfText, battery: voltText, waterTemp: waterText },
              comparison: rec.trend || ''
            },
            null,
            2
          )
        };
      }

      const lines = [
        'AUTODIAG — ULOŽENÝ PROTOKOL',
        '===========================',
        'Datum:        ' + rec.date,
        'Vozidlo:      ' + rec.vehicle,
        'VIN:          ' + (rec.vin || '—'),
        'WSC:          ' + wsc,
        'Rozhraní:     ' + rec.adapter + ' (' + rec.port + ')',
        '',
        'ZAZNAMENANÉ CHYBY',
        '-----------------',
        rec.faults && rec.faults.length ? rec.faults.join(', ') : '0000 — Bez aktivních závad v paměti',
        '',
        'KLÍČOVÉ HODNOTY',
        '---------------',
        'Tlak (MAP):        ' + boostText,
        'Zaplnění DPF:      ' + dpfText,
        'Napětí baterie:    ' + voltText,
        'Teplota vody:      ' + waterText,
        '',
        'POZNÁMKA',
        '--------',
        rec.trend || ''
      ];
      return {
        ext: 'txt',
        mime: 'text/plain;charset=utf-8',
        text: lines.join('\n')
      };
    }

    if (fmt === 'json') {
      return {
        ext: 'json',
        mime: 'application/json;charset=utf-8',
        text: JSON.stringify(
          {
            app: 'Autodiag',
            type: 'auto-scan',
            connected: Boolean(App.state.connected),
            date: App.nowTimeStr(),
            vin: App.VEHICLE.vin || '',
            vehicle: App.VEHICLE.name,
            wsc: App.state.settings.wsc || '73430',
            adapter: App.state.settings.adapter,
            port: App.state.settings.port,
            modules: App.state.modules.map(function (mod) {
              return {
                id: mod.id,
                name: mod.name,
                installed: Boolean(mod.installed),
                sw: mod.sw,
                hw: mod.hw,
                faults: (mod.faults || []).map(function (f) { return f.code; })
              };
            }),
            channels: App.state.channels.map(function (ch) {
              return {
                id: ch.id,
                name: ch.name,
                value: App.formatChannelValue(ch),
                anomaly: Boolean(ch.anomaly)
              };
            }),
            summary: App.getSummaryText()
          },
          null,
          2
        )
      };
    }

    return {
      ext: 'txt',
      mime: 'text/plain;charset=utf-8',
      text: App.buildAutoScanText()
    };
  };

  App.renderCheckSvg = function () {
    return (
      '<svg class="check-svg" viewBox="0 0 14 14" width="14" height="14" fill="none" aria-hidden="true">' +
      '<path d="M2.5 7.4L5.6 10.5L11.5 3.7" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" pathLength="1"></path>' +
      '</svg>'
    );
  };

  App.renderGaugeRowsHtml = function (selectedId, markSelected) {
    return App.state.channels
      .map(function (ch) {
        const isSelected = Boolean(markSelected) && selectedId === ch.id;
        const markerPct = App.calcMarkerPct(ch);
        const normLabel = App.formatChannelNorm(ch) + (ch.anomaly ? ' · mimo normu' : '');

        const cls =
          'gauge-row' +
          (ch.anomaly ? ' anomaly' : '') +
          (isSelected ? ' selected' : '');
        const pressedAttr = markSelected
          ? ' aria-pressed="' + (isSelected ? 'true' : 'false') + '"'
          : '';

        return (
          '<button type="button" class="' +
          cls +
          '" data-channel="' +
          App.escapeHtml(ch.id) +
          '"' +
          pressedAttr +
          '>' +
          '<span class="g-info">' +
          '<span class="g-name">' +
          App.escapeHtml(ch.name) +
          '</span>' +
          '<span class="g-norm">' +
          App.escapeHtml(normLabel) +
          '</span>' +
          '</span>' +
          '<span class="track" aria-hidden="true">' +
          '<span class="track-marker' +
          (ch.anomaly ? ' bad' : '') +
          '" style="left:' +
          markerPct.toFixed(1) +
          '%"></span>' +
          '</span>' +
          '<span class="g-val mono">' +
          App.escapeHtml(App.formatChannelValue(ch)) +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  };
})();

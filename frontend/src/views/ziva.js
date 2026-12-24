(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  const SVG_W = 560;
  const SVG_H = 248;
  const PAD_L = 68;
  const PAD_R = 18;
  const PAD_T = 22;
  const PAD_B = 34;
  const PLOT_W = SVG_W - PAD_L - PAD_R;
  const PLOT_H = SVG_H - PAD_T - PAD_B;
  const PLOT_BOTTOM = PAD_T + PLOT_H;
  const PLOT_RIGHT = PAD_L + PLOT_W;

  const FUNC_TABS = [
    { id: '02', label: '02 · Paměť závad' },
    { id: '08', label: '08 · Měřené hodnoty' },
    { id: '15', label: '15 · Připravenost' },
    { id: '03', label: '03 · Akční členy' },
    { id: '04', label: '04 · Zákl. nastavení' },
    { id: '10', label: '10 · Přizpůsobení' }
  ];
  const VALID_TABS = FUNC_TABS.map(function (t) {
    return t.id;
  });

  const FAULT_FILTERS = [
    { id: 'all', label: 'Vše' },
    { id: 'high', label: 'Vysoká' },
    { id: 'med', label: 'Střední' }
  ];

  const PAUSE_ICON_SVG =
    '<svg class="ziva-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<rect x="3.5" y="2.5" width="3.2" height="11" rx="1" fill="currentColor"/>' +
    '<rect x="9.3" y="2.5" width="3.2" height="11" rx="1" fill="currentColor"/>' +
    '</svg>';

  const PLAY_ICON_SVG =
    '<svg class="ziva-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M4.2 2.8L12.8 8L4.2 13.2V2.8Z" fill="currentColor"/>' +
    '</svg>';

  const RESET_ICON_SVG =
    '<svg class="ziva-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M3.1 6.4A5.1 5.1 0 1 1 3.4 10.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '<path d="M2.6 3.5V6.6H5.7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  const DOWNLOAD_ICON_SVG =
    '<svg class="ziva-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M8 2.5V10.2M8 10.2L4.9 7.1M8 10.2L11.1 7.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.8 11.4V12.5A1.2 1.2 0 0 0 4 13.7H12A1.2 1.2 0 0 0 13.2 12.5V11.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '</svg>';

  const TRASH_ICON_SVG =
    '<svg class="ziva-btn-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M2.8 4.4H13.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '<path d="M6 2.6H10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '<path d="M4.2 4.4L4.8 12.6A1.1 1.1 0 0 0 5.9 13.6H10.1A1.1 1.1 0 0 0 11.2 12.6L11.8 4.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  const CHART_SCALES = {
    rpm: { min: 600, max: 1050, ticks: [600, 750, 900, 1050] },
    water: { min: 60, max: 110, ticks: [60, 70, 80, 90, 100, 110] },
    oil: { min: 60, max: 120, ticks: [60, 80, 100, 120] },
    boost: { min: 0.7, max: 1.7, ticks: [0.7, 0.95, 1.2, 1.45, 1.7] },
    volt: { min: 12.0, max: 15.2, ticks: [12.0, 12.8, 13.6, 14.4, 15.2] },
    dpf: { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] }
  };

  /* Persistent per-panel state */
  let mountedSubKey = '';
  let funcNavPositioned = false;
  let lastFuncTab = null;

  let faultFilterPositioned = false;
  let lastFaultFilter = null;
  let faultGliderState = { positioned: false, lastId: null, lastTop: -1, lastH: -1, glideEndAt: 0 };
  let lastFaultSig = '';
  let lastDetailCode = null;
  let lastDetailModId = null;

  let channelGliderState = { positioned: false, lastId: null, lastTop: -1, lastH: -1, glideEndAt: 0 };
  let lastToggleRunning = null;
  let lastLegendKey = '';

  function esc(val) {
    return typeof App.escapeHtml === 'function' ? App.escapeHtml(val) : String(val == null ? '' : val);
  }

  function activeModule() {
    if (typeof App.getActiveModule === 'function') {
      return App.getActiveModule();
    }
    const list = (App.state && App.state.modules) || [];
    const targetId = App.state && App.state.activeModuleId;
    if (!targetId) return list[0] || null;
    return (
      list.find(function (item) {
        return item.id === targetId;
      }) ||
      list[0] ||
      null
    );
  }

  function activeTab() {
    const raw = (App.state && App.state.controllerTab) || '02';
    const tab = VALID_TABS.indexOf(raw) !== -1 ? raw : '02';
    if (App.state) App.state.controllerTab = tab;
    return tab;
  }

  function activeFaultFilter() {
    const raw = (App.state && App.state.faultFilter) || 'all';
    const ok = raw === 'high' || raw === 'med' ? raw : 'all';
    if (App.state) App.state.faultFilter = ok;
    return ok;
  }

  function faultCountText(count) {
    if (count === 0) return '0 aktivních závad';
    if (count === 1) return '1 aktivní závada';
    if (count >= 2 && count <= 4) return count + ' aktivní závady';
    return count + ' aktivních závad';
  }

  function channelCountLabel(count) {
    if (count === 1) return '1 kanál';
    if (count >= 2 && count <= 4) return count + ' kanály';
    return count + ' kanálů';
  }

  function formatIntervalMs(ms) {
    const num = Math.max(200, Math.round(Number(ms) || 500));
    const grouped = String(num).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
    return 'Interval ' + grouped + '\u00A0ms';
  }

  function formatRelativeSec(seconds) {
    if (seconds <= 0.05) return 'Nyní';
    const rounded = Math.round(seconds);
    const valText =
      Math.abs(seconds - rounded) < 0.05 ? String(rounded) : App.fmtNum(seconds, 1);
    return '\u2212' + valText + '\u00A0s';
  }

  function capitalizeFirst(str) {
    const s = String(str || '').trim();
    if (!s) return '';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function getDisplayUnit(ch) {
    if (ch.kind === 'pressure') return App.convertPressure(ch.value).unit;
    if (ch.kind === 'temp') return App.convertTemp(ch.value).unit;
    return ch.unit || '';
  }

  function getSelectedChannel() {
    const channels = (App.state && App.state.channels) || [];
    if (!channels.length) return null;
    const found = channels.find(function (c) {
      return c.id === App.state.selectedChannelId;
    });
    if (found) return found;
    App.state.selectedChannelId = channels[0].id;
    return channels[0];
  }

  function pctInScale(val, ch) {
    const span = ch.scaleMax - ch.scaleMin;
    if (!Number.isFinite(span) || span <= 0) return 50;
    return Math.max(0, Math.min(100, ((val - ch.scaleMin) / span) * 100));
  }

  function nowMs() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  /* ========================================================================
     SVG Live Chart Builder (01 · Motor / 08 · Měřené hodnoty)
     ======================================================================== */

  function getChartDomain(ch, points) {
    const preset = CHART_SCALES[ch.id];
    let min = preset ? preset.min : ch.scaleMin;
    let max = preset ? preset.max : ch.scaleMax;
    let ticks = preset ? preset.ticks.slice() : null;

    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
      min = 0;
      max = 100;
      ticks = [0, 25, 50, 75, 100];
    }

    const ptMin = Math.min.apply(null, points);
    const ptMax = Math.max.apply(null, points);
    let expanded = false;

    if (ptMin < min) {
      min = ptMin - (max - min) * 0.08;
      expanded = true;
    }
    if (ptMax > max) {
      max = ptMax + (max - min) * 0.08;
      expanded = true;
    }
    if (typeof ch.target === 'number') {
      if (ch.target < min) {
        min = ch.target - (max - min) * 0.1;
        expanded = true;
      }
      if (ch.target > max) {
        max = ch.target + (max - min) * 0.1;
        expanded = true;
      }
    }

    if (!ticks || expanded) {
      const steps = 4;
      ticks = [];
      for (let i = 0; i <= steps; i += 1) {
        ticks.push(min + ((max - min) * i) / steps);
      }
    }

    return { min: min, max: max, ticks: ticks };
  }

  function yForValue(val, domain) {
    const ratio = (val - domain.min) / (domain.max - domain.min);
    const clamped = Math.max(0, Math.min(1, ratio));
    return PLOT_BOTTOM - clamped * PLOT_H;
  }

  function buildChartSvgMarkup(ch) {
    const rawHistory = Array.isArray(ch.history) && ch.history.length ? ch.history : [ch.value];
    const points = rawHistory.slice();
    const isAnomaly = Boolean(ch.anomaly);
    const domain = getChartDomain(ch, points);
    const count = points.length;
    const strokeVar = isAnomaly ? 'var(--red)' : 'var(--green)';
    const seriesCls = isAnomaly ? 'is-anomaly' : 'is-nominal';

    const coords = points.map(function (val, idx) {
      const x = count <= 1 ? PLOT_RIGHT : PAD_L + (idx / (count - 1)) * PLOT_W;
      const y = yForValue(val, domain);
      return { x: x, y: y };
    });

    const polyPoints = coords
      .map(function (p) {
        return p.x.toFixed(1) + ',' + p.y.toFixed(1);
      })
      .join(' ');

    const firstPt = coords[0];
    const lastPt = coords[coords.length - 1];
    const linePath = coords
      .map(function (p, idx) {
        return (idx === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1);
      })
      .join(' ');
    const areaPath =
      linePath +
      ' L' +
      lastPt.x.toFixed(1) +
      ' ' +
      PLOT_BOTTOM.toFixed(1) +
      ' L' +
      firstPt.x.toFixed(1) +
      ' ' +
      PLOT_BOTTOM.toFixed(1) +
      ' Z';

    const gridHtml = domain.ticks
      .map(function (tickVal) {
        const y = yForValue(tickVal, domain);
        const label = esc(App.formatChannelNumber(ch, tickVal));
        return (
          '<line class="ziva-grid-line" x1="' +
          PAD_L +
          '" y1="' +
          y.toFixed(1) +
          '" x2="' +
          PLOT_RIGHT +
          '" y2="' +
          y.toFixed(1) +
          '"/>' +
          '<text class="ziva-axis-label" font-size="13" x="' +
          (PAD_L - 10) +
          '" y="' +
          (y + 4.5).toFixed(1) +
          '" text-anchor="end">' +
          label +
          '</text>'
        );
      })
      .join('');

    let refHtml = '';
    if (isAnomaly && typeof ch.target === 'number') {
      const targetY = yForValue(ch.target, domain);
      const targetText = esc(App.formatChannelValue(ch, ch.target));
      const leftCoords = coords.slice(0, Math.max(4, Math.floor(count * 0.28)));
      const collidesAbove = leftCoords.some(function (p) {
        return Math.abs(p.y - (targetY - 12)) < 16;
      });
      const labelY = targetY - 19 >= PAD_T && !collidesAbove ? targetY - 8 : targetY + 17;
      refHtml =
        '<line class="ziva-target-line" x1="' +
        PAD_L +
        '" y1="' +
        targetY.toFixed(1) +
        '" x2="' +
        PLOT_RIGHT +
        '" y2="' +
        targetY.toFixed(1) +
        '"/>' +
        '<text class="ziva-target-label" font-size="13" x="' +
        (PAD_L + 4) +
        '" y="' +
        labelY.toFixed(1) +
        '" text-anchor="start">' +
        targetText +
        '</text>';
    } else if (typeof ch.normMin === 'number' && typeof ch.normMax === 'number') {
      const yTop = yForValue(ch.normMax, domain);
      const yBot = yForValue(ch.normMin, domain);
      const bandH = Math.max(0, yBot - yTop);
      const showTopEdge = ch.normMax < domain.max;
      const showBotEdge = ch.normMin > domain.min;
      refHtml =
        '<rect class="ziva-norm-band" x="' +
        PAD_L +
        '" y="' +
        yTop.toFixed(1) +
        '" width="' +
        PLOT_W +
        '" height="' +
        bandH.toFixed(1) +
        '"/>' +
        (showTopEdge
          ? '<line class="ziva-norm-edge" x1="' +
            PAD_L +
            '" y1="' +
            yTop.toFixed(1) +
            '" x2="' +
            PLOT_RIGHT +
            '" y2="' +
            yTop.toFixed(1) +
            '"/>'
          : '') +
        (showBotEdge
          ? '<line class="ziva-norm-edge" x1="' +
            PAD_L +
            '" y1="' +
            yBot.toFixed(1) +
            '" x2="' +
            PLOT_RIGHT +
            '" y2="' +
            yBot.toFixed(1) +
            '"/>'
          : '');
    }

    const intervalMs = Math.max(200, Number((App.state.settings && App.state.settings.interval) || 500));
    const totalSec = (Math.max(0, count - 1) * intervalMs) / 1000;
    const midX = PAD_L + PLOT_W / 2;
    const xAxisY = SVG_H - 10;
    const xLabelsHtml =
      '<text class="ziva-axis-label" font-size="13" x="' +
      PAD_L +
      '" y="' +
      xAxisY +
      '" text-anchor="start">' +
      esc(formatRelativeSec(totalSec)) +
      '</text>' +
      '<text class="ziva-axis-label" font-size="13" x="' +
      midX.toFixed(1) +
      '" y="' +
      xAxisY +
      '" text-anchor="middle">' +
      esc(formatRelativeSec(totalSec / 2)) +
      '</text>' +
      '<text class="ziva-axis-label" font-size="13" x="' +
      PLOT_RIGHT +
      '" y="' +
      xAxisY +
      '" text-anchor="end">Nyní</text>';

    const endMarkerHtml =
      '<rect class="ziva-end-marker ' +
      seriesCls +
      '" x="' +
      (lastPt.x - 4).toFixed(1) +
      '" y="' +
      (lastPt.y - 4).toFixed(1) +
      '" width="8" height="8" rx="2" ry="2"/>';

    const gradId = 'ziva-area-grad';
    const defsHtml =
      '<defs>' +
      '<linearGradient id="' +
      gradId +
      '" x1="0" y1="' +
      PAD_T +
      '" x2="0" y2="' +
      PLOT_BOTTOM +
      '" gradientUnits="userSpaceOnUse">' +
      '<stop class="ziva-area-top" offset="0%" stop-color="' +
      strokeVar +
      '"/>' +
      '<stop class="ziva-area-bottom" offset="100%" stop-color="' +
      strokeVar +
      '"/>' +
      '</linearGradient>' +
      '</defs>';

    return (
      defsHtml +
      gridHtml +
      refHtml +
      '<path class="ziva-area-path ' +
      seriesCls +
      '" d="' +
      areaPath +
      '" fill="url(#' +
      gradId +
      ')"/>' +
      '<polyline class="ziva-series-line ' +
      seriesCls +
      '" points="' +
      polyPoints +
      '"/>' +
      endMarkerHtml +
      xLabelsHtml
    );
  }

  function buildLegendMarkup(ch) {
    const isAnomaly = Boolean(ch.anomaly);
    const unit = getDisplayUnit(ch);
    const refText = capitalizeFirst(App.formatChannelNorm(ch));
    const refSwatchCls =
      isAnomaly && typeof ch.target === 'number' ? 'ziva-swatch-dash' : 'ziva-swatch-band';

    return (
      '<span class="ziva-legend-item">' +
      '<span class="ziva-swatch-line' +
      (isAnomaly ? ' is-anomaly' : '') +
      '" aria-hidden="true"></span>' +
      '<span>Naměřený průběh (' +
      esc(unit) +
      ')</span>' +
      '</span>' +
      '<span class="ziva-legend-item">' +
      '<span class="' +
      refSwatchCls +
      '" aria-hidden="true"></span>' +
      '<span>' +
      esc(refText) +
      '</span>' +
      '</span>'
    );
  }

  function downloadCsvLog(mod) {
    const channels = (App.state && App.state.channels) || [];
    if (!channels.length) return;

    const intervalMs = Math.max(200, Number((App.state.settings && App.state.settings.interval) || 500));
    const maxLen = channels.reduce(function (acc, c) {
      const len = Array.isArray(c.history) ? c.history.length : 1;
      return Math.max(acc, len);
    }, 0);

    const headerCols = ['Cas_rel_s'].concat(
      channels.map(function (c) {
        return c.name + ' (' + getDisplayUnit(c) + ')';
      })
    );
    const rows = [headerCols.join(';')];

    for (let i = 0; i < maxLen; i += 1) {
      const relSec = -((maxLen - 1 - i) * intervalMs) / 1000;
      const cols = [App.fmtNum(relSec, 1)];
      for (let j = 0; j < channels.length; j += 1) {
        const ch = channels[j];
        const hist = Array.isArray(ch.history) && ch.history.length ? ch.history : [ch.value];
        const offset = maxLen - hist.length;
        const val = i >= offset ? hist[i - offset] : hist[0];
        cols.push(App.formatChannelNumber(ch, val));
      }
      rows.push(cols.join(';'));
    }

    const csvText = '\uFEFF' + rows.join('\r\n');
    const filename = 'autodiag-' + String((mod && mod.id) || '01').toLowerCase() + '-log.csv';
    try {
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1000);
      if (typeof App.showToast === 'function') {
        App.showToast('Log uložen: ' + filename);
      }
    } catch (_err) {
      if (typeof App.showToast === 'function') {
        App.showToast('Uložení CSV se nezdařilo.');
      }
    }
  }

  /* ========================================================================
     Shared Vertical Glider Helper (Live channels & Fault list)
     ======================================================================== */

  function syncVerticalGliderSafe(listEl, activeRow, state, isAnomaly, forceImmediate, isLiveTick) {
    if (!listEl || typeof App.syncVerticalGlider !== 'function') return;

    const gliderEl = listEl.querySelector(':scope > .list-glider');
    if (gliderEl) {
      gliderEl.classList.toggle('is-anomaly', Boolean(isAnomaly));
    }

    if (!activeRow || activeRow.offsetHeight === 0) {
      state.positioned = false;
      App.syncVerticalGlider(listEl, null, true);
      return;
    }

    const nextId = activeRow.dataset.channel || activeRow.dataset.code || '';
    const nextTop = activeRow.offsetTop;
    const nextH = activeRow.offsetHeight;
    const gliderHidden = Boolean(gliderEl && gliderEl.style.opacity === '0');
    const changedItem = nextId !== state.lastId;
    const changedGeom =
      Math.abs(nextTop - state.lastTop) > 0.5 || Math.abs(nextH - state.lastH) > 0.5;

    if (isLiveTick && state.positioned && !gliderHidden && !changedItem && !changedGeom) {
      return;
    }

    const now = nowMs();
    const shouldSnap = Boolean(
      forceImmediate ||
        !state.positioned ||
        gliderHidden ||
        (!changedItem && changedGeom && now >= state.glideEndAt)
    );

    if (isLiveTick && changedGeom && !changedItem && now < state.glideEndAt) {
      App.syncVerticalGlider(listEl, activeRow, false);
    } else {
      App.syncVerticalGlider(listEl, activeRow, shouldSnap);
    }

    state.positioned = true;
    state.lastId = nextId;
    state.lastTop = nextTop;
    state.lastH = nextH;
    if (!shouldSnap && changedItem) {
      state.glideEndAt = now + 280;
    }
  }

  /* ========================================================================
     Sub-tab 02 · Paměť závad
     ======================================================================== */

  function mountFaultSubtab(subRoot) {
    subRoot.innerHTML =
      '<div class="ziva-fault-grid">' +
      '<section class="mac-card ziva-fault-list-card" aria-label="Paměť závad">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">Paměť závad</h2>' +
      '<p class="mac-note" data-ziva-role="fault-count"></p>' +
      '</div>' +
      '<div class="ziva-fault-toolbar">' +
      '<div class="mac-seg ziva-fault-filter" id="ctrl-fault-filter" role="group" aria-label="Filtr závažnosti">' +
      '<span class="glider-thumb" aria-hidden="true"></span>' +
      FAULT_FILTERS.map(function (f) {
        return (
          '<button type="button" class="mac-seg-btn" data-filter="' +
          f.id +
          '" aria-pressed="false">' +
          esc(f.label) +
          '</button>'
        );
      }).join('') +
      '</div>' +
      '</div>' +
      '<div class="glider-list ziva-fault-list" id="ctrl-fault-list">' +
      '<span class="list-glider" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="mac-empty ziva-fault-empty" data-ziva-role="fault-list-empty" hidden></div>' +
      '<div class="ziva-fault-actions">' +
      '<button type="button" class="mac-btn mac-btn-danger mac-btn-sm" data-ziva-action="clear-module-faults">' +
      TRASH_ICON_SVG +
      '<span>05 · Vymazat závady</span>' +
      '</button>' +
      '</div>' +
      '</section>' +
      '<div class="ziva-fault-right">' +
      '<section class="mac-card ziva-fault-detail" data-ziva-role="fault-detail" aria-label="Detail závady"></section>' +
      '<section class="mac-card ziva-guide-card" data-ziva-role="guide-card" aria-label="Doporučený postup" hidden>' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">Doporučený postup</h2>' +
      '<p class="mac-note" data-ziva-role="guide-progress"></p>' +
      '</div>' +
      '<p class="ziva-guide-summary" data-ziva-role="guide-summary"></p>' +
      '<div class="ziva-guide-steps" data-ziva-role="guide-steps"></div>' +
      '</section>' +
      '</div>' +
      '</div>';

    faultFilterPositioned = false;
    lastFaultFilter = null;
    faultGliderState = { positioned: false, lastId: null, lastTop: -1, lastH: -1, glideEndAt: 0 };
    lastFaultSig = '';
    lastDetailCode = null;
    lastDetailModId = null;

    const filterEl = subRoot.querySelector('#ctrl-fault-filter');
    if (filterEl && typeof App.observeGlider === 'function') {
      App.observeGlider(
        filterEl,
        function () {
          return filterEl.querySelector('.mac-seg-btn.active');
        },
        'x'
      );
    }

    const listEl = subRoot.querySelector('#ctrl-fault-list');
    if (listEl && typeof App.observeGlider === 'function') {
      App.observeGlider(
        listEl,
        function () {
          return listEl.querySelector('.ctrl-fault-row.is-selected');
        },
        'y'
      );
    }

    const guideStepsEl = subRoot.querySelector('[data-ziva-role="guide-steps"]');
    if (guideStepsEl && Array.isArray(App.GUIDE_STEPS)) {
      guideStepsEl.innerHTML = App.GUIDE_STEPS.map(function (step) {
        return (
          '<button type="button" class="ziva-guide-step" data-step-id="' +
          step.id +
          '" aria-pressed="false">' +
          '<span class="ziva-guide-check" aria-hidden="true">' +
          (typeof App.renderCheckSvg === 'function' ? App.renderCheckSvg() : '') +
          '</span>' +
          '<span class="ziva-guide-body">' +
          '<span class="ziva-guide-title">' +
          step.id +
          '. ' +
          esc(step.title) +
          '</span>' +
          '<span class="ziva-guide-tool">' +
          esc(step.tool) +
          '</span>' +
          '</span>' +
          '</button>'
        );
      }).join('');
    }
  }

  function renderFaultRows(listEl, faults, selectedCode, modId) {
    let gliderEl = listEl.querySelector(':scope > .list-glider');
    if (!gliderEl) {
      gliderEl = document.createElement('span');
      gliderEl.className = 'list-glider';
      gliderEl.setAttribute('aria-hidden', 'true');
      listEl.insertBefore(gliderEl, listEl.firstChild);
    }

    const sig =
      modId +
      '|' +
      faults
        .map(function (f) {
          return f.code + ':' + f.sev;
        })
        .join(',');

    if (sig !== lastFaultSig) {
      const oldRows = listEl.querySelectorAll(':scope > .ctrl-fault-row');
      for (let i = 0; i < oldRows.length; i += 1) {
        oldRows[i].remove();
      }

      const fragHtml = faults
        .map(function (f) {
          const badgeCls = f.sev === 'high' ? 'mac-badge-high' : 'mac-badge-med';
          return (
            '<button type="button" class="ctrl-fault-row" data-code="' +
            esc(f.code) +
            '" aria-pressed="false">' +
            '<span class="ctrl-fault-row-top">' +
            '<span class="ctrl-fault-code mono">' +
            esc(f.code) +
            '</span>' +
            '<span class="mac-badge ' +
            badgeCls +
            '">' +
            esc(f.sevLabel || (f.sev === 'high' ? 'Vysoká' : 'Střední')) +
            '</span>' +
            '</span>' +
            '<span class="ctrl-fault-title">' +
            esc(f.title) +
            '</span>' +
            '<span class="ctrl-fault-meta">' +
            esc(f.occurrences || '1×') +
            ' · ' +
            esc(f.mileage || '—') +
            '</span>' +
            '</button>'
          );
        })
        .join('');

      if (fragHtml) {
        listEl.insertAdjacentHTML('beforeend', fragHtml);
      }

      lastFaultSig = sig;
      faultGliderState.positioned = false;
      faultGliderState.lastId = null;
    }

    const rows = listEl.querySelectorAll(':scope > .ctrl-fault-row');
    let activeRow = null;
    for (let j = 0; j < rows.length; j += 1) {
      const row = rows[j];
      const isSelected = row.dataset.code === selectedCode;
      row.classList.toggle('is-selected', isSelected);
      row.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      if (isSelected) activeRow = row;
    }
    return activeRow;
  }

  function renderFaultDetail(detailEl, fault, mod, totalFaults) {
    if (!fault) {
      detailEl.classList.remove('detail-swap');
      const isClean = totalFaults === 0;
      detailEl.innerHTML =
        '<div class="mac-empty ziva-detail-empty">' +
        '<p class="mac-empty-title">' +
        (isClean ? 'V jednotce nejsou uloženy žádné závady' : 'Žádná závada neodpovídá filtru') +
        '</p>' +
        '<p class="mac-empty-desc">' +
        (isClean
          ? 'Paměť řídicí jednotky ' +
            esc(mod.id + ' · ' + mod.name) +
            ' je čistá. Můžete přejít na měřené hodnoty nebo provést nové načtení.'
          : 'Upravte filtr závažnosti, aby se zobrazily uložené kódy závad.') +
        '</p>' +
        '<div class="ziva-empty-actions">' +
        (isClean
          ? '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-ziva-action="rescan-module">Načíst jednotku</button>' +
            '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="goto-tab-08">08 · Měřené hodnoty</button>'
          : '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="reset-fault-filter">Zobrazit vše</button>') +
        '</div>' +
        '</div>';
      lastDetailCode = null;
      lastDetailModId = mod.id;
      return;
    }

    const badgeCls = fault.sev === 'high' ? 'mac-badge-high' : 'mac-badge-med';
    const ff = fault.ff || {};
    const rpmText = typeof ff.rpm === 'number' ? App.fmtNum(ff.rpm, 0) + ' ot./min' : '—';
    const waterText =
      typeof ff.waterC === 'number' && typeof App.convertTemp === 'function'
        ? App.convertTemp(ff.waterC).text
        : '—';
    const boostText =
      typeof ff.boostBar === 'number' && typeof App.convertPressure === 'function'
        ? App.convertPressure(ff.boostBar).text
        : '—';
    const speedText = typeof ff.speedKmh === 'number' ? App.fmtNum(ff.speedKmh, 0) + ' km/h' : '—';

    const causesHtml = Array.isArray(fault.causes)
      ? fault.causes
          .map(function (c) {
            return '<li>' + esc(c) + '</li>';
          })
          .join('')
      : '';

    const shouldSwap = lastDetailCode !== null && (lastDetailCode !== fault.code || lastDetailModId !== mod.id);

    detailEl.innerHTML =
      '<div class="ziva-fault-detail-head">' +
      '<div class="ziva-fault-detail-title-wrap">' +
      '<span class="ziva-fault-detail-code mono">' +
      esc(fault.code) +
      '</span>' +
      '<h2 class="ziva-fault-detail-title">' +
      esc(fault.title) +
      '</h2>' +
      '</div>' +
      '<span class="mac-badge ' +
      badgeCls +
      '">' +
      esc(fault.sevLabel || (fault.sev === 'high' ? 'Vysoká' : 'Střední')) +
      '</span>' +
      '</div>' +
      '<dl class="ziva-fault-meta">' +
      '<div><dt>Jednotka</dt><dd>' +
      esc(fault.ecu || mod.id + ' · ' + mod.name) +
      '</dd></div>' +
      '<div><dt>Výskyty</dt><dd class="mono">' +
      esc(fault.occurrences || '1×') +
      '</dd></div>' +
      '<div><dt>Nájezd</dt><dd class="mono">' +
      esc(fault.mileage || '—') +
      '</dd></div>' +
      '</dl>' +
      '<div class="ziva-ff-block">' +
      '<h3 class="ziva-subhead">Freeze Frame (okamžik závady)</h3>' +
      '<div class="ziva-ff-grid">' +
      '<div class="ziva-ff-tile"><span class="ziva-ff-label">Otáčky</span><span class="ziva-ff-val mono">' +
      esc(rpmText) +
      '</span></div>' +
      '<div class="ziva-ff-tile"><span class="ziva-ff-label">Teplota vody</span><span class="ziva-ff-val mono">' +
      esc(waterText) +
      '</span></div>' +
      '<div class="ziva-ff-tile"><span class="ziva-ff-label">Plnicí tlak</span><span class="ziva-ff-val mono">' +
      esc(boostText) +
      '</span></div>' +
      '<div class="ziva-ff-tile"><span class="ziva-ff-label">Rychlost</span><span class="ziva-ff-val mono">' +
      esc(speedText) +
      '</span></div>' +
      '</div>' +
      '</div>' +
      '<div class="ziva-desc-block">' +
      '<h3 class="ziva-subhead">Popis závady</h3>' +
      '<p class="ziva-desc-text">' +
      esc(fault.description || '') +
      '</p>' +
      '</div>' +
      (causesHtml
        ? '<div class="ziva-causes-block">' +
          '<h3 class="ziva-subhead">Možné příčiny</h3>' +
          '<ul class="ziva-causes-list">' +
          causesHtml +
          '</ul>' +
          '</div>'
        : '');

    if (shouldSwap) {
      detailEl.classList.remove('detail-swap');
      void detailEl.offsetWidth;
      detailEl.classList.add('detail-swap');
    } else {
      detailEl.classList.remove('detail-swap');
    }

    lastDetailCode = fault.code;
    lastDetailModId = mod.id;
  }

  function patchFaultSubtab(subRoot, mod, forceImmediate) {
    const allFaults = Array.isArray(mod.faults) ? mod.faults : [];
    const filter = activeFaultFilter();
    const filtered = allFaults.filter(function (f) {
      if (filter === 'all') return true;
      return f.sev === filter;
    });

    let selectedCode = App.state && App.state.selectedFaultCode;
    const stillVisible = filtered.some(function (f) {
      return f.code === selectedCode;
    });
    if (!stillVisible) {
      selectedCode = filtered[0] ? filtered[0].code : null;
      if (App.state && selectedCode) App.state.selectedFaultCode = selectedCode;
    }

    const selectedFault =
      filtered.find(function (f) {
        return f.code === selectedCode;
      }) || null;

    const countEl = subRoot.querySelector('[data-ziva-role="fault-count"]');
    if (countEl) {
      countEl.textContent = faultCountText(allFaults.length);
    }

    const filterEl = subRoot.querySelector('#ctrl-fault-filter');
    if (filterEl) {
      let activeFilterBtn = null;
      const btns = filterEl.querySelectorAll('.mac-seg-btn[data-filter]');
      for (let i = 0; i < btns.length; i += 1) {
        const b = btns[i];
        const act = b.dataset.filter === filter;
        b.classList.toggle('active', act);
        b.setAttribute('aria-pressed', act ? 'true' : 'false');
        if (act) activeFilterBtn = b;
      }
      if (typeof App.syncHorizontalGlider === 'function') {
        const snap = Boolean(forceImmediate || !faultFilterPositioned || lastFaultFilter === null);
        if (activeFilterBtn && activeFilterBtn.offsetWidth > 0) {
          App.syncHorizontalGlider(filterEl, activeFilterBtn, snap);
          faultFilterPositioned = true;
          lastFaultFilter = filter;
        } else {
          faultFilterPositioned = false;
          App.syncHorizontalGlider(filterEl, null, true);
        }
      }
    }

    const listEl = subRoot.querySelector('#ctrl-fault-list');
    const emptyEl = subRoot.querySelector('[data-ziva-role="fault-list-empty"]');
    if (listEl && emptyEl) {
      if (filtered.length > 0) {
        listEl.hidden = false;
        emptyEl.hidden = true;
        const activeRow = renderFaultRows(listEl, filtered, selectedCode, mod.id);
        syncVerticalGliderSafe(listEl, activeRow, faultGliderState, false, forceImmediate, false);
      } else {
        listEl.hidden = true;
        lastFaultSig = '';
        syncVerticalGliderSafe(listEl, null, faultGliderState, false, true, false);
        emptyEl.hidden = false;
        if (allFaults.length === 0) {
          emptyEl.innerHTML =
            '<p class="mac-empty-title">V jednotce nejsou uloženy žádné závady</p>' +
            '<p class="mac-empty-desc">Paměť závad neobsahuje aktivní kódy.</p>' +
            '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="rescan-module">Načíst jednotku</button>';
        } else {
          const filterLabel = filter === 'high' ? 'Vysoká' : 'Střední';
          emptyEl.innerHTML =
            '<p class="mac-empty-title">Žádné závady v kategorii „' +
            esc(filterLabel) +
            '“</p>' +
            '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="reset-fault-filter">Zobrazit vše</button>';
        }
      }
    }

    const clearBtn = subRoot.querySelector('[data-ziva-action="clear-module-faults"]');
    if (clearBtn) {
      clearBtn.disabled = allFaults.length === 0;
    }

    const detailEl = subRoot.querySelector('[data-ziva-role="fault-detail"]');
    if (detailEl) {
      renderFaultDetail(detailEl, selectedFault, mod, allFaults.length);
    }

    const guideCard = subRoot.querySelector('[data-ziva-role="guide-card"]');
    if (guideCard) {
      const showGuide = mod.id === '01';
      guideCard.hidden = !showGuide;
      if (showGuide) {
        const steps = Array.isArray(App.GUIDE_STEPS) ? App.GUIDE_STEPS : [];
        const checked = (App.state && App.state.checkedSteps) || {};
        let doneCount = 0;
        const stepBtns = guideCard.querySelectorAll('.ziva-guide-step[data-step-id]');
        for (let s = 0; s < stepBtns.length; s += 1) {
          const btn = stepBtns[s];
          const sid = Number(btn.dataset.stepId);
          const isDone = Boolean(checked[sid]);
          if (isDone) doneCount += 1;
          btn.classList.toggle('is-checked', isDone);
          btn.setAttribute('aria-pressed', isDone ? 'true' : 'false');
        }
        const progEl = guideCard.querySelector('[data-ziva-role="guide-progress"]');
        if (progEl) progEl.textContent = doneCount + ' z ' + steps.length + ' hotovo';
        const sumEl = guideCard.querySelector('[data-ziva-role="guide-summary"]');
        if (sumEl && typeof App.getSummaryText === 'function') {
          sumEl.textContent = App.getSummaryText();
        }
      }
    }
  }

  /* ========================================================================
     Sub-tab 08 · Měřené hodnoty (Live 01 · Motor + Static for other modules)
     ======================================================================== */

  function buildTrackExtrasMarkup(ch) {
    let html = '';
    if (typeof ch.normMin === 'number' && typeof ch.normMax === 'number' && !ch.anomaly) {
      const zStart = pctInScale(ch.normMin, ch);
      const zEnd = pctInScale(ch.normMax, ch);
      const zWidth = Math.max(0, zEnd - zStart);
      html +=
        '<span class="track-zone" style="left:' +
        zStart.toFixed(1) +
        '%;width:' +
        zWidth.toFixed(1) +
        '%"></span>';
    }
    if (typeof ch.target === 'number') {
      const tPct = pctInScale(ch.target, ch);
      html += '<span class="track-target" style="left:' + tPct.toFixed(1) + '%"></span>';
    }
    return html;
  }

  function getTrackExtrasKey(ch) {
    return [
      ch.anomaly ? '1' : '0',
      typeof ch.normMin === 'number' ? ch.normMin : '',
      typeof ch.normMax === 'number' ? ch.normMax : '',
      typeof ch.target === 'number' ? ch.target : '',
      ch.scaleMin,
      ch.scaleMax
    ].join(':');
  }

  function ensureChannelRows(listEl, channels, selectedId) {
    if (!listEl) return;

    let gliderEl = listEl.querySelector(':scope > .list-glider');
    if (!gliderEl) {
      gliderEl = document.createElement('span');
      gliderEl.className = 'list-glider';
      gliderEl.setAttribute('aria-hidden', 'true');
      listEl.insertBefore(gliderEl, listEl.firstChild);
    }

    const sig = channels
      .map(function (c) {
        return c.id;
      })
      .join('|');
    const existingRows = listEl.querySelectorAll(':scope > .gauge-row[data-channel]');
    if (listEl.dataset.channelSig === sig && existingRows.length === channels.length) {
      return;
    }

    for (let i = 0; i < existingRows.length; i += 1) {
      existingRows[i].remove();
    }

    if (typeof App.renderGaugeRowsHtml === 'function') {
      const temp = document.createElement('div');
      temp.innerHTML = App.renderGaugeRowsHtml(selectedId, true);
      while (temp.firstElementChild) {
        listEl.appendChild(temp.firstElementChild);
      }
    }

    const mountedRows = listEl.querySelectorAll(':scope > .gauge-row[data-channel]');
    for (let j = 0; j < mountedRows.length; j += 1) {
      const ch = channels[j];
      if (ch) mountedRows[j].dataset.trackKey = getTrackExtrasKey(ch);
    }

    listEl.dataset.channelSig = sig;
    channelGliderState.positioned = false;
    channelGliderState.lastId = null;
  }

  function patchChannelRows(listEl, channels, selectedId) {
    if (!listEl) return null;

    let activeRow = null;
    const rows = listEl.querySelectorAll(':scope > .gauge-row[data-channel]');
    const byId = Object.create(null);
    for (let i = 0; i < channels.length; i += 1) {
      byId[channels[i].id] = channels[i];
    }

    for (let j = 0; j < rows.length; j += 1) {
      const row = rows[j];
      const ch = byId[row.dataset.channel];
      if (!ch) continue;

      const isSelected = ch.id === selectedId;
      const isAnomaly = Boolean(ch.anomaly);
      const normLabel = App.formatChannelNorm(ch) + (isAnomaly ? ' · mimo normu' : '');
      const valText = App.formatChannelValue(ch);
      const markerPct =
        typeof App.calcMarkerPct === 'function'
          ? App.calcMarkerPct(ch)
          : Math.max(3, Math.min(97, pctInScale(ch.value, ch)));

      row.classList.toggle('anomaly', isAnomaly);
      row.classList.toggle('selected', isSelected);
      row.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const nameEl = row.querySelector('.g-name');
      if (nameEl && nameEl.textContent !== ch.name) nameEl.textContent = ch.name;

      const normEl = row.querySelector('.g-norm');
      if (normEl && normEl.textContent !== normLabel) normEl.textContent = normLabel;

      const valEl = row.querySelector('.g-val');
      if (valEl && valEl.textContent !== valText) valEl.textContent = valText;

      const trackEl = row.querySelector('.track');
      if (trackEl) {
        const nextTrackKey = getTrackExtrasKey(ch);
        if (row.dataset.trackKey !== nextTrackKey) {
          const oldExtras = trackEl.querySelectorAll('.track-zone, .track-target');
          for (let k = 0; k < oldExtras.length; k += 1) oldExtras[k].remove();
          const extrasHtml = buildTrackExtrasMarkup(ch);
          if (extrasHtml) trackEl.insertAdjacentHTML('afterbegin', extrasHtml);
          row.dataset.trackKey = nextTrackKey;
        }
        const markerEl = trackEl.querySelector('.track-marker');
        if (markerEl) {
          markerEl.classList.toggle('bad', isAnomaly);
          const nextLeft = markerPct.toFixed(1) + '%';
          if (markerEl.style.left !== nextLeft) markerEl.style.left = nextLeft;
        }
      }

      if (isSelected) activeRow = row;
    }

    return activeRow;
  }

  function mountLiveMeasureSubtab(subRoot) {
    subRoot.innerHTML =
      '<div class="ziva-controls">' +
      '<div class="ziva-actions">' +
      '<button type="button" class="mac-btn mac-btn-secondary" data-ziva-action="toggle-live" aria-pressed="true"></button>' +
      '<button type="button" class="mac-btn mac-btn-secondary" data-ziva-action="reset-minmax">' +
      RESET_ICON_SVG +
      '<span>Vynulovat min/max</span>' +
      '</button>' +
      '<button type="button" class="mac-btn mac-btn-secondary" data-ziva-action="save-csv">' +
      DOWNLOAD_ICON_SVG +
      '<span>Uložit log (.csv)</span>' +
      '</button>' +
      '</div>' +
      '<p class="mac-note ziva-interval" data-ziva-role="interval"></p>' +
      '</div>' +
      '<div class="ziva-grid">' +
      '<section class="mac-card ziva-card-list" aria-label="Kanály snímačů">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">Kanály snímačů</h2>' +
      '<p class="mac-note" data-ziva-role="channel-count"></p>' +
      '</div>' +
      '<div class="gauge-list glider-list" id="ziva-channel-list" data-ziva-role="gauge-list">' +
      '<span class="list-glider" aria-hidden="true"></span>' +
      '</div>' +
      '</section>' +
      '<section class="mac-card ziva-card-chart" aria-label="Průběh vybraného kanálu">' +
      '<div class="ziva-chart-head">' +
      '<h2 class="mac-section-title ziva-chart-title" data-ziva-role="chart-title"></h2>' +
      '<span class="ziva-current-readout mono" data-ziva-role="chart-current"></span>' +
      '</div>' +
      '<div class="ziva-chart-wrap">' +
      '<svg class="ziva-chart-svg" data-ziva-role="chart-svg" viewBox="0 0 ' +
      SVG_W +
      ' ' +
      SVG_H +
      '" role="img" preserveAspectRatio="xMidYMid meet"></svg>' +
      '</div>' +
      '<div class="ziva-legend" data-ziva-role="legend"></div>' +
      '<div class="ziva-stats">' +
      '<div class="ziva-stat">' +
      '<span class="ziva-stat-label">Minimum</span>' +
      '<span class="ziva-stat-value mono" data-ziva-role="stat-min"></span>' +
      '</div>' +
      '<div class="ziva-stat ziva-stat-current" data-ziva-role="stat-current-tile">' +
      '<span class="ziva-stat-label">Aktuální</span>' +
      '<span class="ziva-stat-value mono" data-ziva-role="stat-current"></span>' +
      '</div>' +
      '<div class="ziva-stat">' +
      '<span class="ziva-stat-label">Maximum</span>' +
      '<span class="ziva-stat-value mono" data-ziva-role="stat-max"></span>' +
      '</div>' +
      '</div>' +
      '</section>' +
      '</div>';

    lastToggleRunning = null;
    lastLegendKey = '';
    channelGliderState = { positioned: false, lastId: null, lastTop: -1, lastH: -1, glideEndAt: 0 };

    const listEl = subRoot.querySelector('#ziva-channel-list');
    if (listEl) {
      ensureChannelRows(
        listEl,
        (App.state && App.state.channels) || [],
        App.state && App.state.selectedChannelId
      );
      if (typeof App.observeGlider === 'function') {
        App.observeGlider(
          listEl,
          function () {
            return listEl.querySelector('.gauge-row.selected');
          },
          'y'
        );
      }
    }
  }

  function patchLiveMeasureSubtab(subRoot, forceImmediate, isLiveTick) {
    const channels = (App.state && App.state.channels) || [];
    const running = Boolean(App.state && App.state.liveRunning);
    const intervalMs = (App.state && App.state.settings && App.state.settings.interval) || 500;
    const ch = getSelectedChannel();

    const toggleBtn = subRoot.querySelector('[data-ziva-action="toggle-live"]');
    if (toggleBtn && lastToggleRunning !== running) {
      toggleBtn.setAttribute('aria-pressed', running ? 'true' : 'false');
      toggleBtn.innerHTML =
        (running ? PAUSE_ICON_SVG : PLAY_ICON_SVG) +
        '<span>' +
        (running ? 'Pozastavit' : 'Spustit měření') +
        '</span>';
      lastToggleRunning = running;
    }

    const intervalEl = subRoot.querySelector('[data-ziva-role="interval"]');
    if (intervalEl) {
      const intervalText = formatIntervalMs(intervalMs);
      if (intervalEl.textContent !== intervalText) intervalEl.textContent = intervalText;
    }

    const countEl = subRoot.querySelector('[data-ziva-role="channel-count"]');
    if (countEl) {
      const countText = channelCountLabel(channels.length);
      if (countEl.textContent !== countText) countEl.textContent = countText;
    }

    const listEl = subRoot.querySelector('#ziva-channel-list');
    if (listEl) {
      const selectedId = ch ? ch.id : null;
      ensureChannelRows(listEl, channels, selectedId);
      const activeRow = patchChannelRows(listEl, channels, selectedId);
      syncVerticalGliderSafe(
        listEl,
        activeRow,
        channelGliderState,
        Boolean(ch && ch.anomaly),
        forceImmediate,
        isLiveTick
      );
    }

    if (!ch) return;

    const isAnomaly = Boolean(ch.anomaly);
    const currentText = App.formatChannelValue(ch);
    const minVal = typeof ch.min === 'number' ? ch.min : ch.value;
    const maxVal = typeof ch.max === 'number' ? ch.max : ch.value;

    const titleEl = subRoot.querySelector('[data-ziva-role="chart-title"]');
    if (titleEl) {
      const titleText = 'Průběh kanálu — ' + ch.name;
      if (titleEl.textContent !== titleText) titleEl.textContent = titleText;
    }

    const readoutEl = subRoot.querySelector('[data-ziva-role="chart-current"]');
    if (readoutEl) {
      if (readoutEl.textContent !== currentText) readoutEl.textContent = currentText;
      readoutEl.classList.toggle('is-anomaly', isAnomaly);
    }

    const svgEl = subRoot.querySelector('[data-ziva-role="chart-svg"]');
    if (svgEl) {
      svgEl.setAttribute(
        'aria-label',
        'Graf průběhu kanálu ' + ch.name + ', aktuální hodnota ' + currentText
      );
      svgEl.innerHTML = buildChartSvgMarkup(ch);
    }

    const legendEl = subRoot.querySelector('[data-ziva-role="legend"]');
    if (legendEl) {
      const legendHtml = buildLegendMarkup(ch);
      if (lastLegendKey !== legendHtml) {
        legendEl.innerHTML = legendHtml;
        lastLegendKey = legendHtml;
      }
    }

    const minEl = subRoot.querySelector('[data-ziva-role="stat-min"]');
    if (minEl) {
      const minText = App.formatChannelValue(ch, minVal);
      if (minEl.textContent !== minText) minEl.textContent = minText;
    }

    const curEl = subRoot.querySelector('[data-ziva-role="stat-current"]');
    if (curEl && curEl.textContent !== currentText) curEl.textContent = currentText;

    const curTileEl = subRoot.querySelector('[data-ziva-role="stat-current-tile"]');
    if (curTileEl) curTileEl.classList.toggle('is-anomaly', isAnomaly);

    const maxEl = subRoot.querySelector('[data-ziva-role="stat-max"]');
    if (maxEl) {
      const maxText = App.formatChannelValue(ch, maxVal);
      if (maxEl.textContent !== maxText) maxEl.textContent = maxText;
    }
  }

  function formatStaticChannelVal(row) {
    if (row.valueText) return row.valueText;
    const raw = row.value !== undefined ? row.value : row.val;
    if (row.kind === 'pressure' && typeof raw === 'number' && typeof App.convertPressure === 'function') {
      return App.convertPressure(raw).text;
    }
    if (row.kind === 'temp' && typeof raw === 'number' && typeof App.convertTemp === 'function') {
      return App.convertTemp(raw).text;
    }
    if (typeof raw === 'number') {
      return App.fmtNum(raw, typeof row.dec === 'number' ? row.dec : 0) + (row.unit ? ' ' + row.unit : '');
    }
    if (raw != null && String(raw).trim() !== '') {
      const s = String(raw);
      return row.unit && s.indexOf(row.unit) === -1 ? s + ' ' + row.unit : s;
    }
    return '—';
  }

  function renderStaticMeasureSubtab(subRoot, mod) {
    const rows = Array.isArray(mod.channels) ? mod.channels : [];
    const rowsHtml = rows
      .map(function (row) {
        const label = row.name || row.label || row.param || 'Parametr';
        const val = formatStaticChannelVal(row);
        const norm = row.norm || row.normText || row.range || '—';
        return (
          '<tr>' +
          '<td>' +
          esc(label) +
          '</td>' +
          '<td class="mono ziva-table-val">' +
          esc(val) +
          '</td>' +
          '<td class="ziva-table-norm">' +
          esc(norm) +
          '</td>' +
          '</tr>'
        );
      })
      .join('');

    subRoot.innerHTML =
      '<section class="mac-card" aria-label="Měřené hodnoty jednotky">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">08 · Měřené hodnoty — ' +
      esc(mod.id + ' · ' + mod.name) +
      '</h2>' +
      '<p class="mac-note">Živý graf je aktivní pro 01 · Motor.</p>' +
      '</div>' +
      (rows.length
        ? '<div class="ziva-table-wrap">' +
          '<table class="ziva-table">' +
          '<thead><tr><th>Parametr</th><th>Hodnota</th><th>Norma</th></tr></thead>' +
          '<tbody>' +
          rowsHtml +
          '</tbody>' +
          '</table>' +
          '</div>'
        : '<div class="mac-empty"><p class="mac-empty-title">Pro tuto jednotku nejsou definovány měřené bloky.</p></div>') +
      '</section>';
  }

  /* ========================================================================
     Outer Controller Shell (ID Card + Persistent Function Bar + Sub-root)
     ======================================================================== */

  function mountShell(rootEl) {
    rootEl.innerHTML =
      '<section class="mac-card ziva-ctrl-card stagger-1" aria-label="Identifikace řídicí jednotky">' +
      '<div class="ziva-ctrl-head">' +
      '<div class="ziva-ctrl-ident">' +
      '<h2 class="ziva-ctrl-title mono" data-ziva-role="ctrl-title"></h2>' +
      '<p class="ziva-ctrl-component" data-ziva-role="ctrl-component"></p>' +
      '</div>' +
      '<div class="ziva-ctrl-actions">' +
      '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="change-module">Změnit jednotku</button>' +
      '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-ziva-action="close-module">06 · Zavřít jednotku</button>' +
      '</div>' +
      '</div>' +
      '<dl class="ziva-ctrl-meta">' +
      '<div><dt>SW</dt><dd class="mono" data-ziva-role="ctrl-sw"></dd></div>' +
      '<div><dt>HW</dt><dd class="mono" data-ziva-role="ctrl-hw"></dd></div>' +
      '<div><dt>Kódování</dt><dd class="mono" data-ziva-role="ctrl-coding"></dd></div>' +
      '<div><dt>WSC</dt><dd class="mono" data-ziva-role="ctrl-wsc"></dd></div>' +
      '<div class="ziva-meta-protocol"><dt>Protokol</dt><dd class="mono" data-ziva-role="ctrl-protocol"></dd></div>' +
      '</dl>' +
      '</section>' +
      '<div class="ziva-func-bar-wrap stagger-2">' +
      '<div class="mac-seg ziva-func-nav" id="ctrl-func-nav" role="tablist" aria-label="Funkce řídicí jednotky">' +
      '<span class="glider-thumb" aria-hidden="true"></span>' +
      FUNC_TABS.map(function (t) {
        return (
          '<button type="button" role="tab" class="mac-seg-btn" data-tab="' +
          t.id +
          '" aria-selected="false">' +
          esc(t.label) +
          '</button>'
        );
      }).join('') +
      '</div>' +
      '</div>' +
      '<div id="ctrl-sub-root" class="ziva-sub-root stagger-3"></div>';

    rootEl.dataset.zivaMounted = '1';
    mountedSubKey = '';
    funcNavPositioned = false;
    lastFuncTab = null;

    const funcNavEl = rootEl.querySelector('#ctrl-func-nav');
    if (funcNavEl && typeof App.observeGlider === 'function') {
      App.observeGlider(
        funcNavEl,
        function () {
          return funcNavEl.querySelector('.mac-seg-btn.active');
        },
        'x'
      );
    }

    rootEl.addEventListener('click', function (ev) {
      const target = ev.target;
      if (!target || typeof target.closest !== 'function') return;

      const changeBtn = target.closest('[data-ziva-action="change-module"]');
      if (changeBtn) {
        if (typeof App.switchView === 'function') App.switchView('chyby');
        return;
      }

      const closeBtn = target.closest('[data-ziva-action="close-module"]');
      if (closeBtn) {
        if (typeof App.switchView === 'function') App.switchView('prehled');
        return;
      }

      const tabBtn = target.closest('#ctrl-func-nav .mac-seg-btn[data-tab]');
      if (tabBtn && rootEl.contains(tabBtn)) {
        const nextTab = tabBtn.dataset.tab;
        if (nextTab && VALID_TABS.indexOf(nextTab) !== -1 && nextTab !== App.state.controllerTab) {
          App.state.controllerTab = nextTab;
          if (typeof App.syncLiveTimer === 'function') App.syncLiveTimer();
          patchView(rootEl, false, false);
        }
        return;
      }

      const filterBtn = target.closest('#ctrl-fault-filter .mac-seg-btn[data-filter]');
      if (filterBtn && rootEl.contains(filterBtn)) {
        const nextFilter = filterBtn.dataset.filter;
        if (nextFilter && nextFilter !== App.state.faultFilter) {
          App.state.faultFilter = nextFilter;
          const subRoot = rootEl.querySelector('#ctrl-sub-root');
          if (subRoot) patchFaultSubtab(subRoot, activeModule(), false);
        }
        return;
      }

      const faultRow = target.closest('#ctrl-fault-list .ctrl-fault-row[data-code]');
      if (faultRow && rootEl.contains(faultRow)) {
        const nextCode = faultRow.dataset.code;
        if (nextCode && nextCode !== App.state.selectedFaultCode) {
          App.state.selectedFaultCode = nextCode;
          const subRoot = rootEl.querySelector('#ctrl-sub-root');
          if (subRoot) patchFaultSubtab(subRoot, activeModule(), false);
        }
        return;
      }

      const clearBtn = target.closest('[data-ziva-action="clear-module-faults"]');
      if (clearBtn) {
        if (typeof App.openClearFaultsDialog === 'function') {
          App.openClearFaultsDialog('module');
        }
        return;
      }

      const rescanBtn = target.closest('[data-ziva-action="rescan-module"]');
      if (rescanBtn) {
        if (typeof App.runAutoScan === 'function') {
          App.runAutoScan();
        } else if (typeof App.triggerRescan === 'function') {
          App.triggerRescan();
        }
        return;
      }

      const goto08Btn = target.closest('[data-ziva-action="goto-tab-08"]');
      if (goto08Btn) {
        App.state.controllerTab = '08';
        if (typeof App.syncLiveTimer === 'function') App.syncLiveTimer();
        patchView(rootEl, false, false);
        return;
      }

      const resetFilterBtn = target.closest('[data-ziva-action="reset-fault-filter"]');
      if (resetFilterBtn) {
        App.state.faultFilter = 'all';
        const subRoot = rootEl.querySelector('#ctrl-sub-root');
        if (subRoot) patchFaultSubtab(subRoot, activeModule(), false);
        return;
      }

      const stepBtn = target.closest('.ziva-guide-step[data-step-id]');
      if (stepBtn && rootEl.contains(stepBtn)) {
        const sid = Number(stepBtn.dataset.stepId);
        if (Number.isFinite(sid) && App.state && App.state.checkedSteps) {
          App.state.checkedSteps[sid] = !App.state.checkedSteps[sid];
          const subRoot = rootEl.querySelector('#ctrl-sub-root');
          if (subRoot) patchFaultSubtab(subRoot, activeModule(), false);
        }
        return;
      }

      const toggleLiveBtn = target.closest('[data-ziva-action="toggle-live"]');
      if (toggleLiveBtn) {
        App.state.liveRunning = !App.state.liveRunning;
        if (typeof App.syncLiveTimer === 'function') App.syncLiveTimer();
        const subRoot = rootEl.querySelector('#ctrl-sub-root');
        if (subRoot && mountedSubKey === '08-live') {
          patchLiveMeasureSubtab(subRoot, false, false);
        }
        return;
      }

      const resetMinMaxBtn = target.closest('[data-ziva-action="reset-minmax"]');
      if (resetMinMaxBtn) {
        const list = (App.state && App.state.channels) || [];
        for (let i = 0; i < list.length; i += 1) {
          list[i].min = list[i].value;
          list[i].max = list[i].value;
        }
        if (typeof App.showToast === 'function') {
          App.showToast('Minima a maxima vynulována');
        }
        const subRoot = rootEl.querySelector('#ctrl-sub-root');
        if (subRoot && mountedSubKey === '08-live') {
          patchLiveMeasureSubtab(subRoot, false, false);
        }
        return;
      }

      const saveCsvBtn = target.closest('[data-ziva-action="save-csv"]');
      if (saveCsvBtn) {
        downloadCsvLog(activeModule());
        return;
      }

      const rowBtn = target.closest('#ziva-channel-list .gauge-row[data-channel]');
      if (rowBtn && rootEl.contains(rowBtn)) {
        const nextId = rowBtn.dataset.channel;
        if (nextId && nextId !== App.state.selectedChannelId) {
          App.state.selectedChannelId = nextId;
          const subRoot = rootEl.querySelector('#ctrl-sub-root');
          if (subRoot && mountedSubKey === '08-live') {
            patchLiveMeasureSubtab(subRoot, false, false);
          }
        }
      }
    });
  }

  function patchHeaderAndTabs(rootEl, mod, tabId, forceImmediate) {
    const titleEl = rootEl.querySelector('[data-ziva-role="ctrl-title"]');
    if (titleEl) titleEl.textContent = mod.id + ' · ' + mod.name;

    const compEl = rootEl.querySelector('[data-ziva-role="ctrl-component"]');
    if (compEl) compEl.textContent = mod.component || '—';

    const swEl = rootEl.querySelector('[data-ziva-role="ctrl-sw"]');
    if (swEl) swEl.textContent = mod.sw || '—';

    const hwEl = rootEl.querySelector('[data-ziva-role="ctrl-hw"]');
    if (hwEl) hwEl.textContent = mod.hw || '—';

    const codingEl = rootEl.querySelector('[data-ziva-role="ctrl-coding"]');
    if (codingEl) codingEl.textContent = mod.coding || '—';

    const wscEl = rootEl.querySelector('[data-ziva-role="ctrl-wsc"]');
    if (wscEl) wscEl.textContent = String((App.state.settings && App.state.settings.wsc) || '73430');

    const protoEl = rootEl.querySelector('[data-ziva-role="ctrl-protocol"]');
    if (protoEl) protoEl.textContent = mod.protocol || '—';

    const funcNavEl = rootEl.querySelector('#ctrl-func-nav');
    if (funcNavEl) {
      let activeBtn = null;
      const btns = funcNavEl.querySelectorAll('.mac-seg-btn[data-tab]');
      for (let i = 0; i < btns.length; i += 1) {
        const b = btns[i];
        const act = b.dataset.tab === tabId;
        b.classList.toggle('active', act);
        b.setAttribute('aria-selected', act ? 'true' : 'false');
        if (act) activeBtn = b;
      }

      if (typeof App.syncHorizontalGlider === 'function') {
        const gliderEl = funcNavEl.querySelector(':scope > .glider-thumb');
        const gliderHidden = Boolean(gliderEl && gliderEl.style.opacity === '0');
        const snap = Boolean(forceImmediate || !funcNavPositioned || gliderHidden || lastFuncTab === null);
        if (activeBtn && activeBtn.offsetWidth > 0) {
          App.syncHorizontalGlider(funcNavEl, activeBtn, snap);
          funcNavPositioned = true;
          lastFuncTab = tabId;
        } else {
          funcNavPositioned = false;
          App.syncHorizontalGlider(funcNavEl, null, true);
        }
      }
    }
  }

  function patchView(rootEl, forceImmediate, isLiveTick) {
    if (!rootEl) return;
    const mod = activeModule();
    if (!mod) {
      const emptyCard = rootEl.querySelector('#ziva-empty-state');
      if (!emptyCard) {
        rootEl.innerHTML =
          '<section class="mac-card stagger-1" id="ziva-empty-state">' +
          '<div class="mac-empty">' +
          '<p class="mac-empty-title">Žádná otevřená řídicí jednotka</p>' +
          '<p class="mac-empty-desc">Připojte diagnostický kabel k vozidlu a spusťte Auto-Scan, poté vyberte jednotku ze seznamu.</p>' +
          '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-ziva-empty-scan="1">Spustit Auto-Scan</button>' +
          '</div>' +
          '</section>';
        const btn = rootEl.querySelector('[data-ziva-empty-scan]');
        if (btn) {
          btn.addEventListener('click', function () {
            if (typeof App.runAutoScan === 'function') App.runAutoScan();
          });
        }
      }
      rootEl.dataset.zivaMounted = '0';
      return;
    }

    if (rootEl.dataset.zivaMounted !== '1') {
      mountShell(rootEl);
      forceImmediate = true;
    }

    const tabId = activeTab();
    const subRoot = rootEl.querySelector('#ctrl-sub-root');
    if (!subRoot) return;

    if (isLiveTick) {
      if (tabId === '08' && mod.id === '01' && mountedSubKey === '08-live') {
        patchLiveMeasureSubtab(subRoot, false, true);
      }
      return;
    }

    patchHeaderAndTabs(rootEl, mod, tabId, forceImmediate);

    if (tabId === '02') {
      const entering = mountedSubKey !== '02';
      if (entering) {
        mountFaultSubtab(subRoot);
        mountedSubKey = '02';
      }
      patchFaultSubtab(subRoot, mod, entering || forceImmediate);
      return;
    }

    if (tabId === '08') {
      const hasLive = Array.isArray(App.state.channels) && App.state.channels.length > 0;
      if (mod.id === '01' && hasLive) {
        const enteringLive = mountedSubKey !== '08-live';
        if (enteringLive) {
          mountLiveMeasureSubtab(subRoot);
          mountedSubKey = '08-live';
        }
        patchLiveMeasureSubtab(subRoot, enteringLive || forceImmediate, false);
      } else if (Array.isArray(mod.channels) && mod.channels.length > 0) {
        renderStaticMeasureSubtab(subRoot, mod);
        mountedSubKey = '08-static:' + mod.id;
      } else {
        subRoot.innerHTML =
          '<section class="mac-card">' +
          '<div class="mac-empty">' +
          '<p class="mac-empty-title">Žádná měřená data k zobrazení</p>' +
          '<p class="mac-empty-desc">Adaptér pro tuto jednotku neposkytuje žádné živé kanály.</p>' +
          '</div>' +
          '</section>';
        mountedSubKey = '08-empty:' + mod.id;
      }
      return;
    }

    mountedSubKey = 'ext:' + mod.id + ':' + tabId;
    if (typeof App.renderControllerSubtab === 'function') {
      App.renderControllerSubtab(subRoot, tabId, mod);
    } else {
      subRoot.innerHTML =
        '<section class="mac-card">' +
        '<div class="mac-empty">' +
        '<p class="mac-empty-title">Funkce ' +
        esc(tabId) +
        ' zatím není k dispozici.</p>' +
        '</div>' +
        '</section>';
    }
  }

  App.views.ziva = {
    render: function (rootEl) {
      if (!rootEl) return;
      const isInitialMount = rootEl.dataset.zivaMounted !== '1';
      patchView(rootEl, isInitialMount, false);
    },
    updateLive: function () {
      const rootEl = document.getElementById('view-ziva');
      if (!rootEl || rootEl.dataset.zivaMounted !== '1') return;
      patchView(rootEl, false, true);
    }
  };
})();

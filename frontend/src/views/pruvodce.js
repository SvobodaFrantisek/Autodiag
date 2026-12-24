(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  const TEST_DURATION_MS = 900;
  const outputTestState = {};
  const basicSettingState = {};
  const subRootListeners = new WeakSet();
  const subRootContext = { el: null, tabId: null, modId: null };
  let serviceGlidersSnapped = false;
  let sriMessage = '';
  let batteryMessage = '';
  let batteryError = false;

  function esc(val) {
    if (typeof App.escapeHtml === 'function') return App.escapeHtml(val);
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg) {
    if (typeof App.showToast === 'function') App.showToast(msg);
  }

  function formatIntCs(val) {
    const n = Math.round(Number(val) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function formatDaysCs(days) {
    const d = Math.round(Number(days) || 0);
    if (d === 1) return '1 den';
    if (d >= 2 && d <= 4) return d + ' dny';
    return d + ' dní';
  }

  function getActiveOrEngineFaults() {
    if (typeof App.getModule === 'function') {
      const m01 = App.getModule('01');
      if (m01 && Array.isArray(m01.faults)) return m01.faults;
    }
    return Array.isArray(App.state && App.state.faults) ? App.state.faults : [];
  }

  function getEngineReadiness() {
    if (typeof App.getModule === 'function') {
      const m01 = App.getModule('01');
      if (m01 && Array.isArray(m01.readiness)) return m01.readiness;
    }
    return [];
  }

  function isReadinessPass(item) {
    if (!item || typeof item !== 'object') return false;
    if (typeof item.ok === 'boolean') return item.ok;
    if (typeof item.passed === 'boolean') return item.passed;
    if (typeof item.pass === 'boolean') return item.pass;
    if (typeof item.status === 'boolean') return item.status;
    const raw = String(item.status || item.state || item.result || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (/nevyhov|fail|bad|err|not|chyb|nedok/.test(raw)) return false;
    if (/vyhov|pass|ok|ready|hotov|spln/.test(raw)) return true;
    return false;
  }

  function pickLabel(item, fallback) {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return fallback;
    return item.name || item.title || item.label || fallback;
  }

  function getItemKey(mod, idx) {
    return String((mod && mod.id) || '00') + ':' + String(idx);
  }

  function animateFill(fillEl, durationMs) {
    if (!fillEl) return;
    fillEl.style.transition = 'none';
    fillEl.style.transform = 'scaleX(0)';
    void fillEl.getBoundingClientRect();
    fillEl.style.transition = 'transform ' + durationMs + 'ms cubic-bezier(0.22, 1, 0.36, 1)';
    requestAnimationFrame(function () {
      fillEl.style.transform = 'scaleX(1)';
    });
  }

  /* ==========================================================================
     Part 1: VCDS Controller Subtabs (15, 03, 04, 10) inside #ctrl-sub-root
     ========================================================================== */

  function renderReadinessTab(subRoot, mod) {
    const list = Array.isArray(mod && mod.readiness) ? mod.readiness : [];
    if (!list.length) {
      subRoot.innerHTML = [
        '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
        '  <div class="mac-section-head">',
        '    <h3 class="mac-section-title" id="ctrl-sub-heading">15 · Připravenost</h3>',
        '    <span class="mac-note mono">' + esc((mod && mod.id) || '') + ' · ' + esc((mod && mod.shortName) || (mod && mod.name) || '') + '</span>',
        '  </div>',
        '  <div class="mac-empty ctrl-sub-empty">',
        '    <p class="mac-empty-title">Tato jednotka nemá emisní monitory připravenosti.</p>',
        '    <p class="mac-empty-desc">Monitory připravenosti (Readiness) jsou dostupné primárně v řídicí jednotce motoru (01 · Motor).</p>',
        '  </div>',
        '</section>'
      ].join('\n');
      return;
    }

    let okCount = 0;
    const rowsHtml = list
      .map(function (item) {
        const pass = isReadinessPass(item);
        if (pass) okCount += 1;
        const name = pickLabel(item, 'Monitor');
        const note =
          (item && (item.note || item.desc || item.detail)) ||
          (pass ? 'Test proběhl v normě.' : 'Vyžaduje kontrolu související závady.');
        return [
          '<tr>',
          '  <td class="ctrl-td-name">' + esc(name) + '</td>',
          '  <td class="ctrl-td-status"><span class="mac-badge ' + (pass ? 'mac-badge-ok' : 'mac-badge-high') + '">' + (pass ? 'Vyhovuje' : 'Nevyhovuje') + '</span></td>',
          '  <td class="ctrl-td-note">' + esc(note) + '</td>',
          '</tr>'
        ].join('\n');
      })
      .join('\n');

    subRoot.innerHTML = [
      '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
      '  <div class="mac-section-head">',
      '    <h3 class="mac-section-title" id="ctrl-sub-heading">15 · Připravenost</h3>',
      '    <span class="mac-note ctrl-tabular">Vyhovuje ' + okCount + ' z ' + list.length + ' monitorů</span>',
      '  </div>',
      '  <div class="ctrl-table-wrap">',
      '    <table class="ctrl-table">',
      '      <thead>',
      '        <tr>',
      '          <th scope="col">Emisní monitor</th>',
      '          <th scope="col">Stav</th>',
      '          <th scope="col">Poznámka</th>',
      '        </tr>',
      '      </thead>',
      '      <tbody>',
      rowsHtml,
      '      </tbody>',
      '    </table>',
      '  </div>',
      '</section>'
    ].join('\n');
  }

  function renderOutputTestsTab(subRoot, mod) {
    const list = Array.isArray(mod && mod.outputTests) ? mod.outputTests : [];
    if (!list.length) {
      subRoot.innerHTML = [
        '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
        '  <div class="mac-section-head">',
        '    <h3 class="mac-section-title" id="ctrl-sub-heading">03 · Akční členy</h3>',
        '  </div>',
        '  <div class="mac-empty ctrl-sub-empty">',
        '    <p class="mac-empty-title">Pro tuto jednotku nejsou definovány testy akčních členů.</p>',
        '  </div>',
        '</section>'
      ].join('\n');
      return;
    }

    const rowsHtml = list
      .map(function (item, idx) {
        const key = getItemKey(mod, idx);
        const st = outputTestState[key] || { status: 'idle' };
        const name = pickLabel(item, 'Akční člen ' + (idx + 1));
        const desc = (item && typeof item === 'object' && (item.desc || item.detail || item.note || item.expected)) || '';
        const isRunning = st.status === 'running';
        const isDone = st.status === 'done';
        const btnLabel = isRunning ? 'Testuji…' : isDone ? 'Spustit znovu' : 'Spustit test';
        const statusText = isRunning
          ? 'Testuji…'
          : isDone
            ? 'Test dokončen · Odezva OK'
            : 'Připraveno k otestování';
        const fillStyle = isDone ? ' style="transform: scaleX(1)"' : '';

        return [
          '<div class="ctrl-action-row" data-ot-idx="' + idx + '" data-status="' + st.status + '">',
          '  <div class="ctrl-action-top">',
          '    <div class="ctrl-action-info">',
          '      <span class="ctrl-action-title">' + esc(name) + '</span>',
          desc ? '      <span class="ctrl-action-desc">' + esc(desc) + '</span>' : '',
          '    </div>',
          '    <button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="run-output-test" data-idx="' + idx + '"' + (isRunning ? ' disabled' : '') + '>' + btnLabel + '</button>',
          '  </div>',
          '  <div class="ctrl-action-feedback' + (st.status === 'idle' ? ' is-idle' : '') + '">',
          '    <div class="ctrl-progress-track" aria-hidden="true">',
          '      <span class="ctrl-progress-fill' + (isDone ? ' is-done' : '') + '" data-role="ot-fill"' + fillStyle + '></span>',
          '    </div>',
          '    <span class="ctrl-action-status' + (isDone ? ' is-ok' : '') + '" data-role="ot-status" aria-live="polite">' + statusText + '</span>',
          '  </div>',
          '</div>'
        ].join('\n');
      })
      .join('\n');

    subRoot.innerHTML = [
      '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
      '  <div class="mac-section-head">',
      '    <h3 class="mac-section-title" id="ctrl-sub-heading">03 · Akční členy</h3>',
      '    <span class="mac-note">' + list.length + ' testů k dispozici</span>',
      '  </div>',
      '  <div class="mac-group ctrl-action-list">',
      rowsHtml,
      '  </div>',
      '</section>'
    ].join('\n');
  }

  function renderBasicSettingsTab(subRoot, mod) {
    const list = Array.isArray(mod && mod.basicSettings) ? mod.basicSettings : [];
    if (!list.length) {
      subRoot.innerHTML = [
        '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
        '  <div class="mac-section-head">',
        '    <h3 class="mac-section-title" id="ctrl-sub-heading">04 · Zákl. nastavení</h3>',
        '  </div>',
        '  <div class="mac-empty ctrl-sub-empty">',
        '    <p class="mac-empty-title">Pro tuto jednotku nejsou k dispozici položky základního nastavení.</p>',
        '  </div>',
        '</section>'
      ].join('\n');
      return;
    }

    const rowsHtml = list
      .map(function (item, idx) {
        const key = getItemKey(mod, idx);
        const st = basicSettingState[key] || { status: 'idle' };
        const name = pickLabel(item, 'Nastavení ' + (idx + 1));
        const precond =
          (item && typeof item === 'object' && (item.precondition || item.preconditions || item.requirement || item.req || item.desc || item.note)) ||
          'Zapnuté zapalování, baterie nad 12,0 V.';
        const isConfirm = st.status === 'confirm';
        const isRunning = st.status === 'running';
        const isDone = st.status === 'done';
        const btnLabel = isRunning ? 'Probíhá…' : isDone ? 'Spustit znovu' : 'Spustit nastavení';
        const fillStyle = isDone ? ' style="transform: scaleX(1)"' : '';

        return [
          '<div class="ctrl-action-row" data-bs-idx="' + idx + '" data-status="' + st.status + '">',
          '  <div class="ctrl-action-top">',
          '    <div class="ctrl-action-info">',
          '      <span class="ctrl-action-title">' + esc(name) + '</span>',
          '      <span class="ctrl-action-desc">Podmínky: ' + esc(precond) + '</span>',
          '    </div>',
          !isConfirm
            ? '    <button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="ask-basic-setting" data-idx="' + idx + '"' + (isRunning ? ' disabled' : '') + '>' + btnLabel + '</button>'
            : '',
          '  </div>',
          isConfirm
            ? [
                '  <div class="ctrl-confirm-bar" role="region" aria-label="Potvrzení základního nastavení">',
                '    <span class="ctrl-confirm-text">Ověřte splnění podmínek výše před zahájením procedury.</span>',
                '    <div class="ctrl-confirm-actions">',
                '      <button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="cancel-basic-setting" data-idx="' + idx + '">Zrušit</button>',
                '      <button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-action="confirm-basic-setting" data-idx="' + idx + '">Potvrdit spuštění</button>',
                '    </div>',
                '  </div>'
              ].join('\n')
            : '',
          st.status === 'running' || st.status === 'done'
            ? [
                '  <div class="ctrl-action-feedback">',
                '    <div class="ctrl-progress-track" aria-hidden="true">',
                '      <span class="ctrl-progress-fill' + (isDone ? ' is-done' : '') + '" data-role="bs-fill"' + fillStyle + '></span>',
                '    </div>',
                '    <span class="ctrl-action-status' + (isDone ? ' is-ok' : '') + '" data-role="bs-status" aria-live="polite">' + (isDone ? 'Základní nastavení dokončeno' : 'Probíhá základní nastavení…') + '</span>',
                '  </div>'
              ].join('\n')
            : '',
          '</div>'
        ].join('\n');
      })
      .join('\n');

    subRoot.innerHTML = [
      '<section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-sub-heading">',
      '  <div class="mac-section-head">',
      '    <h3 class="mac-section-title" id="ctrl-sub-heading">04 · Zákl. nastavení</h3>',
      '    <span class="mac-note">Vyžaduje potvrzení podmínek</span>',
      '  </div>',
      '  <div class="mac-group ctrl-action-list">',
      rowsHtml,
      '  </div>',
      '</section>'
    ].join('\n');
  }

  function formatCodingByte(item, idx) {
    if (typeof item === 'string' || typeof item === 'number') {
      return {
        label: 'Byte ' + String(idx).padStart(2, '0'),
        hex: String(item).toUpperCase().padStart(2, '0'),
        desc: ''
      };
    }
    if (item && typeof item === 'object') {
      const num = item.index != null ? item.index : item.byte != null ? item.byte : idx;
      const rawLabel = typeof num === 'string' && /^byte/i.test(num) ? num : 'Byte ' + String(num).padStart(2, '0');
      const hex = String(item.hex != null ? item.hex : item.value != null ? item.value : '00')
        .toUpperCase()
        .padStart(2, '0');
      return {
        label: rawLabel,
        hex: hex,
        desc: item.desc || item.name || item.label || item.note || ''
      };
    }
    return { label: 'Byte ' + String(idx).padStart(2, '0'), hex: '00', desc: '' };
  }

  function renderAdaptationsTab(subRoot, mod) {
    const adapts = Array.isArray(mod && mod.adaptations) ? mod.adaptations : [];
    const bytes = Array.isArray(mod && mod.codingBytes) ? mod.codingBytes : [];
    const fullCoding = (mod && mod.coding) || '';

    const adaptHtml = adapts.length
      ? [
          '  <div class="ctrl-table-wrap">',
          '    <table class="ctrl-table">',
          '      <thead>',
          '        <tr>',
          '          <th scope="col">Kanál</th>',
          '          <th scope="col">Název</th>',
          '          <th scope="col" class="ctrl-th-num">Aktuální hodnota</th>',
          '          <th scope="col">Jednotka</th>',
          '        </tr>',
          '      </thead>',
          '      <tbody>',
          adapts
            .map(function (row, idx) {
              const ch = row && (row.channel || row.ch || row.id || ('IDE' + String(idx + 1).padStart(3, '0')));
              const name = pickLabel(row, 'Kanál ' + (idx + 1));
              const val = row && (row.value != null ? row.value : row.current != null ? row.current : row.val != null ? row.val : '—');
              const unit = row && row.unit ? row.unit : '—';
              return [
                '<tr>',
                '  <td class="ctrl-td-ch mono">' + esc(ch) + '</td>',
                '  <td class="ctrl-td-name">' + esc(name) + '</td>',
                '  <td class="ctrl-td-num mono">' + esc(val) + '</td>',
                '  <td class="ctrl-td-unit">' + esc(unit) + '</td>',
                '</tr>'
              ].join('\n');
            })
            .join('\n'),
          '      </tbody>',
          '    </table>',
          '  </div>'
        ].join('\n')
      : '  <div class="mac-empty ctrl-sub-empty"><p class="mac-empty-title">Žádné adaptační kanály pro tuto jednotku.</p></div>';

    const bytesHtml = bytes.length
      ? [
          '  <div class="ctrl-coding-bytes">',
          bytes
            .map(function (b, idx) {
              const info = formatCodingByte(b, idx);
              return [
                '<div class="ctrl-byte-tile">',
                '  <span class="ctrl-byte-idx">' + esc(info.label) + '</span>',
                '  <span class="ctrl-byte-hex mono">' + esc(info.hex) + '</span>',
                info.desc ? '  <span class="ctrl-byte-desc">' + esc(info.desc) + '</span>' : '',
                '</div>'
              ].join('\n');
            })
            .join('\n'),
          '  </div>'
        ].join('\n')
      : '  <p class="mac-note">Jednotka neposkytuje bajty dlouhého kódování.</p>';

    subRoot.innerHTML = [
      '<div class="ctrl-sub-stack">',
      '  <section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-adapt-heading">',
      '    <div class="mac-section-head">',
      '      <h3 class="mac-section-title" id="ctrl-adapt-heading">10 · Přizpůsobení</h3>',
      '      <span class="mac-note">' + adapts.length + ' kanálů</span>',
      '    </div>',
      adaptHtml,
      '  </section>',
      '  <section class="mac-card ctrl-sub-card" aria-labelledby="ctrl-coding-heading">',
      '    <div class="mac-section-head">',
      '      <h3 class="mac-section-title" id="ctrl-coding-heading">Dlouhé kódování (Long Coding)</h3>',
      fullCoding ? '      <span class="ctrl-coding-raw mono">' + esc(fullCoding) + '</span>' : '',
      '    </div>',
      bytesHtml,
      '  </section>',
      '</div>'
    ].join('\n');
  }

  function handleSubRootClick(ev) {
    const btn = ev.target.closest('button[data-action]');
    const subRoot = ev.currentTarget;
    if (!btn || !subRoot.contains(btn)) return;

    const action = btn.dataset.action;
    const idx = parseInt(btn.dataset.idx, 10);
    if (!Number.isFinite(idx) || idx < 0) return;

    const mod = subRootContext.mod || (typeof App.getActiveModule === 'function' ? App.getActiveModule() : null);
    if (!mod) return;
    const key = getItemKey(mod, idx);

    if (action === 'run-output-test') {
      const existing = outputTestState[key];
      if (existing && existing.status === 'running') return;
      if (existing && existing.timerId) clearTimeout(existing.timerId);

      const st = { status: 'running', timerId: null };
      outputTestState[key] = st;
      renderOutputTestsTab(subRoot, mod);
      const fillEl = subRoot.querySelector('.ctrl-action-row[data-ot-idx="' + idx + '"] [data-role="ot-fill"]');
      animateFill(fillEl, TEST_DURATION_MS);

      const item = (mod.outputTests && mod.outputTests[idx]) || null;
      st.timerId = setTimeout(function () {
        st.timerId = null;
        st.status = 'done';
        if (subRootContext.el === subRoot && subRootContext.tabId === '03' && subRootContext.modId === mod.id) {
          const row = subRoot.querySelector('.ctrl-action-row[data-ot-idx="' + idx + '"]');
          if (row) {
            row.dataset.status = 'done';
            const runBtn = row.querySelector('button[data-action="run-output-test"]');
            if (runBtn) {
              runBtn.disabled = false;
              runBtn.textContent = 'Spustit znovu';
            }
            const statusEl = row.querySelector('[data-role="ot-status"]');
            if (statusEl) {
              statusEl.textContent = 'Test dokončen · Odezva OK';
              statusEl.classList.add('is-ok');
            }
            const rowFill = row.querySelector('[data-role="ot-fill"]');
            if (rowFill) {
              rowFill.classList.add('is-done');
              rowFill.style.transform = 'scaleX(1)';
            }
          }
        }
        toast('Akční člen: ' + pickLabel(item, 'test') + ' · Odezva OK');
      }, TEST_DURATION_MS);
      return;
    }

    if (action === 'ask-basic-setting') {
      const cur = basicSettingState[key];
      if (cur && cur.status === 'running') return;
      basicSettingState[key] = { status: 'confirm', timerId: null };
      renderBasicSettingsTab(subRoot, mod);
      const confirmBtn = subRoot.querySelector('.ctrl-action-row[data-bs-idx="' + idx + '"] [data-action="confirm-basic-setting"]');
      if (confirmBtn) confirmBtn.focus();
      return;
    }

    if (action === 'cancel-basic-setting') {
      basicSettingState[key] = { status: 'idle', timerId: null };
      renderBasicSettingsTab(subRoot, mod);
      const startBtn = subRoot.querySelector('.ctrl-action-row[data-bs-idx="' + idx + '"] [data-action="ask-basic-setting"]');
      if (startBtn) startBtn.focus();
      return;
    }

    if (action === 'confirm-basic-setting') {
      const cur = basicSettingState[key];
      if (cur && cur.status === 'running') return;
      if (cur && cur.timerId) clearTimeout(cur.timerId);

      const st = { status: 'running', timerId: null };
      basicSettingState[key] = st;
      renderBasicSettingsTab(subRoot, mod);
      const fillEl = subRoot.querySelector('.ctrl-action-row[data-bs-idx="' + idx + '"] [data-role="bs-fill"]');
      animateFill(fillEl, TEST_DURATION_MS);

      const item = (mod.basicSettings && mod.basicSettings[idx]) || null;
      st.timerId = setTimeout(function () {
        st.timerId = null;
        st.status = 'done';
        if (subRootContext.el === subRoot && subRootContext.tabId === '04' && subRootContext.modId === mod.id) {
          const row = subRoot.querySelector('.ctrl-action-row[data-bs-idx="' + idx + '"]');
          if (row) {
            row.dataset.status = 'done';
            const runBtn = row.querySelector('button[data-action="ask-basic-setting"]');
            if (runBtn) {
              runBtn.disabled = false;
              runBtn.textContent = 'Spustit znovu';
            }
            const statusEl = row.querySelector('[data-role="bs-status"]');
            if (statusEl) {
              statusEl.textContent = 'Základní nastavení dokončeno';
              statusEl.classList.add('is-ok');
            }
            const rowFill = row.querySelector('[data-role="bs-fill"]');
            if (rowFill) {
              rowFill.classList.add('is-done');
              rowFill.style.transform = 'scaleX(1)';
            }
          }
        }
        toast('Základní nastavení dokončeno: ' + pickLabel(item, 'procedura'));
      }, TEST_DURATION_MS);
    }
  }

  App.renderControllerSubtab = function (subRoot, tabId, mod) {
    if (!subRoot) return;
    const moduleData = mod || (typeof App.getActiveModule === 'function' ? App.getActiveModule() : null);

    if (!subRootListeners.has(subRoot)) {
      subRoot.addEventListener('click', handleSubRootClick);
      subRootListeners.add(subRoot);
    }

    subRootContext.el = subRoot;
    subRootContext.tabId = String(tabId || '');
    subRootContext.modId = moduleData ? String(moduleData.id || '') : '';
    subRootContext.mod = moduleData;

    if (tabId === '15') {
      renderReadinessTab(subRoot, moduleData);
    } else if (tabId === '03') {
      renderOutputTestsTab(subRoot, moduleData);
    } else if (tabId === '04') {
      renderBasicSettingsTab(subRoot, moduleData);
    } else if (tabId === '10') {
      renderAdaptationsTab(subRoot, moduleData);
    }
  };

  /* ==========================================================================
     Part 2: Tab 4 — Servisní funkce (2x2 Apple Light Card Grid)
     ========================================================================== */

  function ensureServiceDefaults() {
    const st = App.state || {};
    if (st.sriPreset !== 'fixed' && st.sriPreset !== 'longlife') st.sriPreset = 'fixed';
    if (typeof st.epbOpen !== 'boolean' && st.epbOpen !== null) st.epbOpen = null;
    if (st.batteryTech !== 'AGM' && st.batteryTech !== 'EFB' && st.batteryTech !== 'Klasická') {
      st.batteryTech = 'AGM';
    }
    if (st.batteryAh == null) st.batteryAh = '';
    if (!st.batteryBrand) st.batteryBrand = 'Varta';
    return st;
  }

  function syncServiceGliders(rootEl, forceImmediate) {
    const sriSeg = rootEl.querySelector('#sri-preset-seg');
    const batSeg = rootEl.querySelector('#battery-tech-seg');
    if (!sriSeg || !batSeg) return;

    const visible = sriSeg.offsetWidth > 0 && batSeg.offsetWidth > 0;
    if (!visible) {
      serviceGlidersSnapped = false;
      return;
    }

    const immediate = Boolean(forceImmediate || !serviceGlidersSnapped);
    if (typeof App.syncHorizontalGlider === 'function') {
      App.syncHorizontalGlider(sriSeg, sriSeg.querySelector('.mac-seg-btn.active'), immediate);
      App.syncHorizontalGlider(batSeg, batSeg.querySelector('.mac-seg-btn.active'), immediate);
    }
    serviceGlidersSnapped = true;
  }

  function updateServiceValues(rootEl, forceImmediate) {
    const st = ensureServiceDefaults();
    const isConnected = Boolean(App.state && App.state.connected);

    // 1. SRI Reset
    const sriReadout = rootEl.querySelector('#sri-readout');
    if (sriReadout) {
      if (isConnected && Number.isFinite(Number(st.sriRemainingKm)) && Number.isFinite(Number(st.sriRemainingDays))) {
        sriReadout.textContent =
          'Zbývá ' + formatIntCs(st.sriRemainingKm) + ' km / ' + formatDaysCs(st.sriRemainingDays);
      } else {
        sriReadout.textContent = 'Nepřipojeno k vozidlu';
      }
    }
    const sriResetBtn = rootEl.querySelector('#sri-reset-btn');
    if (sriResetBtn) sriResetBtn.disabled = !isConnected;
    const sriButtons = rootEl.querySelectorAll('#sri-preset-seg .mac-seg-btn');
    sriButtons.forEach(function (btn) {
      const active = btn.dataset.preset === st.sriPreset;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const sriNote = rootEl.querySelector('#sri-feedback');
    if (sriNote) {
      sriNote.textContent = sriMessage;
      sriNote.hidden = !sriMessage;
    }

    // 2. EPB
    const epbPanel = rootEl.querySelector('#epb-state-panel');
    const epbBadge = rootEl.querySelector('#epb-state-badge');
    const epbTitle = rootEl.querySelector('#epb-state-title');
    const epbDesc = rootEl.querySelector('#epb-state-desc');
    const epbOpenBtn = rootEl.querySelector('#epb-open-btn');
    const epbCloseBtn = rootEl.querySelector('#epb-close-btn');

    if (epbPanel) epbPanel.classList.toggle('is-open', Boolean(isConnected && st.epbOpen));
    if (epbBadge) {
      if (!isConnected) {
        epbBadge.className = 'mac-badge';
        epbBadge.textContent = 'Nepřipojeno';
      } else {
        epbBadge.className = 'mac-badge ' + (st.epbOpen ? 'mac-badge-med' : 'mac-badge-ok');
        epbBadge.textContent = st.epbOpen ? 'Servisní poloha' : 'Zavřeno';
      }
    }
    if (epbTitle) {
      if (!isConnected) {
        epbTitle.textContent = 'Stav třmenů není načten';
      } else {
        epbTitle.textContent = st.epbOpen
          ? 'Třmeny jsou otevřené v servisní poloze'
          : 'Třmeny jsou zavřené';
      }
    }
    if (epbDesc) {
      epbDesc.textContent = !isConnected
        ? 'Připojte vozidlo a spusťte Auto-Scan pro zpřístupnění servisních funkcí EPB.'
        : st.epbOpen
          ? 'Brzdové destičky lze bezpečně vyměnit. Během servisu neaktivujte parkovací brzdu.'
          : 'Normální provozní poloha pro jízdu i bezpečné zaparkování vozidla.';
    }
    if (epbOpenBtn) {
      epbOpenBtn.disabled = !isConnected || Boolean(st.epbOpen);
      epbOpenBtn.className = 'mac-btn mac-btn-secondary';
    }
    if (epbCloseBtn) {
      epbCloseBtn.disabled = !isConnected || !st.epbOpen;
      epbCloseBtn.className = 'mac-btn ' + (isConnected && st.epbOpen ? 'mac-btn-primary' : 'mac-btn-secondary');
    }

    // 3. Battery coding
    const ahInput = rootEl.querySelector('#bat-ah-input');
    if (ahInput && document.activeElement !== ahInput) {
      ahInput.value = String(st.batteryAh || '');
    }
    const batSaveBtn = rootEl.querySelector('#bat-save-btn');
    if (batSaveBtn) batSaveBtn.disabled = !isConnected;
    const brandSelect = rootEl.querySelector('#bat-brand-select');
    if (brandSelect && document.activeElement !== brandSelect) {
      brandSelect.value = st.batteryBrand;
    }
    const batButtons = rootEl.querySelectorAll('#battery-tech-seg .mac-seg-btn');
    batButtons.forEach(function (btn) {
      const active = btn.dataset.tech === st.batteryTech;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const batNote = rootEl.querySelector('#bat-feedback');
    if (batNote) {
      batNote.textContent = batteryMessage;
      batNote.classList.toggle('is-error', batteryError);
      batNote.hidden = !batteryMessage;
    }

    // 4. OBD-II summary
    const faults = getActiveOrEngineFaults();
    const protoEl = rootEl.querySelector('#obd-proto-val');
    if (protoEl) {
      protoEl.textContent = isConnected && App.VEHICLE.protocol ? App.VEHICLE.protocol : '—';
    }
    const faultsEl = rootEl.querySelector('#obd-faults-val');
    if (faultsEl) {
      if (!isConnected) {
        faultsEl.textContent = '—';
        faultsEl.className = 'svc-kv-val mono';
      } else if (faults.length) {
        faultsEl.textContent = faults
          .map(function (f) {
            return f.code;
          })
          .join(', ');
        faultsEl.className = 'svc-kv-val mono is-bad';
      } else {
        faultsEl.textContent = 'Bez aktivních chyb';
        faultsEl.className = 'svc-kv-val is-ok';
      }
    }
    const readiness = getEngineReadiness();
    const readyEl = rootEl.querySelector('#obd-readiness-val');
    if (readyEl) {
      if (!isConnected) {
        readyEl.textContent = '—';
      } else if (readiness.length) {
        let passed = 0;
        for (let i = 0; i < readiness.length; i += 1) {
          if (isReadinessPass(readiness[i])) passed += 1;
        }
        readyEl.textContent = passed + ' z ' + readiness.length + ' vyhovuje';
      } else {
        readyEl.textContent = 'Nedostupné';
      }
    }
    const obdOpenBtn = rootEl.querySelector('#obd-open-btn');
    if (obdOpenBtn) obdOpenBtn.disabled = !isConnected;

    syncServiceGliders(rootEl, forceImmediate);
  }

  function mountServiceShell(rootEl) {
    rootEl.innerHTML = [
      '<div class="svc-grid">',
      '  <section class="mac-card stagger-1 svc-card" aria-labelledby="svc-sri-title">',
      '    <div class="mac-section-head">',
      '      <h2 class="mac-section-title" id="svc-sri-title">Reset servisního intervalu</h2>',
      '      <span class="mac-note mono">17 · SRI Reset</span>',
      '    </div>',
      '    <div class="svc-readout-box">',
      '      <span class="svc-readout-label">Aktuální stav do výměny oleje</span>',
      '      <strong class="svc-readout-val" id="sri-readout">Nepřipojeno k vozidlu</strong>',
      '    </div>',
      '    <div class="svc-field">',
      '      <span class="svc-field-label">Nový servisní interval</span>',
      '      <div class="mac-seg svc-seg" id="sri-preset-seg" role="group" aria-label="Typ servisního intervalu">',
      '        <span class="glider-thumb" aria-hidden="true"></span>',
      '        <button type="button" class="mac-seg-btn active" data-preset="fixed" aria-pressed="true">Pevný 15 000 km / 1 rok</button>',
      '        <button type="button" class="mac-seg-btn" data-preset="longlife" aria-pressed="false">LongLife 30 000 km / 2 roky</button>',
      '      </div>',
      '    </div>',
      '    <div class="svc-card-foot">',
      '      <p class="svc-feedback is-ok" id="sri-feedback" aria-live="polite" hidden></p>',
      '      <button type="button" class="mac-btn mac-btn-primary" id="sri-reset-btn">Provést SRI Reset</button>',
      '    </div>',
      '  </section>',

      '  <section class="mac-card stagger-2 svc-card" aria-labelledby="svc-epb-title">',
      '    <div class="mac-section-head">',
      '      <h2 class="mac-section-title" id="svc-epb-title">Zadní elektrická brzda (EPB)</h2>',
      '      <span class="mac-note mono">03 · ABS / Brzdy</span>',
      '    </div>',
      '    <div class="svc-epb-panel" id="epb-state-panel">',
      '      <div class="svc-epb-head">',
      '        <strong class="svc-epb-title" id="epb-state-title">Třmeny jsou zavřené</strong>',
      '        <span class="mac-badge mac-badge-ok" id="epb-state-badge">Zavřeno</span>',
      '      </div>',
      '      <p class="svc-epb-desc" id="epb-state-desc">Normální provozní poloha pro jízdu i bezpečné zaparkování vozidla.</p>',
      '    </div>',
      '    <div class="svc-card-foot svc-btn-row">',
      '      <button type="button" class="mac-btn mac-btn-secondary" id="epb-open-btn">Otevřít třmeny</button>',
      '      <button type="button" class="mac-btn mac-btn-secondary" id="epb-close-btn" disabled>Zavřít třmeny</button>',
      '    </div>',
      '  </section>',

      '  <section class="mac-card stagger-3 svc-card" aria-labelledby="svc-bat-title">',
      '    <div class="mac-section-head">',
      '      <h2 class="mac-section-title" id="svc-bat-title">Kódování nové baterie</h2>',
      '      <span class="mac-note mono">19 · Gateway</span>',
      '    </div>',
      '    <div class="svc-form-row">',
      '      <label class="svc-field" for="bat-ah-input">',
      '        <span class="svc-field-label">Kapacita (Ah)</span>',
      '        <input type="number" class="mac-input mono" id="bat-ah-input" min="40" max="120" step="1" placeholder="např. 68">',
      '      </label>',
      '      <label class="svc-field" for="bat-brand-select">',
      '        <span class="svc-field-label">Výrobce</span>',
      '        <select class="mac-select" id="bat-brand-select">',
      '          <option value="Varta">Varta</option>',
      '          <option value="Exide">Exide</option>',
      '          <option value="Bosch">Bosch</option>',
      '        </select>',
      '      </label>',
      '    </div>',
      '    <div class="svc-field">',
      '      <span class="svc-field-label">Technologie baterie</span>',
      '      <div class="mac-seg svc-seg" id="battery-tech-seg" role="group" aria-label="Technologie baterie">',
      '        <span class="glider-thumb" aria-hidden="true"></span>',
      '        <button type="button" class="mac-seg-btn active" data-tech="AGM" aria-pressed="true">AGM</button>',
      '        <button type="button" class="mac-seg-btn" data-tech="EFB" aria-pressed="false">EFB</button>',
      '        <button type="button" class="mac-seg-btn" data-tech="Klasická" aria-pressed="false">Klasická</button>',
      '      </div>',
      '    </div>',
      '    <div class="svc-card-foot">',
      '      <p class="svc-feedback" id="bat-feedback" aria-live="polite" hidden></p>',
      '      <button type="button" class="mac-btn mac-btn-primary" id="bat-save-btn">Uložit kódování</button>',
      '    </div>',
      '  </section>',

      '  <section class="mac-card stagger-3 svc-card" aria-labelledby="svc-obd-title">',
      '    <div class="mac-section-head">',
      '      <h2 class="mac-section-title" id="svc-obd-title">OBD-II (Univerzální režim)</h2>',
      '      <span class="mac-note mono">Mode 01 / 03</span>',
      '    </div>',
      '    <div class="mac-group svc-obd-group">',
      '      <div class="mac-row">',
      '        <span class="svc-kv-label">Protokol</span>',
      '        <span class="svc-kv-val mono" id="obd-proto-val">—</span>',
      '      </div>',
      '      <div class="mac-row">',
      '        <span class="svc-kv-label">Aktivní chyby</span>',
      '        <span class="svc-kv-val mono" id="obd-faults-val">—</span>',
      '      </div>',
      '      <div class="mac-row">',
      '        <span class="svc-kv-label">Připravenost (Mode 01)</span>',
      '        <span class="svc-kv-val" id="obd-readiness-val">—</span>',
      '      </div>',
      '      <div class="mac-row">',
      '        <span class="svc-kv-label">Komunikační režim</span>',
      '        <span class="svc-kv-val">Standardní emisní diagnostika</span>',
      '      </div>',
      '    </div>',
      '    <div class="svc-card-foot">',
      '      <button type="button" class="mac-btn mac-btn-primary" id="obd-open-btn">Otevřít 08 · Měřené hodnoty</button>',
      '    </div>',
      '  </section>',
      '</div>'
    ].join('\n');

    // Bind persistent horizontal gliders
    const sriSeg = rootEl.querySelector('#sri-preset-seg');
    const batSeg = rootEl.querySelector('#battery-tech-seg');

    if (typeof App.observeGlider === 'function') {
      App.observeGlider(sriSeg, function () { return sriSeg.querySelector('.mac-seg-btn.active'); }, 'x');
      App.observeGlider(batSeg, function () { return batSeg.querySelector('.mac-seg-btn.active'); }, 'x');
    }

    // SRI preset toggle
    sriSeg.addEventListener('click', function (ev) {
      const btn = ev.target.closest('.mac-seg-btn[data-preset]');
      if (!btn || !sriSeg.contains(btn)) return;
      const st = ensureServiceDefaults();
      st.sriPreset = btn.dataset.preset === 'longlife' ? 'longlife' : 'fixed';
      sriSeg.querySelectorAll('.mac-seg-btn').forEach(function (b) {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (typeof App.syncHorizontalGlider === 'function') {
        App.syncHorizontalGlider(sriSeg, btn, false);
      }
    });

    // SRI reset action
    rootEl.querySelector('#sri-reset-btn').addEventListener('click', function () {
      const st = ensureServiceDefaults();
      if (st.sriPreset === 'longlife') {
        st.sriRemainingKm = 30000;
        st.sriRemainingDays = 730;
        sriMessage = 'Nastaveno: LongLife (30 000 km / 2 roky).';
        toast('SRI Reset dokončen · LongLife 30 000 km / 730 dní');
      } else {
        st.sriRemainingKm = 15000;
        st.sriRemainingDays = 365;
        sriMessage = 'Nastaveno: Pevný interval (15 000 km / 1 rok).';
        toast('SRI Reset dokončen · Pevný 15 000 km / 365 dní');
      }
      updateServiceValues(rootEl, false);
    });

    // EPB open/close
    rootEl.querySelector('#epb-open-btn').addEventListener('click', function () {
      const st = ensureServiceDefaults();
      st.epbOpen = true;
      updateServiceValues(rootEl, false);
      toast('EPB: Třmeny otevřeny do servisní polohy');
    });
    rootEl.querySelector('#epb-close-btn').addEventListener('click', function () {
      const st = ensureServiceDefaults();
      st.epbOpen = false;
      updateServiceValues(rootEl, false);
      toast('EPB: Třmeny uzavřeny do provozní polohy');
    });

    // Battery controls
    const ahInput = rootEl.querySelector('#bat-ah-input');
    const brandSelect = rootEl.querySelector('#bat-brand-select');

    ahInput.addEventListener('input', function () {
      const st = ensureServiceDefaults();
      st.batteryAh = ahInput.value;
      if (batteryError) {
        batteryError = false;
        batteryMessage = '';
        const note = rootEl.querySelector('#bat-feedback');
        if (note) {
          note.textContent = '';
          note.hidden = true;
          note.classList.remove('is-error');
        }
      }
    });

    brandSelect.addEventListener('change', function () {
      const st = ensureServiceDefaults();
      st.batteryBrand = brandSelect.value;
    });

    batSeg.addEventListener('click', function (ev) {
      const btn = ev.target.closest('.mac-seg-btn[data-tech]');
      if (!btn || !batSeg.contains(btn)) return;
      const st = ensureServiceDefaults();
      st.batteryTech = btn.dataset.tech;
      batSeg.querySelectorAll('.mac-seg-btn').forEach(function (b) {
        const active = b === btn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (typeof App.syncHorizontalGlider === 'function') {
        App.syncHorizontalGlider(batSeg, btn, false);
      }
    });

    rootEl.querySelector('#bat-save-btn').addEventListener('click', function () {
      const st = ensureServiceDefaults();
      const cap = parseInt(String(ahInput.value || '').trim(), 10);
      if (!Number.isFinite(cap) || cap < 40 || cap > 120) {
        batteryError = true;
        batteryMessage = 'Zadejte platnou kapacitu baterie v rozsahu 40–120 Ah.';
        updateServiceValues(rootEl, false);
        ahInput.focus();
        return;
      }
      st.batteryAh = String(cap);
      st.batteryBrand = brandSelect.value || 'Varta';
      batteryError = false;
      batteryMessage = 'Uloženo: ' + st.batteryAh + ' Ah · ' + st.batteryTech + ' · ' + st.batteryBrand;
      updateServiceValues(rootEl, false);
      toast('Kódování baterie uloženo (' + st.batteryAh + ' Ah ' + st.batteryTech + ' ' + st.batteryBrand + ')');
    });

    // OBD-II jump to 01 · Motor -> 08 · Měřené hodnoty
    rootEl.querySelector('#obd-open-btn').addEventListener('click', function () {
      if (typeof App.openModule === 'function') {
        App.openModule('01', '08');
      } else {
        App.state.activeModuleId = '01';
        App.state.controllerTab = '08';
        if (typeof App.switchView === 'function') App.switchView('ziva');
      }
    });

    rootEl.dataset.pruvodceMounted = '1';
    serviceGlidersSnapped = false;
  }

  App.views.pruvodce = {
    render(rootEl) {
      if (!rootEl) return;
      if (rootEl.dataset.pruvodceMounted !== '1' || !rootEl.querySelector('#sri-preset-seg')) {
        mountServiceShell(rootEl);
      }
      updateServiceValues(rootEl, false);
    }
  };
})();

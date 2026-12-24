(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  const ADAPTER_OPTIONS = ['Autocom CDP+ USB', 'ELM327 / vLinker', 'Simulátor'];
  const DEFAULT_PORT_OPTIONS = ['COM3', 'COM4', 'COM5', 'Automaticky'];
  const INTERVAL_OPTIONS = [
    { value: '250', label: '250 ms' },
    { value: '500', label: '500 ms' },
    { value: '1000', label: '1 000 ms' }
  ];
  const SAFETY_OPTIONS = [
    { value: 'read_only', label: 'Pouze čtení' },
    { value: 'ask', label: 'Zeptat se před akcí' }
  ];
  const PRESSURE_OPTIONS = ['bar', 'kPa', 'psi'];
  const TEMP_OPTIONS = [
    { value: 'C', label: '°C' },
    { value: 'F', label: '°F' }
  ];
  const EXPORT_OPTIONS = [
    { value: 'txt', label: 'Protokol VCDS (.txt)' },
    { value: 'json', label: 'JSON (.json)' }
  ];
  const GEMINI_MODEL_OPTIONS = [
    { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
    { value: 'gemini-3.5-flash-lite', label: 'Flash-Lite' },
    { value: 'gemini-4-neon', label: 'Gemini 4 Neon' }
  ];

  let geminiKeyVisible = false;
  let geminiStatusText = '';
  let geminiStatusTone = ''; // '' | 'ok' | 'error'

  function renderSegHtml(settingKey, ariaLabel, options) {
    const esc = App.escapeHtml;
    const buttons = options
      .map(function (opt) {
        const value = typeof opt === 'string' ? opt : opt.value;
        const label = typeof opt === 'string' ? opt : opt.label;
        return (
          '<button type="button" class="mac-seg-btn" ' +
          'data-setting="' + esc(settingKey) + '" ' +
          'data-value="' + esc(value) + '" ' +
          'data-label="' + esc(label) + '" ' +
          'aria-pressed="false">' +
          esc(label) +
          '</button>'
        );
      })
      .join('');

    return (
      '<div class="mac-seg" role="group" aria-label="' + esc(ariaLabel) + '" data-seg="' + esc(settingKey) + '">' +
      '<span class="glider-thumb" aria-hidden="true"></span>' +
      buttons +
      '</div>'
    );
  }

  function buildPortOptionsHtml() {
    const esc = App.escapeHtml;
    const detected = Array.isArray(App.state && App.state.availablePorts)
      ? App.state.availablePorts
      : [];
    const items = [];
    const seen = new Set();

    detected.forEach(function (p) {
      if (!p || !p.portName || seen.has(p.portName)) return;
      seen.add(p.portName);
      items.push({ value: p.portName, label: p.label || p.portName });
    });

    if (items.length === 0) {
      DEFAULT_PORT_OPTIONS.forEach(function (p) {
        if (seen.has(p)) return;
        seen.add(p);
        items.push({ value: p, label: p });
      });
    } else if (!seen.has('Automaticky')) {
      items.push({ value: 'Automaticky', label: 'Automaticky' });
    }

    const cur = App.state && App.state.settings && App.state.settings.port;
    if (cur && !seen.has(cur)) {
      items.unshift({ value: cur, label: cur });
    }

    return items
      .map(function (it) {
        return '<option value="' + esc(it.value) + '">' + esc(it.label) + '</option>';
      })
      .join('');
  }

  function renderTemplate() {
    const esc = App.escapeHtml;
    const storeNote =
      App.bridge && App.bridge.isTauri
        ? 'Nastavení se ukládá lokálně ve Windows a API klíč do správce pověření Windows.'
        : 'Nastavení se ukládá lokálně v prohlížeči.';

    return (
      '<div class="settings-shell">' +
        /* 1. PŘIPOJENÍ A ROZHRANÍ */
        '<section class="settings-section stagger-1" aria-labelledby="set-sec-connection">' +
          '<h2 class="settings-section-title" id="set-sec-connection">PŘIPOJENÍ A ROZHRANÍ</h2>' +
          '<div class="mac-group settings-group">' +
            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Diagnostický adaptér</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('adapter', 'Diagnostický adaptér', ADAPTER_OPTIONS) +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<label class="settings-label" for="set-port">Sériový port</label>' +
                '<div class="settings-desc">Změna portu se hned projeví v záhlaví vozidla.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                '<select class="mac-select" id="set-port">' + buildPortOptionsHtml() + '</select>' +
                '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" id="set-refresh-ports-btn">Obnovit porty</button>' +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<label class="settings-label" for="set-wsc">WSC kód dílny</label>' +
                '<div class="settings-desc" id="desc-wsc">Pětimístný kód servisu zobrazený u kódování jednotek a v protokolech.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                '<input type="text" class="mac-input mono settings-wsc-input" id="set-wsc" maxlength="5" inputmode="numeric" pattern="[0-9]{1,5}" autocomplete="off" spellcheck="false" aria-describedby="desc-wsc" />' +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Interval vzorkování</div>' +
                '<div class="settings-desc">Rychlost překreslování grafu živých dat.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('interval', 'Interval vzorkování', INTERVAL_OPTIONS) +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row settings-row-stack">' +
              '<div class="settings-row-main">' +
                '<div class="settings-row-info">' +
                  '<div class="settings-label">Kontrola rozhraní</div>' +
                  '<div class="settings-desc">Ověří sériový port, adaptér a komunikaci CAN / K1 / K2.</div>' +
                '</div>' +
                '<div class="settings-row-ctl">' +
                  '<button type="button" class="mac-btn mac-btn-secondary" id="set-check-conn-btn">Test portu</button>' +
                '</div>' +
              '</div>' +
              '<p class="settings-conn-result" id="set-conn-result" role="status" aria-live="polite"></p>' +
            '</div>' +
          '</div>' +
        '</section>' +

        /* 2. BEZPEČNOST */
        '<section class="settings-section stagger-2" aria-labelledby="set-sec-safety">' +
          '<h2 class="settings-section-title" id="set-sec-safety">BEZPEČNOST</h2>' +
          '<div class="mac-group settings-group">' +
            '<div class="mac-row settings-row settings-row-stack">' +
              '<div class="settings-row-main">' +
                '<div class="settings-row-info">' +
                  '<div class="settings-label">Režim zásahů do vozidla</div>' +
                  '<div class="settings-desc">K dispozici jsou pouze dva bezpečné režimy bez automatického povolení.</div>' +
                '</div>' +
                '<div class="settings-row-ctl">' +
                  renderSegHtml('safetyMode', 'Režim zásahů do vozidla', SAFETY_OPTIONS) +
                '</div>' +
              '</div>' +
              '<p class="settings-conn-result" id="set-safety-status" role="status" aria-live="polite"></p>' +
            '</div>' +

            '<div class="mac-row settings-row settings-row-switch">' +
              '<div class="settings-row-info">' +
                '<label class="settings-label" for="set-web-search">Vyhledávání ověřených postupů na internetu</label>' +
                '<div class="settings-desc" id="desc-web-search">Před radou nebo návrhem akce dohledá ověřené postupy, podmínky a možná rizika na internetu.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                '<button type="button" class="mac-switch" id="set-web-search" role="switch" aria-checked="true" aria-describedby="desc-web-search" data-switch="webSearchEnabled">' +
                  '<span class="mac-switch-knob" aria-hidden="true"></span>' +
                '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        /* 3. GEMINI API */
        '<section class="settings-section stagger-2" aria-labelledby="set-sec-gemini">' +
          '<h2 class="settings-section-title" id="set-sec-gemini">GEMINI API</h2>' +
          '<div class="mac-group settings-group">' +
            '<div class="mac-row settings-row settings-row-stack">' +
              '<div class="settings-row-main">' +
                '<div class="settings-row-info">' +
                  '<label class="settings-label" for="set-gemini-key">API klíč Gemini</label>' +
                  '<div class="settings-desc" id="desc-gemini-key">Klíč z aistudio.google.com pro záložku Chat. Nikdy se nezapisuje do exportovaných protokolů.</div>' +
                '</div>' +
                '<div class="settings-row-ctl settings-key-ctl">' +
                  '<input type="password" class="mac-input mono settings-key-input" id="set-gemini-key" placeholder="AIza…" autocomplete="off" spellcheck="false" aria-describedby="desc-gemini-key" />' +
                  '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" id="set-gemini-toggle" aria-pressed="false">Zobrazit</button>' +
                  '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" id="set-gemini-save">Uložit</button>' +
                  '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" id="set-gemini-verify" hidden>Ověřit klíč</button>' +
                  '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" id="set-gemini-clear" hidden>Smazat</button>' +
                '</div>' +
              '</div>' +
              '<p class="settings-conn-result" id="set-gemini-status" role="status" aria-live="polite"></p>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Model Gemini</div>' +
                '<div class="settings-desc">Výchozí model použitý pro odpovědi v záložce Chat.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('geminiModel', 'Model Gemini', GEMINI_MODEL_OPTIONS) +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        /* 4. JEDNOTKY A EXPORT */
        '<section class="settings-section stagger-3" aria-labelledby="set-sec-units">' +
          '<h2 class="settings-section-title" id="set-sec-units">JEDNOTKY A EXPORT</h2>' +
          '<div class="mac-group settings-group">' +
            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Jednotka tlaku</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('pressureUnit', 'Jednotka tlaku', PRESSURE_OPTIONS) +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Jednotka teploty</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('tempUnit', 'Jednotka teploty', TEMP_OPTIONS) +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row">' +
              '<div class="settings-row-info">' +
                '<div class="settings-label">Formát exportu</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                renderSegHtml('exportFormat', 'Formát exportu', EXPORT_OPTIONS) +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        /* 5. CHOVÁNÍ APLIKACE */
        '<section class="settings-section stagger-3" aria-labelledby="set-sec-behavior">' +
          '<h2 class="settings-section-title" id="set-sec-behavior">CHOVÁNÍ APLIKACE</h2>' +
          '<div class="mac-group settings-group">' +
            '<div class="mac-row settings-row settings-row-switch">' +
              '<div class="settings-row-info">' +
                '<label class="settings-label" for="set-auto-save">Automaticky ukládat měření do historie</label>' +
                '<div class="settings-desc" id="desc-auto-save">Každé načtení uloží nový záznam s datem a hodnotami.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                '<button type="button" class="mac-switch" id="set-auto-save" role="switch" aria-checked="false" aria-describedby="desc-auto-save" data-switch="autoSave">' +
                  '<span class="mac-switch-knob" aria-hidden="true"></span>' +
                '</button>' +
              '</div>' +
            '</div>' +

            '<div class="mac-row settings-row settings-row-switch">' +
              '<div class="settings-row-info">' +
                '<label class="settings-label" for="set-sound-alert">Zvukové upozornění na chybu</label>' +
                '<div class="settings-desc" id="desc-sound-alert">Krátký tón při zjištění chyby s vysokou prioritou.</div>' +
              '</div>' +
              '<div class="settings-row-ctl">' +
                '<button type="button" class="mac-switch" id="set-sound-alert" role="switch" aria-checked="false" aria-describedby="desc-sound-alert" data-switch="soundAlert">' +
                  '<span class="mac-switch-knob" aria-hidden="true"></span>' +
                '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +

        /* Footer */
        '<div class="settings-footer stagger-3">' +
          '<p class="settings-footer-note">' + esc(storeNote) + '</p>' +
          '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" id="set-reset-btn">Obnovit výchozí</button>' +
        '</div>' +
      '</div>'
    );
  }

  function syncAllGliders(rootEl, forceImmediate) {
    if (typeof App.syncHorizontalGlider !== 'function') return;
    const segs = rootEl.querySelectorAll('.mac-seg[data-seg]');
    segs.forEach(function (segEl) {
      const activeBtn = segEl.querySelector('.mac-seg-btn.active');
      const isVisible = Boolean(activeBtn && activeBtn.offsetWidth > 0);
      if (!isVisible) {
        segEl.dataset.gliderReady = 'false';
        App.syncHorizontalGlider(segEl, activeBtn, true);
        return;
      }
      const immediate = Boolean(forceImmediate) || segEl.dataset.gliderReady !== 'true';
      App.syncHorizontalGlider(segEl, activeBtn, immediate);
      segEl.dataset.gliderReady = 'true';
    });
  }

  function attachGliderObservers(rootEl) {
    if (typeof App.observeGlider !== 'function') return;
    const segs = rootEl.querySelectorAll('.mac-seg[data-seg]');
    segs.forEach(function (segEl) {
      if (segEl.dataset.gliderObserved === 'true') return;
      App.observeGlider(
        segEl,
        function () {
          return segEl.querySelector('.mac-seg-btn.active');
        },
        'x'
      );
      segEl.dataset.gliderObserved = 'true';
    });
  }

  function syncSafetyStatusEl(rootEl) {
    const el = rootEl.querySelector('#set-safety-status');
    if (!el) return;
    const mode = App.state.settings.safetyMode === 'ask' ? 'ask' : 'read_only';
    el.classList.remove('is-ok', 'is-warn', 'is-error');
    if (mode === 'ask') {
      el.textContent =
        'Režim Zeptat se před akcí — před každým zásahem aplikace vyhledá ověřený postup, vypíše podmínky a všechna možná rizika a vyžádá si vaše výslovné potvrzení.';
      el.classList.add('is-warn');
    } else {
      el.textContent =
        'Pouze čtení je aktivní — aplikace umí jen vyčítat data. Žádný zápis, mazání závad ani změna nastavení přes chat nelze provést.';
      el.classList.add('is-ok');
    }
  }

  function syncGeminiStatusEl(rootEl) {
    const statusEl = rootEl.querySelector('#set-gemini-status');
    if (!statusEl) return;
    const saved = Boolean(App.state.geminiKeySaved);
    const masked = String(App.state.geminiKeyMasked || '');
    const where = App.bridge && App.bridge.isTauri ? 'v trezoru Windows' : 'lokálně';

    statusEl.classList.remove('is-ok', 'is-warn', 'is-error');
    if (geminiStatusText) {
      statusEl.textContent = geminiStatusText;
      if (geminiStatusTone === 'error') statusEl.classList.add('is-error');
      else if (geminiStatusTone === 'ok') statusEl.classList.add('is-ok');
      return;
    }

    if (saved) {
      statusEl.textContent = 'Klíč uložen ' + where + ' (' + masked + ').';
      statusEl.classList.add('is-ok');
    } else {
      statusEl.textContent = 'API klíč není zadaný. Chat běží v ukázkovém režimu.';
    }
  }

  function syncPortSelect(rootEl) {
    const portSelect = rootEl.querySelector('#set-port');
    if (!portSelect) return;
    const nextHtml = buildPortOptionsHtml();
    if (portSelect.innerHTML !== nextHtml) {
      portSelect.innerHTML = nextHtml;
    }
    if (portSelect.value !== App.state.settings.port) {
      portSelect.value = App.state.settings.port;
    }
  }

  function syncControls(rootEl, forceImmediate, clearKeyInput) {
    const s = App.state.settings;

    const segButtons = rootEl.querySelectorAll('.mac-seg-btn[data-setting]');
    segButtons.forEach(function (btn) {
      const key = btn.dataset.setting;
      const val = btn.dataset.value;
      const isMatch = String(s[key]) === val;
      btn.classList.toggle('active', isMatch);
      btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
    });

    syncPortSelect(rootEl);

    const wscInput = rootEl.querySelector('#set-wsc');
    if (wscInput) {
      const fallbackWsc = (App.DEFAULT_SETTINGS && App.DEFAULT_SETTINGS.wsc) || '73430';
      const wscVal = String(s.wsc || fallbackWsc);
      if (document.activeElement !== wscInput && wscInput.value !== wscVal) {
        wscInput.value = wscVal;
      }
    }

    const keyInput = rootEl.querySelector('#set-gemini-key');
    if (keyInput) {
      const nextType = geminiKeyVisible ? 'text' : 'password';
      if (keyInput.type !== nextType) {
        keyInput.type = nextType;
      }
      if (clearKeyInput) {
        keyInput.value = '';
      }
    }

    const toggleBtn = rootEl.querySelector('#set-gemini-toggle');
    if (toggleBtn) {
      toggleBtn.textContent = geminiKeyVisible ? 'Skrýt' : 'Zobrazit';
      toggleBtn.setAttribute('aria-pressed', geminiKeyVisible ? 'true' : 'false');
    }

    const saved = Boolean(App.state.geminiKeySaved);
    const clearBtn = rootEl.querySelector('#set-gemini-clear');
    if (clearBtn) clearBtn.hidden = !saved;
    const verifyBtn = rootEl.querySelector('#set-gemini-verify');
    if (verifyBtn) verifyBtn.hidden = !saved;

    syncSafetyStatusEl(rootEl);
    syncGeminiStatusEl(rootEl);

    const switches = rootEl.querySelectorAll('.mac-switch[data-switch]');
    switches.forEach(function (sw) {
      const key = sw.dataset.switch;
      const checked = Boolean(s[key]);
      sw.setAttribute('aria-checked', checked ? 'true' : 'false');
    });

    const connEl = rootEl.querySelector('#set-conn-result');
    if (connEl) {
      const hint = App.state.ftdiDriverHint;
      const text = App.state.connCheckText || hint || 'Kontrola komunikace zatím neproběhla.';
      connEl.textContent = text;
      connEl.classList.remove('is-ok', 'is-warn', 'is-error');
      if (App.state.connCheckOk) {
        connEl.classList.add('is-ok');
      } else if (hint && !App.state.connCheckText) {
        connEl.classList.add('is-warn');
      }
    }

    syncAllGliders(rootEl, forceImmediate);
  }

  async function saveGeminiKey(rootEl) {
    const keyInput = rootEl.querySelector('#set-gemini-key');
    if (!keyInput) return;
    const raw = keyInput.value.trim();

    try {
      const res = await App.bridge.saveGeminiKey(raw);
      App.state.geminiKeySaved = Boolean(res && res.saved);
      App.state.geminiKeyMasked = (res && res.masked) || '';
      geminiKeyVisible = false;
      geminiStatusText = '';
      geminiStatusTone = '';
      syncControls(rootEl, false, true);
      App.showToast(res && res.saved ? 'API klíč Gemini uložen' : 'API klíč Gemini odebrán');
    } catch (err) {
      geminiStatusText = String((err && err.message) || err || 'Neplatný API klíč.');
      geminiStatusTone = 'error';
      syncControls(rootEl, false, false);
    }
  }

  function markConnectionChanged() {
    if (App.state.connCheckOk) {
      App.state.connCheckOk = false;
      App.state.connCheckText = 'Nastavení připojení se změnilo. Spusťte test portu znovu.';
    }
  }

  function bindEvents(rootEl) {
    rootEl.addEventListener('click', async function (ev) {
      const segBtn = ev.target.closest('.mac-seg-btn[data-setting]');
      if (segBtn && rootEl.contains(segBtn)) {
        const key = segBtn.dataset.setting;
        const rawVal = segBtn.dataset.value;
        const nextVal = key === 'interval' ? Number(rawVal) : rawVal;

        if (App.state.settings[key] !== nextVal) {
          App.state.settings[key] = nextVal;
          App.saveSettings();

          if (key === 'adapter') {
            markConnectionChanged();
            App.updateChrome();
          } else if (key === 'interval') {
            App.syncLiveTimer();
          } else if (key === 'safetyMode') {
            if (nextVal === 'read_only' && App.state.pendingAction) {
              App.state.pendingAction = null;
            }
            App.showToast(
              nextVal === 'ask'
                ? 'Bezpečnostní režim: Zeptat se před akcí'
                : 'Bezpečnostní režim: Pouze čtení'
            );
          }
          syncControls(rootEl, false, false);
        }
        return;
      }

      const swBtn = ev.target.closest('.mac-switch[data-switch]');
      if (swBtn && rootEl.contains(swBtn)) {
        const key = swBtn.dataset.switch;
        App.state.settings[key] = !App.state.settings[key];
        App.saveSettings();
        syncControls(rootEl, false, false);
        return;
      }

      const refreshBtn = ev.target.closest('#set-refresh-ports-btn');
      if (refreshBtn && rootEl.contains(refreshBtn)) {
        refreshBtn.disabled = true;
        try {
          const ports = await App.bridge.listPorts();
          App.state.availablePorts = Array.isArray(ports) ? ports : [];
          syncPortSelect(rootEl);
          App.showToast(
            App.state.availablePorts.length > 0
              ? 'Nalezeno portů: ' + App.state.availablePorts.length
              : 'Žádný COM port nebyl nalezen'
          );
        } catch (_err) {
          App.showToast('Obnovení portů se nezdařilo');
        } finally {
          refreshBtn.disabled = false;
        }
        return;
      }

      const checkBtn = ev.target.closest('#set-check-conn-btn');
      if (checkBtn && rootEl.contains(checkBtn)) {
        checkBtn.disabled = true;
        const s = App.state.settings;
        try {
          const res = await App.bridge.testPort(s.adapter, s.port);
          App.state.connCheckOk = Boolean(res && res.ok);
          App.state.connCheckText =
            (res && res.message) || 'Test portu nevrátil žádnou odpověď.';
          syncControls(rootEl, false, false);
          App.showToast(App.state.connCheckOk ? 'Test portu: OK' : 'Test portu: chyba');
        } catch (err) {
          App.state.connCheckOk = false;
          App.state.connCheckText = String((err && err.message) || err);
          syncControls(rootEl, false, false);
        } finally {
          checkBtn.disabled = false;
        }
        return;
      }

      const toggleBtn = ev.target.closest('#set-gemini-toggle');
      if (toggleBtn && rootEl.contains(toggleBtn)) {
        geminiKeyVisible = !geminiKeyVisible;
        syncControls(rootEl, false, false);
        return;
      }

      const saveKeyBtn = ev.target.closest('#set-gemini-save');
      if (saveKeyBtn && rootEl.contains(saveKeyBtn)) {
        await saveGeminiKey(rootEl);
        return;
      }

      const verifyKeyBtn = ev.target.closest('#set-gemini-verify');
      if (verifyKeyBtn && rootEl.contains(verifyKeyBtn)) {
        verifyKeyBtn.disabled = true;
        geminiStatusText = 'Ověřuji spojení se serverem Gemini…';
        geminiStatusTone = '';
        syncGeminiStatusEl(rootEl);
        try {
          const keyInput = rootEl.querySelector('#set-gemini-key');
          const res = await App.bridge.verifyGeminiKey(keyInput ? keyInput.value : '');
          geminiStatusText = (res && res.message) || 'Ověření dokončeno.';
          geminiStatusTone = res && res.ok ? 'ok' : 'error';
          syncGeminiStatusEl(rootEl);
        } catch (err) {
          geminiStatusText = String((err && err.message) || err);
          geminiStatusTone = 'error';
          syncGeminiStatusEl(rootEl);
        } finally {
          verifyKeyBtn.disabled = false;
        }
        return;
      }

      const clearKeyBtn = ev.target.closest('#set-gemini-clear');
      if (clearKeyBtn && rootEl.contains(clearKeyBtn)) {
        try {
          await App.bridge.deleteGeminiKey();
          App.state.geminiKeySaved = false;
          App.state.geminiKeyMasked = '';
          geminiStatusText = '';
          geminiStatusTone = '';
          geminiKeyVisible = false;
          syncControls(rootEl, false, true);
          App.showToast('API klíč Gemini smazán');
        } catch (err) {
          geminiStatusText = String((err && err.message) || err);
          geminiStatusTone = 'error';
          syncGeminiStatusEl(rootEl);
        }
        return;
      }

      const resetBtn = ev.target.closest('#set-reset-btn');
      if (resetBtn && rootEl.contains(resetBtn)) {
        geminiKeyVisible = false;
        geminiStatusText = '';
        geminiStatusTone = '';
        App.resetSettings();
        App.renderCurrentView();
        syncControls(rootEl, false, true);
        App.syncLiveTimer();
        App.showToast('Výchozí nastavení obnoveno');
      }
    });

    rootEl.addEventListener('keydown', function (ev) {
      const keyInput = ev.target.closest('#set-gemini-key');
      if (keyInput && rootEl.contains(keyInput) && ev.key === 'Enter') {
        ev.preventDefault();
        saveGeminiKey(rootEl);
      }
    });

    rootEl.addEventListener('input', function (ev) {
      const keyInput = ev.target.closest('#set-gemini-key');
      if (keyInput && rootEl.contains(keyInput)) {
        if (geminiStatusText) {
          geminiStatusText = '';
          geminiStatusTone = '';
          syncGeminiStatusEl(rootEl);
        }
        return;
      }

      const wscInput = ev.target.closest('#set-wsc');
      if (wscInput && rootEl.contains(wscInput)) {
        const cleaned = wscInput.value.replace(/\D/g, '').slice(0, 5);
        if (wscInput.value !== cleaned) {
          wscInput.value = cleaned;
        }
        if (cleaned.length > 0 && App.state.settings.wsc !== cleaned) {
          App.state.settings.wsc = cleaned;
          App.saveSettings();
        }
      }
    });

    rootEl.addEventListener('change', function (ev) {
      const portSelect = ev.target.closest('#set-port');
      if (portSelect && rootEl.contains(portSelect)) {
        const nextPort = portSelect.value;
        if (App.state.settings.port !== nextPort) {
          App.state.settings.port = nextPort;
          App.saveSettings();
          markConnectionChanged();
          App.updateChrome();
          syncControls(rootEl, false, false);
        }
        return;
      }

      const wscInput = ev.target.closest('#set-wsc');
      if (wscInput && rootEl.contains(wscInput)) {
        const cleaned = wscInput.value.replace(/\D/g, '').slice(0, 5);
        const fallbackWsc = (App.DEFAULT_SETTINGS && App.DEFAULT_SETTINGS.wsc) || '73430';
        const nextWsc = cleaned.length > 0 ? cleaned : fallbackWsc;
        if (wscInput.value !== nextWsc) {
          wscInput.value = nextWsc;
        }
        if (App.state.settings.wsc !== nextWsc) {
          App.state.settings.wsc = nextWsc;
          App.saveSettings();
        }
      }
    });
  }

  App.views.nastaveni = {
    render(rootEl) {
      if (!rootEl) return;
      if (rootEl.dataset.mounted !== 'true') {
        rootEl.innerHTML = renderTemplate();
        bindEvents(rootEl);
        rootEl.dataset.mounted = 'true';
        syncControls(rootEl, true, true);
        attachGliderObservers(rootEl);
        return;
      }
      syncControls(rootEl, false, false);
    }
  };
})();

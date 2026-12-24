(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  let liveTimerId = null;
  let toastTimerId = null;
  let scanIntervalId = null;
  let viewEnterTimerId = null;
  let lastExport = null;
  let clearScope = 'module';
  let clearTargetModuleId = '01';
  let livePollingBusy = false;

  function adapterDisplayShort(adapter) {
    return String(adapter || 'Autocom CDP+ USB').replace(/\s+USB$/i, '');
  }

  function clamp(val, lo, hi) {
    return Math.min(hi, Math.max(lo, val));
  }

  function roundTo(val, decimals) {
    const f = Math.pow(10, decimals);
    return Math.round(val * f) / f;
  }

  function faultCountLabel(count) {
    if (count === 0) return '0 závad';
    if (count === 1) return '1 závada';
    if (count >= 2 && count <= 4) return count + ' závady';
    return count + ' závad';
  }

  function findModule(id) {
    const norm = String(id || '').trim().toUpperCase();
    if (typeof App.getModule === 'function') {
      return App.getModule(norm) || null;
    }
    const list = App.state && App.state.modules;
    if (!Array.isArray(list)) return null;
    return (
      list.find(function (m) {
        return String(m.id).toUpperCase() === norm;
      }) || null
    );
  }

  function getActiveModuleSafe() {
    if (typeof App.getActiveModule === 'function') {
      return App.getActiveModule();
    }
    return findModule(App.state && App.state.activeModuleId);
  }

  function getInstalledModulesSafe() {
    if (typeof App.getInstalledModules === 'function') {
      return App.getInstalledModules();
    }
    const list = App.state && App.state.modules;
    if (!Array.isArray(list)) return [];
    return list.filter(function (m) {
      return Boolean(m.installed);
    });
  }

  function getTotalFaultsSafe() {
    if (typeof App.getTotalFaultCount === 'function') {
      return App.getTotalFaultCount();
    }
    const installed = getInstalledModulesSafe();
    if (installed.length === 0) {
      return Array.isArray(App.state && App.state.faults) ? App.state.faults.length : 0;
    }
    return installed.reduce(function (sum, m) {
      return sum + (Array.isArray(m.faults) ? m.faults.length : 0);
    }, 0);
  }

  function getChannelValueById(id) {
    const list = App.state && App.state.channels;
    if (!Array.isArray(list)) return null;
    const ch = list.find(function (c) {
      return c.id === id;
    });
    return ch ? ch.value : null;
  }

  function mergeLiveReadings(readings) {
    if (!Array.isArray(readings) || readings.length === 0) return;
    if (!Array.isArray(App.state.channels)) App.state.channels = [];

    readings.forEach(function (r) {
      let existing = App.state.channels.find(function (c) {
        return c.id === r.id;
      });
      if (!existing) {
        existing = {
          id: r.id,
          name: r.name,
          kind: r.kind || 'raw',
          unit: r.unit || '',
          dec: typeof r.dec === 'number' ? r.dec : 0,
          value: r.value,
          normText: r.normText || '',
          scaleMin: typeof r.scaleMin === 'number' ? r.scaleMin : 0,
          scaleMax: typeof r.scaleMax === 'number' ? r.scaleMax : 100,
          anomaly: Boolean(r.anomaly),
          history: [r.value],
          min: r.value,
          max: r.value
        };
        App.state.channels.push(existing);
      } else {
        existing.value = r.value;
        existing.anomaly = Boolean(r.anomaly);
        if (r.normText) existing.normText = r.normText;
        if (!Array.isArray(existing.history)) existing.history = [];
        existing.history.push(r.value);
        if (existing.history.length > 24) existing.history.shift();
        if (typeof existing.min !== 'number' || r.value < existing.min) existing.min = r.value;
        if (typeof existing.max !== 'number' || r.value > existing.max) existing.max = r.value;
      }
    });

    if (!App.state.selectedChannelId && App.state.channels[0]) {
      App.state.selectedChannelId = App.state.channels[0].id;
    }
  }

  function syncLatestHistoryRecord() {
    // History is persisted by the Rust backend upon real Auto-Scan
  }

  function syncNavGlider(immediate) {
    const navEl = document.getElementById('main-nav');
    if (!navEl || typeof App.syncHorizontalGlider !== 'function') return;
    const activeBtn = navEl.querySelector('.seg-btn[aria-current="page"]');
    App.syncHorizontalGlider(navEl, activeBtn, Boolean(immediate));
  }

  function closeDialog(dialogId) {
    const dlg = document.getElementById(dialogId);
    if (!dlg) return;
    if (typeof dlg.close === 'function' && dlg.open) {
      dlg.close();
    } else {
      dlg.removeAttribute('open');
    }
  }

  function openDialog(dlg) {
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute('open', '');
    }
  }

  App.updateChrome = function (immediate) {
    const state = App.state;
    if (!state) return;

    const settings = state.settings || {};
    const viewId = state.view || 'prehled';

    const titleEl = document.getElementById('vehicle-title');
    if (titleEl) {
      const nextTitle = (App.VEHICLE && App.VEHICLE.name) || 'Nepřipojeno k vozidlu';
      if (titleEl.textContent !== nextTitle) {
        titleEl.textContent = nextTitle;
      }
    }

    const metaEl = document.getElementById('vehicle-meta');
    if (metaEl) {
      const port = settings.port || 'Automaticky';
      const adapterShort = adapterDisplayShort(settings.adapter);
      const parts = [];
      if (App.state.connected && App.VEHICLE) {
        if (App.VEHICLE.vin) parts.push('VIN ' + App.VEHICLE.vin);
        if (App.VEHICLE.voltage) parts.push(App.VEHICLE.voltage);
        parts.push(port, adapterShort);
      } else {
        parts.push('Připojte diagnostický kabel', port, adapterShort);
      }
      const nextMeta = parts.join(' · ');
      if (metaEl.textContent !== nextMeta) {
        metaEl.textContent = nextMeta;
      }
    }

    const navUnitBtn = document.getElementById('nav-unit');
    if (navUnitBtn) {
      const mod = getActiveModuleSafe();
      let nextLabel = 'Jednotka';
      if (mod) {
        const faultCount = Array.isArray(mod.faults) ? mod.faults.length : 0;
        const suffix = faultCount > 0 ? ' (' + faultCount + ')' : '';
        nextLabel = mod.id + ' · ' + (mod.shortName || mod.name) + suffix;
      }
      if (navUnitBtn.textContent !== nextLabel) {
        navUnitBtn.textContent = nextLabel;
      }
    }

    const navButtons = document.querySelectorAll('#main-nav .seg-btn[data-view]');
    for (let i = 0; i < navButtons.length; i += 1) {
      const btn = navButtons[i];
      if (btn.dataset.view === viewId) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    }

    syncNavGlider(Boolean(immediate));
  };

  App.renderCurrentView = function (immediate) {
    App.updateChrome(Boolean(immediate));
    const viewId = (App.state && App.state.view) || 'prehled';
    const targetEl = document.getElementById('view-' + viewId);
    const mod = App.views && App.views[viewId];
    if (targetEl && mod && typeof mod.render === 'function') {
      mod.render(targetEl);
    }
  };

  App.switchView = function (viewId) {
    const order = Array.isArray(App.VIEW_ORDER)
      ? App.VIEW_ORDER
      : ['prehled', 'chyby', 'ziva', 'pruvodce', 'historie', 'chat', 'nastaveni'];
    const nextView = order.indexOf(viewId) >= 0 ? viewId : 'prehled';
    const prevView = App.state.view || 'prehled';
    const prevIdx = order.indexOf(prevView);
    const nextIdx = order.indexOf(nextView);

    App.state.view = nextView;

    if (viewEnterTimerId !== null) {
      clearTimeout(viewEnterTimerId);
      viewEnterTimerId = null;
    }

    const sections = document.querySelectorAll('#view-stage .view');
    for (let i = 0; i < sections.length; i += 1) {
      const sec = sections[i];
      const isTarget = sec.id === 'view-' + nextView;
      sec.hidden = !isTarget;
      sec.classList.remove('active', 'enter-right', 'enter-left');
      if (isTarget) {
        sec.classList.add('active');
        if (nextIdx !== prevIdx) {
          sec.classList.add(nextIdx > prevIdx ? 'enter-right' : 'enter-left');
        }
      }
    }

    if (nextIdx !== prevIdx) {
      viewEnterTimerId = setTimeout(function () {
        const currentSec = document.getElementById('view-' + App.state.view);
        if (currentSec) {
          currentSec.classList.remove('enter-right', 'enter-left');
        }
        viewEnterTimerId = null;
      }, 380);
    }

    App.renderCurrentView(false);
    App.syncLiveTimer();
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  App.openModule = function (id, tabId) {
    const mod = findModule(id);
    if (!mod || !mod.installed) {
      return false;
    }

    const nextTab = tabId || '02';
    App.state.activeModuleId = mod.id;
    App.state.controllerTab = nextTab;
    App.state.selectedFaultCode =
      Array.isArray(mod.faults) && mod.faults.length > 0 ? mod.faults[0].code : null;

    if (App.state.view !== 'ziva') {
      App.switchView('ziva');
    } else {
      App.renderCurrentView(false);
      App.syncLiveTimer();
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    }
    return true;
  };

  App.syncLiveTimer = function () {
    if (liveTimerId !== null) {
      clearInterval(liveTimerId);
      liveTimerId = null;
    }

    const state = App.state;
    const canTick =
      state &&
      state.connected &&
      state.view === 'ziva' &&
      state.activeModuleId === '01' &&
      state.controllerTab === '08' &&
      state.liveRunning &&
      !document.hidden;

    if (!canTick) return;

    const intervalMs = Math.max(400, Number((state.settings && state.settings.interval) || 500));
    liveTimerId = setInterval(async function () {
      const s = App.state;
      if (
        livePollingBusy ||
        !s ||
        !s.connected ||
        s.view !== 'ziva' ||
        s.activeModuleId !== '01' ||
        s.controllerTab !== '08' ||
        !s.liveRunning ||
        document.hidden
      ) {
        return;
      }
      livePollingBusy = true;
      try {
        const readings = await App.bridge.readLiveSensors(s.settings.adapter, s.settings.port);
        mergeLiveReadings(readings);
        if (App.views.ziva && typeof App.views.ziva.updateLive === 'function') {
          App.views.ziva.updateLive();
        }
      } catch (_err) {
        App.state.liveRunning = false;
        App.syncLiveTimer();
      } finally {
        livePollingBusy = false;
      }
    }, intervalMs);
  };

  App.showToast = function (msg) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = String(msg || '');
    toast.classList.add('show');

    if (toastTimerId !== null) {
      clearTimeout(toastTimerId);
    }
    toastTimerId = setTimeout(function () {
      toast.classList.remove('show');
      toastTimerId = null;
    }, 2600);
  };

  App.openExportDialog = function (targetId) {
    const id = targetId || 'current';
    App.state.exportTarget = id;

    const payload =
      typeof App.buildExportContent === 'function'
        ? App.buildExportContent(id)
        : { ext: 'txt', mime: 'text/plain;charset=utf-8', text: '' };

    const safeExt = payload.ext || 'txt';
    const stamp = id === 'current' ? 'auto-scan' : String(id).replace(/[^a-z0-9_-]/gi, '-');
    lastExport = {
      ext: safeExt,
      mime: payload.mime || 'text/plain;charset=utf-8',
      text: payload.text || '',
      filename: 'autodiag-' + stamp + '.' + safeExt
    };

    const metaEl = document.getElementById('export-meta');
    if (metaEl) {
      const targetLabel = id === 'current' ? 'Auto-Scan protokol' : 'Uložený protokol';
      metaEl.textContent =
        targetLabel + ' · ' + lastExport.filename + ' · ' + (App.state.settings.port || 'COM3');
    }

    const previewEl = document.getElementById('export-preview');
    if (previewEl) {
      previewEl.textContent = lastExport.text;
    }

    openDialog(document.getElementById('export-dialog'));
  };

  App.openClearFaultsDialog = function (scope) {
    const normalizedScope = scope === 'all' ? 'all' : 'module';
    const activeMod = getActiveModuleSafe();
    clearScope = normalizedScope;
    clearTargetModuleId = activeMod.id;

    const entries = [];
    if (normalizedScope === 'all') {
      const installed = getInstalledModulesSafe();
      for (let i = 0; i < installed.length; i += 1) {
        const m = installed[i];
        const mFaults = Array.isArray(m.faults) ? m.faults : [];
        for (let j = 0; j < mFaults.length; j += 1) {
          entries.push({
            prefix: m.id + ' · ' + mFaults[j].code,
            title: mFaults[j].title
          });
        }
      }
    } else {
      const modFaults = Array.isArray(activeMod.faults) ? activeMod.faults : [];
      for (let k = 0; k < modFaults.length; k += 1) {
        entries.push({
          prefix: modFaults[k].code,
          title: modFaults[k].title
        });
      }
    }

    if (entries.length === 0) {
      App.showToast('Paměť závad je už prázdná.');
      return;
    }

    const titleEl = document.getElementById('clear-dialog-title');
    if (titleEl) {
      titleEl.textContent =
        normalizedScope === 'all'
          ? 'Smazat chyby ve všech jednotkách?'
          : 'Vymazat paměť závad (' + activeMod.id + ' · ' + (activeMod.shortName || activeMod.name) + ')?';
    }

    const confirmBtn = document.getElementById('confirm-clear-btn');
    if (confirmBtn) {
      confirmBtn.textContent = normalizedScope === 'all' ? 'Smazat všechny chyby' : 'Vymazat závady';
    }

    const bodyEl = document.getElementById('clear-dialog-body');
    if (bodyEl) {
      const esc = typeof App.escapeHtml === 'function' ? App.escapeHtml : String;
      const itemsHtml = entries
        .map(function (item) {
          return (
            '<div class="mac-row">' +
            '<span class="mono">' +
            esc(item.prefix) +
            '</span>' +
            '<span>' +
            esc(item.title) +
            '</span>' +
            '</div>'
          );
        })
        .join('');

      const noteText =
        normalizedScope === 'all'
          ? 'Ze všech nainstalovaných řídicích jednotek budou vymazány následující závady. Uložené protokoly zůstanou zachovány.'
          : 'Z řídicí jednotky ' +
            activeMod.id +
            ' · ' +
            activeMod.name +
            ' budou odstraněny následující závady. Uložené protokoly zůstanou zachovány.';

      bodyEl.innerHTML =
        '<p class="mac-note">' +
        esc(noteText) +
        '</p>' +
        '<div class="mac-group">' +
        itemsHtml +
        '</div>';
    }

    openDialog(document.getElementById('clear-dialog'));
  };

  App.runAutoScan = async function () {
    if (App.state.autoScanRunning || App.state.isScanning) return;

    App.state.autoScanRunning = true;
    App.state.isScanning = true;
    App.state.autoScanDoneCount = 0;
    App.state.lastScanError = '';

    const toolbar = document.getElementById('toolbar');
    const rescanBtn = document.getElementById('rescan-btn');
    if (toolbar) toolbar.classList.add('scanning');
    if (rescanBtn) {
      rescanBtn.classList.add('is-spinning');
      rescanBtn.disabled = true;
    }

    if (App.state.view === 'prehled') {
      App.renderCurrentView(false);
    }

    try {
      const resp = await App.bridge.runAutoScan(
        App.state.settings.adapter,
        App.state.settings.port
      );
      const scan = (resp && resp.scan) || resp;
      if (scan && scan.vehicle) {
        App.VEHICLE.connected = true;
        App.VEHICLE.name = scan.vehicle.name || 'Připojené vozidlo';
        App.VEHICLE.shortName = scan.vehicle.shortName || '';
        App.VEHICLE.vin = scan.vehicle.vin || '';
        App.VEHICLE.protocol = scan.vehicle.protocol || '';
        App.VEHICLE.voltage = scan.vehicle.voltage || '';
        App.VEHICLE.firmware = scan.vehicle.firmware || '';
      }

      App.state.connected = true;
      App.state.modules = Array.isArray(scan && scan.modules) ? scan.modules : [];
      App.state.lastScanNote = (scan && scan.note) || '';
      App.state.lastScanError = '';

      const mod01 = findModule('01');
      App.state.activeModuleId = mod01 ? mod01.id : (App.state.modules[0] ? App.state.modules[0].id : null);
      App.state.autoScanSelectedId = App.state.activeModuleId;
      App.state.autoScanDoneCount = App.state.modules.length;
      App.state.faults = mod01 && Array.isArray(mod01.faults) ? mod01.faults : [];
      App.state.selectedFaultCode = App.state.faults[0] ? App.state.faults[0].code : null;

      App.state.channels = [];
      App.state.selectedChannelId = null;
      mergeLiveReadings(Array.isArray(scan && scan.channels) ? scan.channels : []);
      App.state.liveRunning = App.state.channels.length > 0;

      if (resp && Array.isArray(resp.historyRecords)) {
        App.state.historyRecords = resp.historyRecords;
        App.state.selectedHistoryId = resp.historyRecords[0] ? resp.historyRecords[0].id : null;
      }

      if (App.state.faults.length > 0 && typeof App.maybeBeep === 'function') {
        App.maybeBeep();
      }

      App.showToast(
        'Auto-Scan dokončen: ' +
          App.state.modules.length +
          ' jednotek · ' +
          faultCountLabel(getTotalFaultsSafe())
      );
    } catch (err) {
      const msg = String((err && err.message) || err || 'Nepodařilo se spojit s vozidlem.');
      App.state.connected = false;
      App.state.lastScanError = msg;
      App.showToast(msg);
    } finally {
      App.state.autoScanRunning = false;
      App.state.isScanning = false;
      if (toolbar) toolbar.classList.remove('scanning');
      if (rescanBtn) {
        rescanBtn.classList.remove('is-spinning');
        rescanBtn.disabled = false;
      }
      App.renderCurrentView(false);
      App.syncLiveTimer();
    }
  };

  App.triggerRescan = App.runAutoScan;

  App.submitQuestion = function (rawText) {
    const q = String(rawText || '').trim();
    if (!q) return false;

    const timeStr = typeof App.nowTimeStr === 'function' ? App.nowTimeStr() : '12:00';
    const reply = typeof App.generateReply === 'function' ? App.generateReply(q) : '';

    let entry;
    if (reply && typeof reply === 'object') {
      entry = Object.assign({ q: q, time: timeStr }, reply);
    } else if (typeof reply === 'string') {
      entry = { q: q, aKey: reply, time: timeStr };
    } else {
      entry = { q: q, aKey: 'fallback', time: timeStr };
    }

    if (!Array.isArray(App.state.qa)) {
      App.state.qa = [];
    }
    App.state.qa.push(entry);

    if (App.state.view !== 'historie') {
      App.switchView('historie');
    } else {
      App.renderCurrentView(false);
    }

    App.showToast('Dotaz přidán do Protokolů');
    return true;
  };

  function wireDialogDismiss(dialog) {
    if (!dialog) return;
    dialog.addEventListener('click', function (ev) {
      if (ev.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        ev.clientX >= rect.left &&
        ev.clientX <= rect.right &&
        ev.clientY >= rect.top &&
        ev.clientY <= rect.bottom;
      if (!inside) {
        closeDialog(dialog.id);
      }
    });
  }

  function copyExportText() {
    if (!lastExport) return;
    const text = lastExport.text;
    const onDone = function () {
      App.showToast('Protokol zkopírován do schránky');
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(onDone, function () {
        fallbackCopy(text, onDone);
      });
    } else {
      fallbackCopy(text, onDone);
    }
  }

  function fallbackCopy(text, onDone) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      onDone();
    } catch (_err) {
      App.showToast('Zkopírování se nezdařilo — použijte Ctrl+C');
    }
    document.body.removeChild(ta);
  }

  function downloadExportFile() {
    if (!lastExport) return;
    if (App.bridge && App.bridge.isTauri && typeof App.bridge.saveProtocolFile === 'function') {
      App.bridge
        .saveProtocolFile(lastExport.filename, lastExport.text)
        .then(function (savedPath) {
          App.showToast(savedPath ? 'Uloženo: ' + savedPath : 'Uloženo: ' + lastExport.filename);
        })
        .catch(function (err) {
          App.showToast(String((err && err.message) || err || 'Uložení souboru se nezdařilo'));
        });
      return;
    }
    const blob = new Blob([lastExport.text], { type: lastExport.mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = lastExport.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 1000);
    App.showToast('Staženo: ' + lastExport.filename);
  }

  function applyConfirmedActionToUiState(res) {
    if (!res || !res.actionType) return;
    const type = res.actionType;
    const modId = res.moduleId || '01';

    if (type === 'clear_all_faults') {
      if (typeof App.clearAllFaults === 'function') App.clearAllFaults();
      App.state.selectedFaultCode = null;
    } else if (type === 'clear_module_faults') {
      if (typeof App.clearModuleFaults === 'function') App.clearModuleFaults(modId);
      if (modId === '01') App.state.selectedFaultCode = null;
    } else if (type === 'reset_service_interval') {
      App.state.sriRemainingKm = App.state.sriPreset === 'longlife' ? 30000 : 15000;
      App.state.sriRemainingDays = App.state.sriPreset === 'longlife' ? 730 : 365;
    } else if (type === 'epb_open') {
      App.state.epbOpen = true;
    } else if (type === 'epb_close') {
      App.state.epbOpen = false;
    }

    App.updateChrome(false);
    App.renderCurrentView(false);
  }

  App.openActionConfirmDialog = function (pendingAction) {
    if (!pendingAction || !pendingAction.approvalId) return;
    App.state.pendingAction = pendingAction;

    const esc = typeof App.escapeHtml === 'function' ? App.escapeHtml : String;
    const titleEl = document.getElementById('action-confirm-title');
    const modEl = document.getElementById('action-confirm-module');
    const bodyEl = document.getElementById('action-confirm-body');
    const ackEl = document.getElementById('action-confirm-ack');
    const approveBtn = document.getElementById('action-confirm-approve');

    if (titleEl) titleEl.textContent = pendingAction.title || 'Potvrdit akci ve vozidle';
    if (modEl) {
      const modLabel =
        pendingAction.moduleId === 'ALL'
          ? 'Všechny nainstalované jednotky'
          : 'Řídicí jednotka ' + (pendingAction.moduleId || '01');
      modEl.textContent = modLabel;
    }

    if (bodyEl) {
      const preList = Array.isArray(pendingAction.preconditions) ? pendingAction.preconditions : [];
      const riskList = Array.isArray(pendingAction.risks) ? pendingAction.risks : [];
      const stepList = Array.isArray(pendingAction.userSteps) ? pendingAction.userSteps : [];
      const srcList = Array.isArray(pendingAction.sources) ? pendingAction.sources : [];

      let html =
        '<p class="action-confirm-summary">' +
        esc(pendingAction.summary || '') +
        '</p>';

      if (preList.length > 0) {
        html +=
          '<div class="action-confirm-box">' +
          '<h3 class="action-confirm-heading">Co udělat před spuštěním (podmínky)</h3>' +
          '<ul class="action-confirm-list">' +
          preList.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
          '</ul>' +
          '</div>';
      }

      if (riskList.length > 0) {
        html +=
          '<div class="action-confirm-box is-risks">' +
          '<h3 class="action-confirm-heading">Možné dopady a rizika (co se může stát)</h3>' +
          '<ul class="action-confirm-list">' +
          riskList.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
          '</ul>' +
          '</div>';
      }

      if (stepList.length > 0) {
        html +=
          '<div class="action-confirm-box">' +
          '<h3 class="action-confirm-heading">Doporučený postup pro uživatele</h3>' +
          '<ol class="action-confirm-list">' +
          stepList.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
          '</ol>' +
          '</div>';
      }

      if (srcList.length > 0) {
        html +=
          '<div class="action-confirm-box">' +
          '<h3 class="action-confirm-heading">Ověřené zdroje</h3>' +
          '<div class="action-confirm-sources">' +
          srcList
            .map(function (s) {
              return (
                '<button type="button" class="action-confirm-source-link" data-url="' +
                esc(s.url) +
                '">' +
                esc(s.title || s.url) +
                '</button>'
              );
            })
            .join('') +
          '</div>' +
          '</div>';
      }

      bodyEl.innerHTML = html;
    }

    if (ackEl) ackEl.checked = false;
    if (approveBtn) approveBtn.disabled = true;

    openDialog(document.getElementById('action-confirm-dialog'));
  };

  function cancelPendingActionDialog(pushNote) {
    const pending = App.state.pendingAction;
    App.state.pendingAction = null;
    closeDialog('action-confirm-dialog');
    if (pending && pending.approvalId && App.bridge && typeof App.bridge.cancelPendingAction === 'function') {
      App.bridge.cancelPendingAction(pending.approvalId).catch(function () {});
    }
    if (pushNote && pending && App.views.chat && typeof App.views.chat.pushSystemNote === 'function') {
      App.views.chat.pushSystemNote('Akce „' + pending.title + '“ byla zrušena. Ve vozidle nebylo nic změněno.');
    }
  }

  async function confirmClearFaults() {
    closeDialog('clear-dialog');
    try {
      const msg = await App.bridge.clearFaultsDirect(
        App.state.settings.adapter,
        App.state.settings.port,
        clearScope === 'all' ? 'ALL' : clearTargetModuleId
      );
      if (clearScope === 'all') {
        if (typeof App.clearAllFaults === 'function') App.clearAllFaults();
      } else {
        if (typeof App.clearModuleFaults === 'function') App.clearModuleFaults(clearTargetModuleId);
      }
      App.state.selectedFaultCode = null;
      App.renderCurrentView(false);
      App.showToast(msg || 'Paměť závad byla vymazána');
    } catch (err) {
      App.showToast(String((err && err.message) || err || 'Mazání závad se nezdařilo'));
    }
  }

  function bindShellEvents() {
    const navEl = document.getElementById('main-nav');
    if (navEl) {
      navEl.addEventListener('click', function (ev) {
        const btn = ev.target.closest('.seg-btn[data-view]');
        if (!btn) return;
        App.switchView(btn.dataset.view);
      });

      if (typeof App.observeGlider === 'function') {
        App.observeGlider(
          navEl,
          function () {
            return navEl.querySelector('.seg-btn[aria-current="page"]');
          },
          'x'
        );
      }
    }

    const brandBtn = document.getElementById('brand-btn');
    if (brandBtn) {
      brandBtn.addEventListener('click', function () {
        App.switchView('prehled');
      });
    }

    const exportBtn = document.getElementById('export-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        App.openExportDialog('current');
      });
    }

    const rescanBtn = document.getElementById('rescan-btn');
    if (rescanBtn) {
      rescanBtn.addEventListener('click', function () {
        App.runAutoScan();
      });
    }

    const closeButtons = document.querySelectorAll('[data-close]');
    for (let i = 0; i < closeButtons.length; i += 1) {
      closeButtons[i].addEventListener('click', function (ev) {
        closeDialog(ev.currentTarget.dataset.close);
      });
    }

    wireDialogDismiss(document.getElementById('export-dialog'));
    wireDialogDismiss(document.getElementById('clear-dialog'));

    const actionDialog = document.getElementById('action-confirm-dialog');
    if (actionDialog) {
      actionDialog.addEventListener('click', function (ev) {
        const srcBtn = ev.target.closest('.action-confirm-source-link[data-url]');
        if (srcBtn && App.bridge && typeof App.bridge.openExternalUrl === 'function') {
          App.bridge.openExternalUrl(srcBtn.dataset.url).catch(function () {});
          return;
        }
        if (ev.target === actionDialog) {
          const rect = actionDialog.getBoundingClientRect();
          const inside =
            ev.clientX >= rect.left &&
            ev.clientX <= rect.right &&
            ev.clientY >= rect.top &&
            ev.clientY <= rect.bottom;
          if (!inside) {
            cancelPendingActionDialog(true);
          }
        }
      });
      actionDialog.addEventListener('cancel', function (ev) {
        ev.preventDefault();
        cancelPendingActionDialog(true);
      });
    }

    const ackInput = document.getElementById('action-confirm-ack');
    const approveBtn = document.getElementById('action-confirm-approve');
    if (ackInput && approveBtn) {
      ackInput.addEventListener('change', function () {
        approveBtn.disabled = !ackInput.checked;
      });
    }

    const cancelActionBtn = document.getElementById('action-confirm-cancel');
    if (cancelActionBtn) {
      cancelActionBtn.addEventListener('click', function () {
        cancelPendingActionDialog(true);
      });
    }

    const closeActionBtn = document.getElementById('action-confirm-close');
    if (closeActionBtn) {
      closeActionBtn.addEventListener('click', function () {
        cancelPendingActionDialog(true);
      });
    }

    if (approveBtn) {
      approveBtn.addEventListener('click', async function () {
        const pending = App.state.pendingAction;
        if (!pending || !pending.approvalId) return;
        if (!ackInput || !ackInput.checked) return;

        approveBtn.disabled = true;
        try {
          const res = await App.bridge.confirmPendingAction(pending.approvalId);
          App.state.pendingAction = null;
          closeDialog('action-confirm-dialog');
          applyConfirmedActionToUiState(res);
          const msg = (res && res.message) || 'Akce byla provedena.';
          if (App.views.chat && typeof App.views.chat.pushSystemNote === 'function') {
            App.views.chat.pushSystemNote(msg);
          }
          App.showToast(msg);
        } catch (err) {
          App.state.pendingAction = null;
          closeDialog('action-confirm-dialog');
          const errMsg = String((err && err.message) || err || 'Akci nebylo možné provést.');
          if (App.views.chat && typeof App.views.chat.pushSystemNote === 'function') {
            App.views.chat.pushSystemNote(errMsg, { blocked: true });
          }
          App.showToast(errMsg);
        }
      });
    }

    const copyBtn = document.getElementById('export-copy-btn');
    if (copyBtn) copyBtn.addEventListener('click', copyExportText);

    const dlBtn = document.getElementById('export-download-btn');
    if (dlBtn) dlBtn.addEventListener('click', downloadExportFile);

    const confirmBtn = document.getElementById('confirm-clear-btn');
    if (confirmBtn) confirmBtn.addEventListener('click', confirmClearFaults);

    document.addEventListener('visibilitychange', function () {
      App.syncLiveTimer();
    });

    window.addEventListener('resize', function () {
      syncNavGlider(true);
    });

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        syncNavGlider(true);
      });
    }
  }

  async function hydrateDesktopState() {
    if (!App.bridge || typeof App.bridge.initDesktop !== 'function') return;
    try {
      const initData = await App.bridge.initDesktop();
      if (!initData) return;
      if (initData.settings) {
        App.state.settings = Object.assign({}, App.state.settings, initData.settings);
      }
      App.state.geminiKeySaved = Boolean(initData.geminiKeySaved);
      App.state.geminiKeyMasked = String(initData.geminiKeyMasked || '');
      App.state.availablePorts = Array.isArray(initData.availablePorts)
        ? initData.availablePorts
        : [];
      App.state.ftdiDriverHint = String(initData.ftdiDriverHint || '');
      if (Array.isArray(initData.historyRecords)) {
        App.state.historyRecords = initData.historyRecords;
        App.state.selectedHistoryId = initData.historyRecords[0] ? initData.historyRecords[0].id : null;
      }
      if (App.state.ftdiDriverHint && App.state.connCheckText === 'Kontrola komunikace zatím neproběhla.') {
        App.state.connCheckText = '';
      }
      App.renderCurrentView(true);
    } catch (_err) {
      // Keep graceful defaults if desktop init fails
    }
  }

  function init() {
    bindShellEvents();
    App.renderCurrentView(true);
    App.syncLiveTimer();
    requestAnimationFrame(function () {
      syncNavGlider(true);
    });
    hydrateDesktopState();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

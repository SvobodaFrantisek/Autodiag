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

  const VEHICLE_VIN = 'TMBJJ7NE4H0148293';

  function cloneFaults() {
    if (typeof App.cloneInitialFaults === 'function') {
      return App.cloneInitialFaults();
    }
    return JSON.parse(JSON.stringify(App.INITIAL_FAULTS || []));
  }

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
      const m = App.getActiveModule();
      if (m) return m;
    }
    return (
      findModule(App.state && App.state.activeModuleId) ||
      findModule('01') || {
        id: '01',
        name: 'Motor',
        shortName: 'Motor',
        installed: true,
        faults: (App.state && App.state.faults) || []
      }
    );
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

  function sampleChannels() {
    const list = App.state && App.state.channels;
    if (!Array.isArray(list)) return;

    const specs = {
      rpm: { center: 820, step: 14, lo: 786, hi: 854, dec: 0 },
      water: { center: 90, step: 0.6, lo: 88, hi: 92, dec: 0 },
      oil: { center: 94, step: 0.7, lo: 92, hi: 96, dec: 0 },
      boost: { center: 1.05, step: 0.035, lo: 0.96, hi: 1.15, dec: 2 },
      volt: { center: 13.8, step: 0.1, lo: 13.6, hi: 14.0, dec: 1 },
      dpf: { center: 64, step: 0.5, lo: 63, hi: 65, dec: 0 }
    };

    for (let i = 0; i < list.length; i += 1) {
      const ch = list[i];
      const sp = specs[ch.id];
      if (!sp) continue;

      const current = typeof ch.value === 'number' ? ch.value : sp.center;
      const pull = (sp.center - current) * 0.22;
      const jitter = (Math.random() * 2 - 1) * sp.step;
      const next = roundTo(clamp(current + pull + jitter, sp.lo, sp.hi), sp.dec);

      ch.value = next;
      if (Array.isArray(ch.history)) {
        ch.history.push(next);
        if (ch.history.length > 24) {
          ch.history.shift();
        }
      } else {
        ch.history = [next];
      }

      if (typeof ch.min !== 'number' || next < ch.min) ch.min = next;
      if (typeof ch.max !== 'number' || next > ch.max) ch.max = next;
    }
  }

  function syncLatestHistoryRecord() {
    if (!App.state || !App.state.settings || !App.state.settings.autoSave) return;
    const records = App.state.historyRecords;
    if (!Array.isArray(records) || records.length === 0) return;

    const latest = records[0];
    const timeStr = typeof App.nowTimeStr === 'function' ? App.nowTimeStr() : '';
    if (timeStr && typeof latest.date === 'string' && latest.date.indexOf('Dnes') === 0) {
      latest.date = 'Dnes ' + timeStr;
    }

    const boostVal = getChannelValueById('boost');
    const dpfVal = getChannelValueById('dpf');
    const voltVal = getChannelValueById('volt');
    const waterVal = getChannelValueById('water');

    if (boostVal !== null) {
      if ('boostBar' in latest) latest.boostBar = boostVal;
      else if ('boost' in latest) latest.boost = boostVal;
    }
    if (dpfVal !== null) {
      if ('dpfPct' in latest) latest.dpfPct = dpfVal;
      else if ('dpf' in latest) latest.dpf = dpfVal;
    }
    if (voltVal !== null) {
      latest.volt = voltVal;
    }
    if (waterVal !== null) {
      latest.waterC = waterVal;
    }

    latest.adapter = App.state.settings.adapter;
    latest.port = App.state.settings.port;
    const mod01 = findModule('01');
    const sourceFaults =
      mod01 && Array.isArray(mod01.faults) ? mod01.faults : App.state.faults || [];
    latest.faults = sourceFaults.map(function (f) {
      return f.code;
    });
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

    const metaEl = document.getElementById('vehicle-meta');
    if (metaEl) {
      const port = settings.port || 'COM3';
      const adapterShort = adapterDisplayShort(settings.adapter);
      const nextMeta = '2017 · VIN ' + VEHICLE_VIN + ' · ' + port + ' · ' + adapterShort;
      if (metaEl.textContent !== nextMeta) {
        metaEl.textContent = nextMeta;
      }
    }

    const navUnitBtn = document.getElementById('nav-unit');
    if (navUnitBtn) {
      const mod = getActiveModuleSafe();
      const faultCount = Array.isArray(mod.faults) ? mod.faults.length : 0;
      const suffix = faultCount > 0 ? ' (' + faultCount + ')' : '';
      const nextLabel = mod.id + ' · ' + (mod.shortName || mod.name) + suffix;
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
      state.view === 'ziva' &&
      state.activeModuleId === '01' &&
      state.controllerTab === '08' &&
      state.liveRunning &&
      !document.hidden;

    if (!canTick) return;

    const intervalMs = Math.max(200, Number((state.settings && state.settings.interval) || 500));
    liveTimerId = setInterval(function () {
      const s = App.state;
      if (
        !s ||
        s.view !== 'ziva' ||
        s.activeModuleId !== '01' ||
        s.controllerTab !== '08' ||
        !s.liveRunning ||
        document.hidden
      ) {
        App.syncLiveTimer();
        return;
      }
      sampleChannels();
      if (App.views.ziva && typeof App.views.ziva.updateLive === 'function') {
        App.views.ziva.updateLive();
      } else {
        App.renderCurrentView(false);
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

  App.runAutoScan = function () {
    if (App.state.autoScanRunning || App.state.isScanning) return;

    const installed = getInstalledModulesSafe();
    const total = installed.length || 9;

    App.state.autoScanRunning = true;
    App.state.isScanning = true;
    App.state.autoScanDoneCount = 0;

    const toolbar = document.getElementById('toolbar');
    const rescanBtn = document.getElementById('rescan-btn');
    if (toolbar) toolbar.classList.add('scanning');
    if (rescanBtn) {
      rescanBtn.classList.add('is-spinning');
      rescanBtn.disabled = true;
    }

    if (scanIntervalId !== null) {
      clearInterval(scanIntervalId);
      scanIntervalId = null;
    }

    if (App.state.view === 'prehled') {
      App.renderCurrentView(false);
    }

    scanIntervalId = setInterval(function () {
      const nextDone = Math.min(total, (App.state.autoScanDoneCount || 0) + 1);
      App.state.autoScanDoneCount = nextDone;

      if (App.state.view === 'prehled' && nextDone < total) {
        const prehledEl = document.getElementById('view-prehled');
        if (prehledEl && App.views.prehled && typeof App.views.prehled.render === 'function') {
          App.views.prehled.render(prehledEl);
        }
      }

      if (nextDone >= total) {
        clearInterval(scanIntervalId);
        scanIntervalId = null;

        App.state.autoScanRunning = false;
        App.state.isScanning = false;

        if (toolbar) toolbar.classList.remove('scanning');
        if (rescanBtn) {
          rescanBtn.classList.remove('is-spinning');
          rescanBtn.disabled = false;
        }

        sampleChannels();

        const mod01 = findModule('01');
        const wasCleared = !mod01 || !Array.isArray(mod01.faults) || mod01.faults.length === 0;
        if (wasCleared) {
          if (typeof App.restoreInitialFaults === 'function') {
            App.restoreInitialFaults();
          } else {
            const restored = cloneFaults();
            if (mod01) mod01.faults = restored;
            App.state.faults = mod01 ? mod01.faults : restored;
          }
          const refreshed01 = findModule('01');
          const firstFault =
            refreshed01 && Array.isArray(refreshed01.faults) && refreshed01.faults[0];
          App.state.selectedFaultCode = firstFault ? firstFault.code : null;
          if (typeof App.maybeBeep === 'function') {
            App.maybeBeep();
          }
        }

        syncLatestHistoryRecord();
        App.renderCurrentView(false);

        const totalFaults = getTotalFaultsSafe();
        App.showToast(
          'Auto-Scan dokončen: ' + total + ' jednotek · ' + faultCountLabel(totalFaults)
        );
      }
    }, 90);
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

  function confirmClearFaults() {
    if (clearScope === 'all') {
      if (typeof App.clearAllFaults === 'function') {
        App.clearAllFaults();
      } else {
        const installed = getInstalledModulesSafe();
        for (let i = 0; i < installed.length; i += 1) {
          installed[i].faults = [];
        }
        App.state.faults = [];
      }
      App.state.selectedFaultCode = null;
      closeDialog('clear-dialog');
      App.renderCurrentView(false);
      App.showToast('Chyby ve všech jednotkách byly vymazány');
      return;
    }

    if (typeof App.clearModuleFaults === 'function') {
      App.clearModuleFaults(clearTargetModuleId);
    } else {
      const target = findModule(clearTargetModuleId);
      if (target) target.faults = [];
      if (clearTargetModuleId === '01') {
        App.state.faults = target ? target.faults : [];
      }
    }
    App.state.selectedFaultCode = null;
    closeDialog('clear-dialog');
    App.renderCurrentView(false);
    App.showToast('Paměť závad jednotky ' + clearTargetModuleId + ' byla vymazána');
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

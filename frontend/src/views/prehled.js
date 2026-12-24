(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  const ChevronSvg =
    '<svg class="as-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">' +
    '<path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  const EmptyCheckSvg =
    '<svg class="as-ok-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" stroke-width="1.7"/>' +
    '<path d="M8 12.5L10.8 15.3L16.2 9.4" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>' +
    '</svg>';

  const stateCache = new WeakMap();

  function esc(val) {
    return typeof App.escapeHtml === 'function' ? App.escapeHtml(val) : String(val == null ? '' : val);
  }

  function getInstalledModules() {
    if (typeof App.getInstalledModules === 'function') {
      const list = App.getInstalledModules();
      if (Array.isArray(list)) return list;
    }
    const mods = (App.state && Array.isArray(App.state.modules) && App.state.modules) || [];
    return mods.filter(function (m) {
      return Boolean(m && m.installed);
    });
  }

  function getTotalFaultCount(installed) {
    if (typeof App.getTotalFaultCount === 'function') {
      return Number(App.getTotalFaultCount()) || 0;
    }
    let total = 0;
    for (let i = 0; i < installed.length; i += 1) {
      if (Array.isArray(installed[i].faults)) {
        total += installed[i].faults.length;
      }
    }
    return total;
  }

  function formatFaultBadge(count) {
    if (count === 1) return '1 chyba';
    if (count >= 2 && count <= 4) return count + ' chyby';
    return count + ' chyb';
  }

  function formatFaultHeading(count) {
    if (count === 1) return 'Uložená závada (1)';
    return 'Uložené závady (' + count + ')';
  }

  function formatScanStatus(running, doneCount, totalCount, totalFaults) {
    if (running) {
      return 'Probíhá čtení jednotek (' + doneCount + ' z ' + totalCount + ')';
    }
    if (totalFaults === 0) {
      return 'Všechny jednotky bez závad';
    }
    return 'Nalezeno: ' + formatFaultBadge(totalFaults);
  }

  function severityBadgeClass(sev) {
    if (sev === 'high') return 'mac-badge mac-badge-high';
    if (sev === 'med') return 'mac-badge mac-badge-med';
    return 'mac-badge mac-badge-ok';
  }

  function buildModuleRowInnerHtml(mod) {
    return (
      '<span class="as-mod-left">' +
      '<span class="as-mod-addr mono">' +
      esc(mod.id) +
      '</span>' +
      '<span class="as-mod-text">' +
      '<span class="as-mod-name">' +
      esc(mod.name || mod.shortName || '') +
      '</span>' +
      '<span class="as-mod-sw mono">' +
      esc(mod.sw || '—') +
      '</span>' +
      '</span>' +
      '</span>' +
      '<span class="as-mod-status" data-role="mod-status"></span>'
    );
  }

  function buildDtcRowsHtml(faults) {
    return faults
      .map(function (fault) {
        const sev = fault.sev === 'high' ? 'high' : fault.sev === 'med' ? 'med' : 'ok';
        const metaParts = [];
        if (fault.occurrences) metaParts.push('Výskyt ' + fault.occurrences);
        if (fault.mileage) metaParts.push(fault.mileage);
        const metaLine = metaParts.join(' · ');

        return (
          '<button type="button" class="as-dtc-row" data-code="' +
          esc(fault.code || '') +
          '" data-sev="' +
          sev +
          '">' +
          '<span class="as-dtc-main">' +
          '<span class="as-dtc-head">' +
          '<span class="as-dtc-code mono">' +
          esc(fault.code || '') +
          '</span>' +
          '<span class="as-dtc-title">' +
          esc(fault.title || '') +
          '</span>' +
          '</span>' +
          (metaLine ? '<span class="as-dtc-meta mono">' + esc(metaLine) + '</span>' : '') +
          '</span>' +
          '<span class="as-dtc-right">' +
          '<span class="' +
          severityBadgeClass(sev) +
          '">' +
          esc(fault.sevLabel || '') +
          '</span>' +
          ChevronSvg +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function buildStepsHtml(steps, checkedMap) {
    const checkSvg = typeof App.renderCheckSvg === 'function' ? App.renderCheckSvg() : '';
    return steps
      .map(function (step, index) {
        const idStr = String(step.id);
        const isChecked = Boolean(checkedMap[step.id]);
        return (
          '<button type="button" class="as-step" data-step-id="' +
          esc(idStr) +
          '" aria-pressed="' +
          (isChecked ? 'true' : 'false') +
          '">' +
          '<span class="as-check-box" aria-hidden="true">' +
          checkSvg +
          '</span>' +
          '<span class="as-step-text">' +
          '<span class="as-step-num mono">' +
          esc(String(index + 1)) +
          '.</span>' +
          '<span class="as-step-title">' +
          esc(step.title || '') +
          '</span>' +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function buildDetailShellHtml(mod, faults) {
    const faultCount = faults.length;
    const badgeHtml =
      faultCount > 0
        ? '<span class="mac-badge mac-badge-high">' + esc(formatFaultBadge(faultCount)) + '</span>'
        : '<span class="mac-badge mac-badge-ok">OK 0000</span>';

    const openLabel = 'Otevřít jednotku ' + (mod.id || '') + ' · ' + (mod.shortName || mod.name || '');

    const metaHtml =
      '<div class="as-meta-grid">' +
      '<div class="as-meta-tile">' +
      '<span class="as-meta-label">Číslo dílu (SW)</span>' +
      '<span class="as-meta-val mono">' +
      esc(mod.sw || '—') +
      '</span>' +
      '</div>' +
      '<div class="as-meta-tile">' +
      '<span class="as-meta-label">Hardware (HW)</span>' +
      '<span class="as-meta-val mono">' +
      esc(mod.hw || '—') +
      '</span>' +
      '</div>' +
      '<div class="as-meta-tile">' +
      '<span class="as-meta-label">Komponenta</span>' +
      '<span class="as-meta-val mono">' +
      esc(mod.component || '—') +
      '</span>' +
      '</div>' +
      '<div class="as-meta-tile">' +
      '<span class="as-meta-label">Kódování</span>' +
      '<span class="as-meta-val mono">' +
      esc(mod.coding || '—') +
      '</span>' +
      '</div>' +
      '<div class="as-meta-tile as-meta-span-2">' +
      '<span class="as-meta-label">Protokol</span>' +
      '<span class="as-meta-val mono">' +
      esc(mod.protocol || '—') +
      '</span>' +
      '</div>' +
      '</div>';

    let bodyHtml = '';
    if (faultCount > 0) {
      bodyHtml =
        '<div class="as-section">' +
        '<div class="as-sub-head">' +
        '<h3 class="as-sub-title">' +
        esc(formatFaultHeading(faultCount)) +
        '</h3>' +
        '<span class="mac-note">Kliknutím otevřete detail závady</span>' +
        '</div>' +
        '<div class="mac-group as-dtc-list">' +
        buildDtcRowsHtml(faults) +
        '</div>' +
        '</div>' +
        '<div class="as-section">' +
        '<div class="as-sub-head">' +
        '<h3 class="as-sub-title">Doporučený postup</h3>' +
        '<span class="mac-note as-guide-count" data-role="guide-count">0 z 3 hotovo</span>' +
        '</div>' +
        '<div class="as-progress-track as-guide-track" role="progressbar" aria-label="Průběh kontroly" aria-valuemin="0" aria-valuemax="3" aria-valuenow="0" data-role="guide-bar">' +
        '<div class="as-progress-fill as-guide-fill" data-role="guide-fill"></div>' +
        '</div>' +
        '<p class="as-summary" data-role="summary"></p>' +
        '<div class="mac-group as-steps" data-role="steps"></div>' +
        '</div>';
    } else {
      bodyHtml =
        '<div class="as-ok-box">' +
        EmptyCheckSvg +
        '<p class="as-ok-title">V jednotce nejsou uloženy žádné závady</p>' +
        '<p class="as-ok-desc">Paměť závad modulu ' +
        esc(mod.id) +
        ' · ' +
        esc(mod.name || mod.shortName || '') +
        ' je čistá (OK 0000).</p>' +
        '<div class="as-ok-actions">' +
        '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="open-values">08 · Měřené hodnoty</button>' +
        '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="open-tests">03 · Akční členy</button>' +
        '</div>' +
        '</div>';
    }

    return (
      '<div class="as-detail-head">' +
      '<div class="as-detail-title-wrap">' +
      '<h2 class="as-detail-title" id="as-detail-heading"><span class="mono">' +
      esc(mod.id) +
      '</span> · ' +
      esc(mod.name || mod.shortName || '') +
      '</h2>' +
      '</div>' +
      badgeHtml +
      '</div>' +
      '<div class="as-detail-actions">' +
      '<button type="button" class="mac-btn mac-btn-primary" data-action="open-module">' +
      esc(openLabel) +
      '</button>' +
      '<button type="button" class="mac-btn mac-btn-secondary" data-action="open-values">08 · Měřené hodnoty</button>' +
      '</div>' +
      metaHtml +
      bodyHtml
    );
  }

  function triggerDetailSwap(el) {
    if (!el) return;
    el.classList.remove('detail-swap');
    void el.offsetWidth;
    el.classList.add('detail-swap');
  }

  function updateGuideInDetail(refs) {
    const stepsEl = refs.detailEl.querySelector('[data-role="steps"]');
    if (!stepsEl) return;

    const steps = Array.isArray(App.GUIDE_STEPS) ? App.GUIDE_STEPS : [];
    const checkedMap = (App.state && App.state.checkedSteps) || {};

    const summaryEl = refs.detailEl.querySelector('[data-role="summary"]');
    if (summaryEl) {
      const summaryText = typeof App.getSummaryText === 'function' ? App.getSummaryText() : '';
      if (summaryEl.textContent !== summaryText) {
        summaryEl.textContent = summaryText;
      }
    }

    const stepsSig = steps
      .map(function (s) {
        return String(s.id) + ':' + (s.title || '');
      })
      .join('|');
    if (stepsEl.dataset.stepsSig !== stepsSig) {
      stepsEl.innerHTML = buildStepsHtml(steps, checkedMap);
      stepsEl.dataset.stepsSig = stepsSig;
    } else {
      const stepBtns = stepsEl.querySelectorAll('.as-step');
      for (let i = 0; i < stepBtns.length; i += 1) {
        const btn = stepBtns[i];
        const nextVal = checkedMap[btn.dataset.stepId] ? 'true' : 'false';
        if (btn.getAttribute('aria-pressed') !== nextVal) {
          btn.setAttribute('aria-pressed', nextVal);
        }
      }
    }

    const total = steps.length;
    let done = 0;
    for (let i = 0; i < total; i += 1) {
      if (checkedMap[steps[i].id]) done += 1;
    }
    const ratio = total > 0 ? done / total : 0;
    const countEl = refs.detailEl.querySelector('[data-role="guide-count"]');
    const barEl = refs.detailEl.querySelector('[data-role="guide-bar"]');
    const fillEl = refs.detailEl.querySelector('[data-role="guide-fill"]');
    if (countEl) countEl.textContent = done + ' z ' + total + ' hotovo';
    if (barEl) {
      barEl.setAttribute('aria-valuemax', String(total));
      barEl.setAttribute('aria-valuenow', String(done));
    }
    if (fillEl) {
      fillEl.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }
  }

  function updateDetailPanel(refs, mod, shouldSwap) {
    if (!mod) {
      const scanErr = App.state && App.state.lastScanError;
      const ftdiHint = App.state && App.state.ftdiDriverHint;
      const extraMsg = scanErr || ftdiHint || '';
      refs.detailEl.innerHTML =
        '<div class="as-ok-box">' +
        '<p class="as-ok-title">Žádné připojené vozidlo</p>' +
        '<p class="as-ok-desc">Připojte diagnostický kabel k vozidlu, zapněte zapalování a spusťte Auto-Scan.</p>' +
        (extraMsg
          ? '<p class="as-ok-desc" style="color:var(--orange-text);max-inline-size:52ch;">' + esc(extraMsg) + '</p>'
          : '') +
        '<div class="as-ok-actions">' +
        '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-action="empty-scan">Spustit Auto-Scan</button>' +
        '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="open-settings">Otevřít Nastavení</button>' +
        '</div>' +
        '</div>';
      refs.lastDetailModId = null;
      refs.lastDetailFaultSig = null;
      return;
    }

    const faults = Array.isArray(mod.faults) ? mod.faults : [];
    const faultSig = faults
      .map(function (f) {
        return (f.code || '') + ':' + (f.sev || '') + ':' + (f.occurrences || '');
      })
      .join('|');
    const modChanged = refs.lastDetailModId !== mod.id;
    const contentChanged =
      modChanged || refs.lastDetailFaultSig !== faultSig || !refs.detailEl.firstChild;

    if (contentChanged) {
      const activeEl = document.activeElement;
      const focusedStep =
        activeEl && refs.detailEl.contains(activeEl) ? activeEl.closest('.as-step') : null;
      const focusedStepId = focusedStep ? focusedStep.dataset.stepId : null;

      refs.detailEl.innerHTML = buildDetailShellHtml(mod, faults);
      refs.lastDetailModId = mod.id;
      refs.lastDetailFaultSig = faultSig;

      if (shouldSwap && modChanged) {
        triggerDetailSwap(refs.detailEl);
      }

      updateGuideInDetail(refs);

      if (focusedStepId) {
        const btns = refs.detailEl.querySelectorAll('.as-step');
        for (let i = 0; i < btns.length; i += 1) {
          if (btns[i].dataset.stepId === focusedStepId) {
            btns[i].focus();
            break;
          }
        }
      }
    } else {
      updateGuideInDetail(refs);
    }
  }

  function syncListGlider(refs, immediate) {
    if (typeof App.syncVerticalGlider !== 'function') return;
    const activeBtn = refs.listEl.querySelector('.as-mod-row.is-selected');
    App.syncVerticalGlider(refs.listEl, activeBtn, Boolean(immediate));
  }

  function syncModuleList(refs, installed, selectedId, isRunning, doneCount) {
    const idSig = installed
      .map(function (m) {
        return m.id;
      })
      .join(',');

    // Preserve .list-glider and row buttons whenever module roster is unchanged
    if (refs.listIdSig !== idSig) {
      const existing = refs.listEl.querySelectorAll('.as-mod-row');
      for (let i = 0; i < existing.length; i += 1) {
        existing[i].remove();
      }
      if (!refs.listEl.querySelector(':scope > .list-glider')) {
        const glider = document.createElement('span');
        glider.className = 'list-glider';
        glider.setAttribute('aria-hidden', 'true');
        refs.listEl.insertBefore(glider, refs.listEl.firstChild);
      }
      for (let j = 0; j < installed.length; j += 1) {
        const mod = installed[j];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'as-mod-row';
        btn.dataset.modId = mod.id;
        btn.innerHTML = buildModuleRowInnerHtml(mod);
        refs.listEl.appendChild(btn);
      }
      refs.listIdSig = idSig;
    }

    const rows = refs.listEl.querySelectorAll('.as-mod-row');
    for (let k = 0; k < installed.length && k < rows.length; k += 1) {
      const mod = installed[k];
      const row = rows[k];
      const isSelected = mod.id === selectedId;
      const isPending = isRunning && k >= doneCount;
      const faultCount = Array.isArray(mod.faults) ? mod.faults.length : 0;
      const hasFaults = !isPending && faultCount > 0;

      row.classList.toggle('is-selected', isSelected);
      row.classList.toggle('has-fault', hasFaults);
      row.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const statusEl = row.querySelector('[data-role="mod-status"]');
      if (statusEl) {
        let nextHtml;
        if (isPending) {
          nextHtml = '<span class="as-pending-text">Čtu…</span>';
        } else if (faultCount > 0) {
          nextHtml =
            '<span class="mac-badge mac-badge-high">' +
            esc(formatFaultBadge(faultCount)) +
            '</span>';
        } else {
          nextHtml = '<span class="mac-badge mac-badge-ok">OK 0000</span>';
        }
        if (statusEl.dataset.sig !== nextHtml) {
          statusEl.innerHTML = nextHtml;
          statusEl.dataset.sig = nextHtml;
        }
      }
    }

    const isVisible = refs.listEl.offsetHeight > 0;
    const snapImmediate = !refs.hasShownGlider || !isVisible;
    syncListGlider(refs, snapImmediate);
    if (isVisible) {
      refs.hasShownGlider = true;
    } else {
      refs.hasShownGlider = false;
    }
  }

  function resolveSelectedModule(installed) {
    if (!installed.length) return null;
    const wantedId = App.state && App.state.autoScanSelectedId;
    for (let i = 0; i < installed.length; i += 1) {
      if (installed[i].id === wantedId) return installed[i];
    }
    if (App.state) {
      App.state.autoScanSelectedId = installed[0].id;
    }
    return installed[0];
  }

  function mountShell(rootEl) {
    rootEl.innerHTML =
      '<div class="as-grid">' +
      '<section class="mac-card stagger-1 as-left-card" aria-labelledby="as-heading">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title" id="as-heading">Auto-Scan řídicích jednotek</h2>' +
      '<span class="mac-note" data-role="chassis-note">Nepřipojeno</span>' +
      '</div>' +
      '<div class="as-actions">' +
      '<button type="button" class="mac-btn mac-btn-primary" data-action="run-scan">Spustit Auto-Scan</button>' +
      '<button type="button" class="mac-btn mac-btn-danger mac-btn-sm" data-action="clear-all">Smazat všechny chyby</button>' +
      '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm" data-action="export">Uložit protokol</button>' +
      '</div>' +
      '<div class="as-progress">' +
      '<div class="as-progress-head">' +
      '<span class="as-progress-label" data-role="scan-status">Připraveno</span>' +
      '<span class="mac-note mono" data-role="scan-count">0 z 0 jednotek</span>' +
      '</div>' +
      '<div class="as-progress-track" role="progressbar" aria-label="Průběh Auto-Scan" aria-valuemin="0" aria-valuemax="1" aria-valuenow="0" data-role="scan-bar">' +
      '<div class="as-progress-fill" data-role="scan-fill"></div>' +
      '</div>' +
      '</div>' +
      '<div class="glider-list as-module-list" id="as-module-list" role="group" aria-label="Nainstalované řídicí jednotky">' +
      '<span class="list-glider" aria-hidden="true"></span>' +
      '</div>' +
      '</section>' +
      '<section class="mac-card stagger-2 as-right-card" aria-labelledby="as-detail-heading">' +
      '<div class="as-detail" data-role="detail"></div>' +
      '</section>' +
      '</div>';

    const refs = {
      runScanBtn: rootEl.querySelector('[data-action="run-scan"]'),
      clearAllBtn: rootEl.querySelector('[data-action="clear-all"]'),
      exportBtn: rootEl.querySelector('[data-action="export"]'),
      chassisNoteEl: rootEl.querySelector('[data-role="chassis-note"]'),
      scanStatusEl: rootEl.querySelector('[data-role="scan-status"]'),
      scanCountEl: rootEl.querySelector('[data-role="scan-count"]'),
      scanBarEl: rootEl.querySelector('[data-role="scan-bar"]'),
      scanFillEl: rootEl.querySelector('[data-role="scan-fill"]'),
      listEl: rootEl.querySelector('#as-module-list'),
      detailEl: rootEl.querySelector('[data-role="detail"]'),
      listIdSig: null,
      lastDetailModId: null,
      lastDetailFaultSig: null,
      hasShownGlider: false
    };

    refs.runScanBtn.addEventListener('click', function () {
      if (typeof App.runAutoScan === 'function') {
        App.runAutoScan();
      } else if (typeof App.triggerRescan === 'function') {
        App.triggerRescan();
      }
    });

    refs.clearAllBtn.addEventListener('click', function () {
      if (typeof App.openClearFaultsDialog === 'function') {
        App.openClearFaultsDialog('all');
      }
    });

    refs.exportBtn.addEventListener('click', function () {
      if (typeof App.openExportDialog === 'function') {
        App.openExportDialog('current');
      }
    });

    refs.listEl.addEventListener('click', function (evt) {
      const btn = evt.target.closest('.as-mod-row');
      if (!btn || !refs.listEl.contains(btn)) return;
      const modId = btn.dataset.modId;
      if (!modId) return;

      const prevId = App.state.autoScanSelectedId;
      App.state.autoScanSelectedId = modId;

      const rows = refs.listEl.querySelectorAll('.as-mod-row');
      for (let i = 0; i < rows.length; i += 1) {
        const isSelected = rows[i].dataset.modId === modId;
        rows[i].classList.toggle('is-selected', isSelected);
        rows[i].setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      }

      syncListGlider(refs, false);
      refs.hasShownGlider = refs.listEl.offsetHeight > 0;

      if (prevId !== modId) {
        const installed = getInstalledModules();
        const mod = resolveSelectedModule(installed);
        updateDetailPanel(refs, mod, true);
      }
    });

    refs.listEl.addEventListener('dblclick', function (evt) {
      const btn = evt.target.closest('.as-mod-row');
      if (!btn || !refs.listEl.contains(btn)) return;
      const modId = btn.dataset.modId;
      if (modId && typeof App.openModule === 'function') {
        App.openModule(modId, '02');
      }
    });

    refs.detailEl.addEventListener('click', function (evt) {
      const actionBtn = evt.target.closest('[data-action]');
      if (actionBtn && refs.detailEl.contains(actionBtn)) {
        const action = actionBtn.dataset.action;
        if (action === 'empty-scan' && typeof App.runAutoScan === 'function') {
          App.runAutoScan();
          return;
        }
        if (action === 'open-settings' && typeof App.switchView === 'function') {
          App.switchView('nastaveni');
          return;
        }
        const mod = resolveSelectedModule(getInstalledModules());
        if (!mod || typeof App.openModule !== 'function') return;
        if (action === 'open-module') App.openModule(mod.id, '02');
        else if (action === 'open-values') App.openModule(mod.id, '08');
        else if (action === 'open-tests') App.openModule(mod.id, '03');
        return;
      }

      const dtcBtn = evt.target.closest('.as-dtc-row');
      if (dtcBtn && refs.detailEl.contains(dtcBtn)) {
        const mod = resolveSelectedModule(getInstalledModules());
        const code = dtcBtn.dataset.code;
        if (!mod || !code) return;
        App.state.selectedFaultCode = code;
        if (
          App.state.faultFilter &&
          App.state.faultFilter !== 'all' &&
          App.state.faultFilter !== dtcBtn.dataset.sev
        ) {
          App.state.faultFilter = 'all';
        }
        if (typeof App.openModule === 'function') {
          App.openModule(mod.id, '02');
        }
        return;
      }

      const stepBtn = evt.target.closest('.as-step');
      if (stepBtn && refs.detailEl.contains(stepBtn)) {
        const stepId = stepBtn.dataset.stepId;
        if (!stepId) return;
        if (!App.state.checkedSteps) App.state.checkedSteps = {};
        App.state.checkedSteps[stepId] = !App.state.checkedSteps[stepId];
        updateGuideInDetail(refs);
      }
    });

    if (typeof App.observeGlider === 'function') {
      App.observeGlider(
        refs.listEl,
        function () {
          return refs.listEl.querySelector('.as-mod-row.is-selected');
        },
        'y'
      );
    }

    stateCache.set(rootEl, refs);
    return refs;
  }

  function render(rootEl) {
    if (!rootEl) return;
    let refs = stateCache.get(rootEl);
    if (!refs || !rootEl.contains(refs.listEl)) {
      refs = mountShell(rootEl);
    }

    const installed = getInstalledModules();
    const totalMods = installed.length;
    const isRunning = Boolean(App.state && App.state.autoScanRunning);
    const rawDone = App.state && typeof App.state.autoScanDoneCount === 'number'
      ? App.state.autoScanDoneCount
      : totalMods;
    const doneCount = Math.max(0, Math.min(totalMods, rawDone));
    const ratio = totalMods > 0 ? doneCount / totalMods : 0;
    const totalFaults = getTotalFaultCount(installed);

    refs.runScanBtn.disabled = isRunning;
    refs.clearAllBtn.disabled = isRunning || totalFaults === 0;
    refs.exportBtn.disabled = isRunning || totalMods === 0;

    if (refs.chassisNoteEl) {
      refs.chassisNoteEl.textContent = App.state.connected
        ? (App.VEHICLE.vin || App.VEHICLE.protocol || 'Připojeno')
        : 'Nepřipojeno';
    }

    refs.scanStatusEl.textContent = totalMods === 0 && !isRunning
      ? 'Čeká na připojení vozidla'
      : formatScanStatus(isRunning, doneCount, totalMods, totalFaults);
    refs.scanCountEl.textContent = doneCount + ' z ' + totalMods + ' jednotek';
    refs.scanBarEl.setAttribute('aria-valuemax', String(Math.max(1, totalMods)));
    refs.scanBarEl.setAttribute('aria-valuenow', String(doneCount));
    refs.scanFillEl.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';

    const selectedMod = resolveSelectedModule(installed);
    const selectedId = selectedMod ? selectedMod.id : null;

    syncModuleList(refs, installed, selectedId, isRunning, doneCount);
    updateDetailPanel(refs, selectedMod, false);
  }

  App.views.prehled = { render: render };
})();

(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  let lastDetailKey = null;
  let lastListSignature = null;
  let lastQaSignature = null;
  let gliderWasVisible = false;

  function esc(val) {
    return typeof App.escapeHtml === 'function' ? App.escapeHtml(val) : String(val == null ? '' : val);
  }

  function normalizeText(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function recordCountLabel(count) {
    if (count === 1) return '1 protokol';
    if (count >= 2 && count <= 4) return count + ' protokoly';
    return count + ' protokolů';
  }

  function qaCountLabel(count) {
    if (count === 1) return '1 záznam';
    if (count >= 2 && count <= 4) return count + ' záznamy';
    return count + ' záznamů';
  }

  function getQaSignature(qa) {
    if (!qa.length) return '0';
    const last = qa[qa.length - 1];
    const channels = Array.isArray(App.state && App.state.channels) ? App.state.channels : [];
    const boost = channels.find(function (c) { return c.id === 'boost'; });
    const dpf = channels.find(function (c) { return c.id === 'dpf'; });
    const volt = channels.find(function (c) { return c.id === 'volt'; });
    const faults = Array.isArray(App.state && App.state.faults)
      ? App.state.faults.map(function (f) { return f.code; }).join(',')
      : '';
    const settings = (App.state && App.state.settings) || {};
    return [
      qa.length,
      last && last.time ? last.time : '',
      last && last.q ? last.q : '',
      last && last.aKey ? last.aKey : '',
      last && last.answer ? last.answer : '',
      (settings.pressureUnit || '') + ':' + (settings.tempUnit || ''),
      boost ? boost.value : '',
      dpf ? dpf.value : '',
      volt ? volt.value : '',
      faults
    ].join('|');
  }

  function resolveAnswer(entry) {
    if (typeof App.buildQaAnswer !== 'function') return '';
    if (entry && !entry.aKey && !entry.a && typeof entry.answer === 'string' && entry.answer) {
      return App.buildQaAnswer({
        q: entry.q,
        aKey: entry.answer,
        a: entry.answer,
        text: entry.text,
        time: entry.time
      });
    }
    return App.buildQaAnswer(entry);
  }

  function getBadgeInfo(faults) {
    if (!faults || faults.length === 0) {
      return { cls: 'mac-badge mac-badge-ok', label: 'Bez závad' };
    }
    if (faults.indexOf('P0299') !== -1) {
      return { cls: 'mac-badge mac-badge-high', label: 'Vysoká' };
    }
    return { cls: 'mac-badge mac-badge-med', label: 'Střední' };
  }

  function getFilteredRecords() {
    const all = Array.isArray(App.state && App.state.historyRecords)
      ? App.state.historyRecords
      : [];
    const rawQuery = (App.state && App.state.historyQuery) || '';
    const q = normalizeText(rawQuery.trim());
    if (!q) return all;

    return all.filter(function (rec) {
      const faults = Array.isArray(rec.faults) ? rec.faults : [];
      const cleanLabel = faults.length === 0 ? 'bez zavad zadne zavady' : '';
      const haystack = normalizeText(
        [
          rec.date,
          rec.vehicle,
          rec.vehicleShort,
          rec.mileage,
          rec.adapter,
          rec.port,
          faults.join(' '),
          cleanLabel
        ].join(' ')
      );
      return haystack.indexOf(q) !== -1;
    });
  }

  function buildSearchIconSvg() {
    return (
      '<svg class="hist-search-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" ' +
      'stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="7" cy="7" r="4.5"></circle>' +
      '<path d="M10.5 10.5L13.5 13.5"></path>' +
      '</svg>'
    );
  }

  function buildEmptyHtml(query) {
    const hasQuery = String(query || '').trim().length > 0;
    return (
      '<div class="mac-empty">' +
      '<p class="mac-empty-title">' +
      (hasQuery ? 'Žádný protokol neodpovídá hledání' : 'Zatím nejsou uložené žádné protokoly') +
      '</p>' +
      '<p class="mac-empty-desc">' +
      (hasQuery
        ? 'Zkuste zadat jiné vozidlo, kód chyby (např. P0299) nebo datum.'
        : 'Nový protokol z Auto-Scan se sem uloží automaticky po načtení dat.') +
      '</p>' +
      (hasQuery
        ? '<button type="button" class="mac-btn mac-btn-secondary mac-btn-sm hist-empty-action" data-hist-clear="1">Vymazat hledání</button>'
        : '') +
      '</div>'
    );
  }

  function buildListSignature(matches) {
    return matches
      .map(function (rec) {
        const faults = Array.isArray(rec.faults) ? rec.faults.join(',') : '';
        return [
          rec.id,
          rec.date,
          rec.vehicleShort || rec.vehicle || '',
          rec.mileage,
          faults
        ].join('\x1f');
      })
      .join('\x1e');
  }

  function buildRowsHtml(matches, activeId) {
    return matches
      .map(function (rec) {
        const faults = Array.isArray(rec.faults) ? rec.faults : [];
        const badge = getBadgeInfo(faults);
        const isSelected = rec.id === activeId;
        const shortName = rec.vehicleShort || rec.vehicle || '';
        const codesHtml = faults.length
          ? '<span class="hist-row-codes">' + esc(faults.join(', ')) + '</span>'
          : '<span class="hist-row-codes is-clean">Bez závad</span>';

        return (
          '<button type="button" class="hist-row' +
          (isSelected ? ' is-selected' : '') +
          '" data-rec-id="' +
          esc(rec.id) +
          '" aria-pressed="' +
          (isSelected ? 'true' : 'false') +
          '">' +
          '<span class="hist-row-main">' +
          '<span class="hist-row-top">' +
          '<span class="hist-row-date">' +
          esc(rec.date) +
          '</span>' +
          '<span class="hist-row-sep" aria-hidden="true">·</span>' +
          '<span class="hist-row-vehicle">' +
          esc(shortName) +
          '</span>' +
          '</span>' +
          '<span class="hist-row-meta">' +
          '<span>' +
          esc(rec.mileage) +
          '</span>' +
          '<span aria-hidden="true">·</span>' +
          codesHtml +
          '</span>' +
          '</span>' +
          '<span class="' +
          badge.cls +
          '">' +
          esc(badge.label) +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function replaceListRows(listEl, matches, activeId) {
    let glider = listEl.querySelector(':scope > .list-glider');
    if (!glider) {
      glider = document.createElement('span');
      glider.className = 'list-glider';
      glider.setAttribute('aria-hidden', 'true');
      listEl.insertBefore(glider, listEl.firstChild);
    }

    let child = listEl.firstChild;
    while (child) {
      const next = child.nextSibling;
      if (child !== glider) {
        listEl.removeChild(child);
      }
      child = next;
    }

    if (matches.length === 0) return;

    const tpl = document.createElement('template');
    tpl.innerHTML = buildRowsHtml(matches, activeId);
    listEl.appendChild(tpl.content);
  }

  function syncRowSelection(listEl, activeId) {
    let activeRow = null;
    const rows = listEl.querySelectorAll('.hist-row[data-rec-id]');
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const isSelected = activeId !== null && row.dataset.recId === activeId;
      row.classList.toggle('is-selected', isSelected);
      row.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      if (isSelected) {
        activeRow = row;
      }
    }
    return activeRow;
  }

  function buildDetailHtml(rec, animateSwap) {
    if (!rec) {
      return (
        '<div class="mac-empty hist-detail-empty">' +
        '<p class="mac-empty-title">Žádný protokol k zobrazení</p>' +
        '<p class="mac-empty-desc">Upravte hledaný výraz vlevo nebo vyberte jiný protokol ze seznamu.</p>' +
        '</div>'
      );
    }

    const faults = Array.isArray(rec.faults) ? rec.faults : [];
    const badge = getBadgeInfo(faults);
    const boostVal = Number(rec.boostBar);
    const isBoostLow = Number.isFinite(boostVal) && boostVal < 1.3;
    const boostText =
      typeof App.convertPressure === 'function'
        ? App.convertPressure(boostVal).text
        : App.fmtNum(boostVal, 2) + ' bar';
    const dpfText = App.fmtNum(rec.dpfPct, 0) + ' %';
    const voltText = App.fmtNum(rec.volt, 1) + ' V';
    const waterText =
      typeof App.convertTemp === 'function'
        ? App.convertTemp(rec.waterC).text
        : App.fmtNum(rec.waterC, 0) + ' °C';

    const faultsHtml = faults.length
      ? faults
          .map(function (code) {
            const isHigh = code === 'P0299';
            return (
              '<span class="hist-dtc-code' +
              (isHigh ? ' is-high' : '') +
              '">' +
              esc(code) +
              '</span>'
            );
          })
          .join('')
      : '<span class="hist-faults-clean">Bez aktivních závad v paměti</span>';

    const wrapCls = animateSwap ? 'hist-detail-body detail-swap' : 'hist-detail-body';

    return (
      '<div class="' +
      wrapCls +
      '">' +
      '<div class="hist-detail-head">' +
      '<div class="hist-detail-heading">' +
      '<p class="hist-detail-meta">' +
      esc(rec.date) +
      ' · ' +
      esc(rec.mileage) +
      '</p>' +
      '<h3 class="hist-detail-title">' +
      esc(rec.vehicle) +
      '</h3>' +
      '</div>' +
      '<span class="' +
      badge.cls +
      '">' +
      esc(badge.label) +
      '</span>' +
      '</div>' +
      '<div class="hist-block">' +
      '<h4 class="hist-sublabel">Zaznamenané chyby</h4>' +
      '<div class="hist-faults-box">' +
      faultsHtml +
      '</div>' +
      '</div>' +
      '<div class="hist-block">' +
      '<h4 class="hist-sublabel">Klíčové naměřené hodnoty</h4>' +
      '<div class="hist-metrics">' +
      '<div class="hist-metric' +
      (isBoostLow ? ' is-anomaly' : '') +
      '">' +
      '<span class="hist-metric-label">Tlak turba</span>' +
      '<span class="hist-metric-val">' +
      esc(boostText) +
      '</span>' +
      '</div>' +
      '<div class="hist-metric">' +
      '<span class="hist-metric-label">Zaplnění DPF</span>' +
      '<span class="hist-metric-val">' +
      esc(dpfText) +
      '</span>' +
      '</div>' +
      '<div class="hist-metric">' +
      '<span class="hist-metric-label">Napětí baterie</span>' +
      '<span class="hist-metric-val">' +
      esc(voltText) +
      '</span>' +
      '</div>' +
      '<div class="hist-metric">' +
      '<span class="hist-metric-label">Teplota vody</span>' +
      '<span class="hist-metric-val">' +
      esc(waterText) +
      '</span>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="hist-block">' +
      '<h4 class="hist-sublabel">Porovnání s předchozím měřením</h4>' +
      '<div class="hist-trend-box">' +
      esc(rec.trend || '') +
      '</div>' +
      '</div>' +
      '<div class="hist-detail-footer">' +
      '<p class="hist-footer-note">Export použije zvolený formát z Nastavení (.txt / .json).</p>' +
      '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-hist-export="' +
      esc(rec.id) +
      '">Exportovat protokol</button>' +
      '</div>' +
      '</div>'
    );
  }

  function updateDynamicParts(rootEl, forceSwap, forceImmediate) {
    const countEl = rootEl.querySelector('#hist-count');
    const listEl = rootEl.querySelector('#hist-list');
    const emptyWrap = rootEl.querySelector('#hist-empty-wrap');
    const detailWrap = rootEl.querySelector('#hist-detail-wrap');
    const detailMetaEl = rootEl.querySelector('#hist-detail-conn');
    if (!listEl || !emptyWrap || !detailWrap) return;

    const matches = getFilteredRecords();
    const query = (App.state && App.state.historyQuery) || '';

    if (countEl) {
      countEl.textContent = recordCountLabel(matches.length);
    }

    let activeRec = null;
    if (matches.length > 0) {
      const targetId = App.state && App.state.selectedHistoryId;
      activeRec =
        matches.find(function (r) {
          return r.id === targetId;
        }) || matches[0];
    }

    const activeId = activeRec ? activeRec.id : null;
    const signature = buildListSignature(matches);

    if (signature !== lastListSignature) {
      replaceListRows(listEl, matches, activeId);
      lastListSignature = signature;
    }

    if (matches.length === 0) {
      emptyWrap.innerHTML = buildEmptyHtml(query);
      emptyWrap.hidden = false;
      listEl.classList.add('is-empty');
      if (typeof App.syncVerticalGlider === 'function') {
        App.syncVerticalGlider(listEl, null, false);
      }
      gliderWasVisible = false;
    } else {
      emptyWrap.hidden = true;
      emptyWrap.innerHTML = '';
      listEl.classList.remove('is-empty');
      const activeRow = syncRowSelection(listEl, activeId);
      if (activeRow) {
        const shouldSnap = Boolean(forceImmediate || !gliderWasVisible || activeRow.offsetHeight === 0);
        if (typeof App.syncVerticalGlider === 'function') {
          App.syncVerticalGlider(listEl, activeRow, shouldSnap);
        }
        gliderWasVisible = activeRow.offsetHeight > 0;
      } else {
        if (typeof App.syncVerticalGlider === 'function') {
          App.syncVerticalGlider(listEl, null, false);
        }
        gliderWasVisible = false;
      }
    }

    if (detailMetaEl) {
      detailMetaEl.textContent = activeRec
        ? [activeRec.port, activeRec.adapter].filter(Boolean).join(' · ')
        : '';
    }

    const nextKey = activeId || '__empty__';
    const shouldSwap = Boolean(forceSwap || (lastDetailKey !== null && lastDetailKey !== nextKey));
    detailWrap.innerHTML = buildDetailHtml(activeRec, shouldSwap);
    lastDetailKey = nextKey;
  }

  function syncQaLog(rootEl, forceScrollBottom) {
    const qa = Array.isArray(App.state && App.state.qa) ? App.state.qa : [];
    const countEl = rootEl.querySelector('#hist-qa-count');
    if (countEl) {
      countEl.textContent = qaCountLabel(qa.length);
    }

    const logEl = rootEl.querySelector('#hist-qa-log');
    if (!logEl) return;

    const sig = getQaSignature(qa);
    if (!forceScrollBottom && sig === lastQaSignature) return;

    const prevCount = lastQaSignature ? parseInt(lastQaSignature.split('|')[0], 10) || 0 : qa.length;
    lastQaSignature = sig;

    if (!qa.length) {
      logEl.innerHTML =
        '<div class="hist-qa-empty">Zatím tu nejsou žádné dotazy. Napište otázku níže a poznámka se uloží k tomuto protokolu.</div>';
      return;
    }

    logEl.innerHTML = qa
      .map(function (entry) {
        const question = entry && entry.q ? entry.q : '';
        const time = entry && entry.time ? entry.time : '';
        const answerText = resolveAnswer(entry);
        return (
          '<article class="hist-qa-entry">' +
          '<h3 class="hist-qa-question">' +
          esc(question) +
          '</h3>' +
          '<div class="hist-qa-answer"><p>' +
          esc(answerText) +
          '</p></div>' +
          (time ? '<time class="hist-qa-time mono">Zapsáno v ' + esc(time) + '</time>' : '') +
          '</article>'
        );
      })
      .join('');

    if (forceScrollBottom || qa.length > prevCount) {
      logEl.scrollTop = logEl.scrollHeight;
    }
  }

  function mountShell(rootEl) {
    rootEl.innerHTML =
      '<div class="hist-grid">' +
      '<section class="mac-card hist-master stagger-1" aria-label="Uložené protokoly">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">Uložené protokoly</h2>' +
      '<span class="mac-note" id="hist-count"></span>' +
      '</div>' +
      '<div class="hist-search">' +
      buildSearchIconSvg() +
      '<input id="hist-search-input" type="search" class="mac-input hist-search-input" ' +
      'placeholder="Hledat vozidlo, kód chyby nebo datum…" ' +
      'aria-label="Hledat v uložených protokolech" autocomplete="off" spellcheck="false">' +
      '</div>' +
      '<div class="hist-list-wrap" id="hist-list-wrap">' +
      '<div class="glider-list" id="hist-list" role="group" aria-label="Uložené Auto-Scan protokoly">' +
      '<span class="list-glider" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="hist-empty-wrap" id="hist-empty-wrap" hidden></div>' +
      '</div>' +
      '</section>' +
      '<div class="hist-right-stack">' +
      '<section class="mac-card hist-detail stagger-2" aria-label="Souhrn protokolu">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title">Souhrn protokolu</h2>' +
      '<span class="mac-note" id="hist-detail-conn"></span>' +
      '</div>' +
      '<div id="hist-detail-wrap"></div>' +
      '</section>' +
      '<section class="mac-card hist-qa-card stagger-3" aria-labelledby="hist-qa-title">' +
      '<div class="mac-section-head">' +
      '<h2 class="mac-section-title" id="hist-qa-title">Dotazy k protokolu</h2>' +
      '<span class="mac-note" id="hist-qa-count"></span>' +
      '</div>' +
      '<div class="hist-qa-log" id="hist-qa-log" aria-live="polite" aria-label="Záznam dotazů k protokolu"></div>' +
      '<form class="hist-qa-form" id="hist-qa-form" novalidate>' +
      '<input type="text" class="mac-input" id="hist-qa-input" ' +
      'placeholder="Napište dotaz k tomuto protokolu…" ' +
      'aria-label="Napište dotaz k tomuto protokolu" autocomplete="off">' +
      '<button type="submit" class="mac-btn mac-btn-primary">Odeslat</button>' +
      '</form>' +
      '</section>' +
      '</div>' +
      '</div>';

    rootEl.dataset.histMounted = '1';

    const listEl = rootEl.querySelector('#hist-list');
    if (listEl && typeof App.observeGlider === 'function') {
      App.observeGlider(
        listEl,
        function () {
          return listEl.querySelector('.hist-row.is-selected');
        },
        'y'
      );
    }

    const searchInput = rootEl.querySelector('#hist-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        App.state.historyQuery = searchInput.value;
        updateDynamicParts(rootEl, false, false);
      });
    }

    const qaForm = rootEl.querySelector('#hist-qa-form');
    const qaInput = rootEl.querySelector('#hist-qa-input');
    if (qaForm && qaInput) {
      qaForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        const val = (qaInput.value || '').trim();
        if (!val) {
          qaInput.focus();
          return;
        }
        qaInput.value = '';
        if (typeof App.submitQuestion === 'function') {
          App.submitQuestion(val);
        }
        syncQaLog(rootEl, true);
        qaInput.focus();
      });
    }

    rootEl.addEventListener('click', function (ev) {
      const rowBtn = ev.target.closest('.hist-row[data-rec-id]');
      if (rowBtn && rootEl.contains(rowBtn)) {
        const nextId = rowBtn.dataset.recId;
        if (nextId) {
          App.state.selectedHistoryId = nextId;
          updateDynamicParts(rootEl, false, false);
        }
        return;
      }

      const clearBtn = ev.target.closest('[data-hist-clear]');
      if (clearBtn && rootEl.contains(clearBtn)) {
        App.state.historyQuery = '';
        if (searchInput) {
          searchInput.value = '';
          searchInput.focus();
        }
        updateDynamicParts(rootEl, false, false);
        return;
      }

      const exportBtn = ev.target.closest('[data-hist-export]');
      if (exportBtn && rootEl.contains(exportBtn)) {
        const recId = exportBtn.dataset.histExport;
        if (recId && typeof App.openExportDialog === 'function') {
          App.openExportDialog(recId);
        }
      }
    });
  }

  App.views.historie = {
    render: function (rootEl) {
      if (!rootEl) return;
      const isFirstMount = rootEl.dataset.histMounted !== '1';
      if (isFirstMount) {
        lastDetailKey = null;
        lastListSignature = null;
        lastQaSignature = null;
        gliderWasVisible = false;
        mountShell(rootEl);
      }

      const searchInput = rootEl.querySelector('#hist-search-input');
      const currentQuery = (App.state && App.state.historyQuery) || '';
      if (searchInput && document.activeElement !== searchInput && searchInput.value !== currentQuery) {
        searchInput.value = currentQuery;
      }

      updateDynamicParts(rootEl, false, isFirstMount);
      syncQaLog(rootEl, false);
    }
  };
})();

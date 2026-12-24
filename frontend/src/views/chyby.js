(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  const CATEGORIES = [
    { id: 'installed', label: 'Nainstalované' },
    { id: 'common', label: 'Běžné' },
    { id: 'drivetrain', label: 'Pohon' },
    { id: 'chassis', label: 'Podvozek' },
    { id: 'comfort', label: 'Komfort' },
    { id: 'electronics', label: 'Elektronika' }
  ];

  let boundRoot = null;
  let fontsReadyBound = false;
  let lastCategory = null;
  let gridSwapStamp = 0;

  function esc(str) {
    if (typeof App.escapeHtml === 'function') {
      return App.escapeHtml(str == null ? '' : String(str));
    }
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getModules() {
    if (App.state && Array.isArray(App.state.modules)) {
      return App.state.modules;
    }
    return Array.isArray(App.MODULES) ? App.MODULES : [];
  }

  function getActiveCategory() {
    const raw = App.state && App.state.selectCategory;
    if (raw && CATEGORIES.some((c) => c.id === raw)) {
      return raw;
    }
    return 'installed';
  }

  function filterModulesByCategory(categoryId) {
    const modules = getModules();
    return modules.filter((mod) => {
      if (Array.isArray(mod.categories)) {
        return mod.categories.indexOf(categoryId) !== -1;
      }
      if (categoryId === 'installed') return Boolean(mod.installed);
      return false;
    });
  }

  function faultCountBadgeText(count) {
    if (count === 1) return '1 chyba';
    if (count >= 2 && count <= 4) return count + ' chyby';
    return count + ' chyb';
  }

  function shortProtocol(protocol) {
    if (!protocol) return 'UDS';
    return String(protocol).split('/')[0].trim() || 'UDS';
  }

  function renderChevronSvg() {
    return (
      '<svg class="mod-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" ' +
      'stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M6 3.5L10.5 8 6 12.5" />' +
      '</svg>'
    );
  }

  function renderModuleCardHtml(mod, activeModuleId) {
    const installed = Boolean(mod.installed);
    const faults = Array.isArray(mod.faults) ? mod.faults : [];
    const faultCount = faults.length;
    const isActive = installed && mod.id === activeModuleId;
    const swText = installed && mod.sw ? mod.sw : '—';

    let badgeHtml;
    if (!installed) {
      badgeHtml = '<span class="mac-badge mod-badge-muted">Nenainstalováno</span>';
    } else if (faultCount > 0) {
      badgeHtml = '<span class="mac-badge mac-badge-high">' + esc(faultCountBadgeText(faultCount)) + '</span>';
    } else {
      badgeHtml = '<span class="mac-badge mac-badge-ok">OK</span>';
    }

    const classes = ['mac-card', 'mod-card'];
    if (installed) {
      classes.push('is-installed');
      if (isActive) classes.push('is-active');
      if (faultCount > 0) classes.push('has-faults');
    } else {
      classes.push('is-uninstalled');
    }

    const footLeft = installed
      ? esc(shortProtocol(mod.protocol)) + (isActive ? ' · Otevřená' : '')
      : 'Neosazeno';

    const footRight = installed
      ? '<span class="mod-open-hint">Otevřít ' + renderChevronSvg() + '</span>'
      : '<span class="mod-open-hint is-muted">Nedostupné</span>';

    const disabledAttr = installed ? '' : ' disabled aria-disabled="true"';

    return (
      '<button type="button" class="' + classes.join(' ') + '"' +
        ' data-module-id="' + esc(mod.id) + '"' + disabledAttr + '>' +
        '<span class="mod-card-top">' +
          '<span class="mod-addr mono">' + esc(mod.id) + '</span>' +
          badgeHtml +
        '</span>' +
        '<span class="mod-card-body">' +
          '<span class="mod-name">' + esc(mod.name) + '</span>' +
          '<span class="mod-sw mono">' + esc(swText) + '</span>' +
        '</span>' +
        '<span class="mod-card-foot">' +
          '<span class="mod-proto">' + footLeft + '</span>' +
          footRight +
        '</span>' +
      '</button>'
    );
  }

  function syncCategoryGlider(rootEl, immediate) {
    const segEl = rootEl.querySelector('#sel-category');
    if (!segEl) return;
    const activeBtn = segEl.querySelector('.mac-seg-btn.active');
    if (typeof App.syncHorizontalGlider === 'function') {
      App.syncHorizontalGlider(segEl, activeBtn || null, Boolean(immediate));
    }
  }

  function syncCategoryButtons(rootEl, categoryId, immediate) {
    const segEl = rootEl.querySelector('#sel-category');
    if (!segEl) return;
    const buttons = segEl.querySelectorAll('.mac-seg-btn');
    buttons.forEach((btn) => {
      const isActive = btn.dataset.category === categoryId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
    syncCategoryGlider(rootEl, immediate);
  }

  function renderModuleGrid(rootEl, categoryId, animateSwap) {
    const gridEl = rootEl.querySelector('.sel-grid');
    const countEl = rootEl.querySelector('.sel-meta-count');
    if (!gridEl) return;

    const allModules = getModules();
    const filtered = filterModulesByCategory(categoryId);
    const activeModuleId = (App.state && App.state.activeModuleId) || null;
    const categoryDef = CATEGORIES.find((c) => c.id === categoryId) || CATEGORIES[0];

    if (countEl) {
      const total = allModules.length;
      const shown = filtered.length;
      const unitWord = shown === 1 ? 'jednotka' : (shown >= 2 && shown <= 4 ? 'jednotky' : 'jednotek');
      countEl.textContent =
        categoryDef.label + ' · ' + shown + ' ' + unitWord + ' z ' + total;
    }

    if (filtered.length === 0) {
      const noModulesAtAll = allModules.length === 0;
      gridEl.innerHTML = noModulesAtAll
        ? '<div class="mac-card mac-empty sel-empty">' +
            '<p class="mac-empty-title">Žádné načtené řídicí jednotky</p>' +
            '<p class="mac-empty-desc">Připojte diagnostický kabel k vozidlu, zapněte zapalování a spusťte Auto-Scan.</p>' +
            '<button type="button" class="mac-btn mac-btn-primary mac-btn-sm" data-sel-scan="1">Spustit Auto-Scan</button>' +
          '</div>'
        : '<div class="mac-card mac-empty sel-empty">' +
            '<p class="mac-empty-title">V této skupině nejsou žádné jednotky</p>' +
            '<p class="mac-empty-desc">Přepněte kategorii výše nebo zadejte adresu ručně přes Přímý vstup.</p>' +
          '</div>';
      return;
    }

    gridEl.innerHTML = filtered
      .map((mod) => renderModuleCardHtml(mod, activeModuleId))
      .join('');

    if (animateSwap) {
      gridSwapStamp += 1;
      gridEl.classList.remove('detail-swap');
      void gridEl.offsetWidth;
      gridEl.classList.add('detail-swap');
      gridEl.dataset.swap = String(gridSwapStamp);
    } else {
      gridEl.classList.remove('detail-swap');
    }
  }

  function setDirectMessage(rootEl, text, isError) {
    const msgEl = rootEl.querySelector('#direct-addr-msg');
    const inputEl = rootEl.querySelector('#direct-addr-input');
    if (msgEl) {
      if (text) {
        msgEl.textContent = text;
        msgEl.hidden = false;
        msgEl.classList.toggle('is-error', Boolean(isError));
      } else {
        msgEl.textContent = '';
        msgEl.hidden = true;
        msgEl.classList.remove('is-error');
      }
    }
    if (inputEl) {
      if (isError && text) {
        inputEl.setAttribute('aria-invalid', 'true');
      } else {
        inputEl.removeAttribute('aria-invalid');
      }
    }
  }

  function findModuleByAddress(addr) {
    if (typeof App.getModule === 'function') {
      const mod = App.getModule(addr);
      if (mod) return mod;
    }
    const modules = getModules();
    return modules.find((m) => String(m.id || '').toUpperCase() === addr) || null;
  }

  function handleDirectSubmit(rootEl, event) {
    event.preventDefault();
    const inputEl = rootEl.querySelector('#direct-addr-input');
    if (!inputEl) return;

    let addr = String(inputEl.value || '').trim().toUpperCase();
    if (!addr) {
      setDirectMessage(rootEl, 'Zadejte dvoumístnou adresu jednotky (např. 01, 03, 5F).', true);
      inputEl.focus({ preventScroll: true });
      return;
    }

    if (/^[0-9]$/.test(addr)) {
      addr = '0' + addr;
    }

    const mod = findModuleByAddress(addr);
    if (!mod) {
      setDirectMessage(
        rootEl,
        'Jednotka ' + addr + ' nebyla nalezena. Zadejte např. 01, 03, 17 nebo 5F.',
        true
      );
      inputEl.focus({ preventScroll: true });
      return;
    }

    if (!mod.installed) {
      setDirectMessage(
        rootEl,
        'Jednotka ' + mod.id + ' není ve vozidle nainstalována.',
        true
      );
      inputEl.focus({ preventScroll: true });
      return;
    }

    setDirectMessage(rootEl, '', false);
    inputEl.value = mod.id;
    if (typeof App.openModule === 'function') {
      App.openModule(mod.id, '02');
    }
  }

  function handleRootClick(rootEl, event) {
    const scanBtn = event.target.closest('[data-sel-scan]');
    if (scanBtn && rootEl.contains(scanBtn)) {
      if (typeof App.runAutoScan === 'function') App.runAutoScan();
      return;
    }

    const catBtn = event.target.closest('#sel-category .mac-seg-btn');
    if (catBtn && rootEl.contains(catBtn)) {
      const nextCat = catBtn.dataset.category;
      if (!nextCat || !CATEGORIES.some((c) => c.id === nextCat)) return;
      if (getActiveCategory() === nextCat) return;
      if (App.state) {
        App.state.selectCategory = nextCat;
      }
      lastCategory = nextCat;
      syncCategoryButtons(rootEl, nextCat, false);
      renderModuleGrid(rootEl, nextCat, true);
      return;
    }

    const cardBtn = event.target.closest('.mod-card[data-module-id]');
    if (cardBtn && rootEl.contains(cardBtn)) {
      if (cardBtn.disabled || cardBtn.classList.contains('is-uninstalled')) return;
      const modId = cardBtn.dataset.moduleId;
      if (!modId) return;
      setDirectMessage(rootEl, '', false);
      if (typeof App.openModule === 'function') {
        App.openModule(modId, '02');
      }
    }
  }

  function registerObservers(rootEl) {
    const segEl = rootEl.querySelector('#sel-category');
    if (segEl && typeof App.observeGlider === 'function') {
      App.observeGlider(
        segEl,
        () => segEl.querySelector('.mac-seg-btn.active'),
        'x'
      );
    }

    if (!fontsReadyBound && document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      fontsReadyBound = true;
      document.fonts.ready.then(() => {
        if (!rootEl.isConnected || rootEl.hidden) return;
        syncCategoryGlider(rootEl, true);
      });
    }
  }

  function mountShell(rootEl) {
    const catButtonsHtml = CATEGORIES.map((cat) => {
      return (
        '<button type="button" class="mac-seg-btn" data-category="' + esc(cat.id) + '" aria-pressed="false">' +
          esc(cat.label) +
        '</button>'
      );
    }).join('');

    rootEl.innerHTML =
      '<div class="sel-layout">' +
        '<section class="mac-card stagger-1 sel-controls" aria-label="Filtrování a přímý vstup">' +
          '<div class="sel-controls-row">' +
            '<div class="sel-cat-wrap">' +
              '<div class="mac-seg sel-seg" id="sel-category" role="group" aria-label="Skupina řídicích jednotek">' +
                '<span class="glider-thumb" aria-hidden="true"></span>' +
                catButtonsHtml +
              '</div>' +
            '</div>' +

            '<form class="sel-direct-form" id="direct-addr-form" novalidate>' +
              '<label class="sel-direct-label" for="direct-addr-input">Přímý vstup</label>' +
              '<input type="text" class="mac-input mono sel-direct-input" id="direct-addr-input"' +
                ' name="address" maxlength="2" placeholder="01" autocomplete="off" spellcheck="false"' +
                ' aria-label="Adresa jednotky" aria-describedby="direct-addr-msg">' +
              '<button type="submit" class="mac-btn mac-btn-primary mac-btn-sm">Přejít</button>' +
            '</form>' +
          '</div>' +
          '<p class="sel-direct-msg" id="direct-addr-msg" role="status" aria-live="polite" hidden></p>' +
        '</section>' +

        '<div class="sel-meta-bar stagger-2">' +
          '<span class="sel-meta-count"></span>' +
          '<span class="sel-meta-hint">Kliknutím na kartu otevřete příslušnou řídicí jednotku.</span>' +
        '</div>' +

        '<div class="sel-grid stagger-3" aria-label="Seznam řídicích jednotek"></div>' +
      '</div>';

    lastCategory = null;
    registerObservers(rootEl);

    if (boundRoot !== rootEl) {
      rootEl.addEventListener('click', (event) => handleRootClick(rootEl, event));
      const formEl = rootEl.querySelector('#direct-addr-form');
      if (formEl) {
        formEl.addEventListener('submit', (event) => handleDirectSubmit(rootEl, event));
      }
      const inputEl = rootEl.querySelector('#direct-addr-input');
      if (inputEl) {
        inputEl.addEventListener('input', () => setDirectMessage(rootEl, '', false));
      }
      boundRoot = rootEl;
    }
  }

  function render(rootEl) {
    if (!rootEl) return;
    let isFreshMount = false;
    if (!rootEl.querySelector('.sel-layout')) {
      mountShell(rootEl);
      isFreshMount = true;
    } else if (boundRoot !== rootEl) {
      registerObservers(rootEl);
      rootEl.addEventListener('click', (event) => handleRootClick(rootEl, event));
      const formEl = rootEl.querySelector('#direct-addr-form');
      if (formEl) {
        formEl.addEventListener('submit', (event) => handleDirectSubmit(rootEl, event));
      }
      const inputEl = rootEl.querySelector('#direct-addr-input');
      if (inputEl) {
        inputEl.addEventListener('input', () => setDirectMessage(rootEl, '', false));
      }
      boundRoot = rootEl;
    }

    const categoryId = getActiveCategory();
    const categoryChanged = lastCategory !== null && lastCategory !== categoryId;
    lastCategory = categoryId;

    syncCategoryButtons(rootEl, categoryId, isFreshMount || !categoryChanged);
    renderModuleGrid(rootEl, categoryId, categoryChanged);
  }

  App.views.chyby = { render };
})();

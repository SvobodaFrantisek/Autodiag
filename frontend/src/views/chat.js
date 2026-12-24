(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  let renderedCount = 0;
  let inFlight = false;

  function buildVehicleContext() {
    const state = App.state || {};
    const v = App.VEHICLE || {};
    const faults = Array.isArray(state.faults)
      ? state.faults.map(function (f) {
          return {
            code: f.code,
            title: f.title,
            severity: f.sevLabel,
            ecu: f.ecu,
            occurrences: f.occurrences
          };
        })
      : [];
    const channels = Array.isArray(state.channels)
      ? state.channels.map(function (ch) {
          return {
            id: ch.id,
            name: ch.name,
            value: typeof App.formatChannelValue === 'function' ? App.formatChannelValue(ch) : ch.value,
            reference: typeof App.formatChannelNorm === 'function' ? App.formatChannelNorm(ch) : '',
            anomaly: Boolean(ch.anomaly)
          };
        })
      : [];
    const mod = typeof App.getActiveModule === 'function' ? App.getActiveModule() : null;

    return {
      vehicle: v.name || 'Škoda Octavia III (5E) · 2.0 TDI (110 kW)',
      year: v.year || 2017,
      vin: v.vin || 'TMBJJ7NE4H0148293',
      mileage: v.mileage || '184 210 km',
      activeModule: mod ? mod.id + ' · ' + mod.name : '01 · Motor',
      faults,
      liveChannels: channels,
      sriRemainingKm: state.sriRemainingKm,
      sriRemainingDays: state.sriRemainingDays,
      epbOpen: Boolean(state.epbOpen)
    };
  }

  function appendMessageBubble(messagesEl, item) {
    const bubble = document.createElement('div');
    let cls = 'chat-msg ';
    if (item.role === 'user') cls += 'is-user';
    else cls += 'is-reply';
    if (item.blocked) cls += ' is-blocked';
    if (item.error) cls += ' is-error';
    bubble.className = cls;

    const textNode = document.createElement('div');
    textNode.textContent = String(item.text || '');
    bubble.appendChild(textNode);

    const citations = Array.isArray(item.citations) ? item.citations : [];
    if (citations.length > 0 && item.role !== 'user') {
      const srcWrap = document.createElement('div');
      srcWrap.className = 'chat-sources';
      citations.forEach(function (c) {
        if (!c || !c.url || !/^https?:\/\//i.test(c.url)) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chat-source-link';
        btn.textContent = c.title || c.url;
        btn.dataset.url = c.url;
        srcWrap.appendChild(btn);
      });
      if (srcWrap.children.length > 0) {
        bubble.appendChild(srcWrap);
      }
    }

    messagesEl.appendChild(bubble);
  }

  function syncMessages(messagesEl) {
    if (!messagesEl) return;
    if (!Array.isArray(App.state.chatMessages)) {
      App.state.chatMessages = [];
    }
    const list = App.state.chatMessages;

    if (list.length < renderedCount) {
      messagesEl.innerHTML = '';
      renderedCount = 0;
    }

    if (list.length === renderedCount) return;

    for (let i = renderedCount; i < list.length; i += 1) {
      const item = list[i];
      if (!item) continue;
      appendMessageBubble(messagesEl, item);
    }
    renderedCount = list.length;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function setLoadingBubble(messagesEl, show) {
    if (!messagesEl) return;
    const existing = messagesEl.querySelector('#chat-loading-bubble');
    if (show) {
      if (!existing) {
        const el = document.createElement('div');
        el.id = 'chat-loading-bubble';
        el.className = 'chat-msg is-reply is-loading';
        el.textContent = 'Přemýšlím…';
        messagesEl.appendChild(el);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    } else if (existing) {
      existing.remove();
    }
  }

  function pushSystemNote(text, opts) {
    if (!Array.isArray(App.state.chatMessages)) {
      App.state.chatMessages = [];
    }
    App.state.chatMessages.push(
      Object.assign(
        {
          role: 'reply',
          text: String(text || ''),
          citations: []
        },
        opts || {}
      )
    );
    const messagesEl = document.getElementById('chat-messages');
    if (messagesEl) {
      syncMessages(messagesEl);
    }
  }

  function mountShell(rootEl) {
    rootEl.innerHTML =
      '<div class="mac-card chat-shell">' +
      '<div class="chat-messages" id="chat-messages" role="log" aria-live="polite" aria-label="Konverzace"></div>' +
      '<form class="chat-composer" id="chat-form" autocomplete="off">' +
      '<input type="text" class="mac-input chat-input" id="chat-input" placeholder="Napište dotaz…" aria-label="Dotaz">' +
      '<button type="submit" class="mac-btn mac-btn-primary chat-send" id="chat-send">Odeslat</button>' +
      '</form>' +
      '</div>';

    rootEl.dataset.mounted = '1';
    renderedCount = 0;

    const formEl = rootEl.querySelector('#chat-form');
    const inputEl = rootEl.querySelector('#chat-input');
    const sendBtn = rootEl.querySelector('#chat-send');
    const messagesEl = rootEl.querySelector('#chat-messages');

    if (messagesEl) {
      messagesEl.addEventListener('click', function (ev) {
        const linkBtn = ev.target.closest('.chat-source-link[data-url]');
        if (!linkBtn) return;
        const url = linkBtn.dataset.url;
        if (App.bridge && typeof App.bridge.openExternalUrl === 'function') {
          App.bridge.openExternalUrl(url).catch(function () {});
        }
      });
    }

    if (formEl && inputEl && messagesEl && sendBtn) {
      formEl.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        if (inFlight) return;
        const text = inputEl.value.trim();
        if (!text) return;

        if (!Array.isArray(App.state.chatMessages)) {
          App.state.chatMessages = [];
        }
        App.state.chatMessages.push({ role: 'user', text });
        inputEl.value = '';
        syncMessages(messagesEl);
        inputEl.focus();

        inFlight = true;
        sendBtn.disabled = true;
        setLoadingBubble(messagesEl, true);

        try {
          const ctx = buildVehicleContext();
          const res = await App.bridge.chatSend(text, ctx);
          setLoadingBubble(messagesEl, false);
          App.state.chatMessages.push({
            role: 'reply',
            text: res && res.replyText ? res.replyText : 'Odpověď se nepodařilo načíst.',
            citations: (res && res.citations) || [],
            blocked: Boolean(res && res.blockedByReadonly)
          });
          syncMessages(rootEl.querySelector('#chat-messages'));

          if (res && res.pendingAction && typeof App.openActionConfirmDialog === 'function') {
            App.openActionConfirmDialog(res.pendingAction);
          }
        } catch (err) {
          setLoadingBubble(messagesEl, false);
          App.state.chatMessages.push({
            role: 'reply',
            text: String((err && err.message) || err || 'Nepodařilo se odeslat dotaz.'),
            error: true
          });
          syncMessages(rootEl.querySelector('#chat-messages'));
        } finally {
          inFlight = false;
          sendBtn.disabled = false;
          inputEl.focus();
        }
      });
    }
  }

  App.views.chat = {
    pushSystemNote,
    render: function (rootEl) {
      if (!rootEl) return;
      if (rootEl.dataset.mounted !== '1') {
        mountShell(rootEl);
      }
      syncMessages(rootEl.querySelector('#chat-messages'));
    }
  };
})();

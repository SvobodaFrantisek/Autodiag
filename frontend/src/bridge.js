import { invoke } from '@tauri-apps/api/core';

(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  const isTauriEnv =
    typeof window !== 'undefined' &&
    Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);

  // Browser-preview fallback store mirroring Rust SafetyGate semantics exactly:
  // ONLY 'read_only' and 'ask' modes exist; approval IDs are single-use and expire after 300s.
  const PREVIEW_TTL_MS = 300000;
  const previewPending = new Map();
  let previewSeq = 1;

  function maskKey(key) {
    const s = String(key || '').trim();
    if (s.length <= 8) return '••••';
    return s.slice(0, 4) + '••••' + s.slice(-4);
  }

  function normalizeCs(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function buildOfflineDraft(rawText) {
    const q = normalizeCs(rawText);
    const sources = [
      {
        title: 'Ross-Tech Wiki — obecné diagnostické postupy VAG',
        url: 'https://wiki.ross-tech.com/wiki/index.php/Diagnostic_Procedures'
      }
    ];

    if ((q.includes('smaz') || q.includes('vymaz') || q.includes('odstran') || q.includes('clear')) && q.includes('vsech')) {
      return {
        actionType: 'clear_all_faults',
        moduleId: 'ALL',
        targetId: null,
        title: 'Smazat chyby ve všech nainstalovaných jednotkách',
        summary: 'Vyšle příkaz k vymazání paměti závad do všech nalezených řídicích jednotek vozidla.',
        preconditions: [
          'Zapnuté zapalování, motor vypnutý.',
          'Vozidlo stojí na rovině se zataženou ruční brzdou.',
          'Uložte si aktuální protokol Auto-Scan, ať nepřijdete o záznam chyb.'
        ],
        risks: [
          'Smažou se uložené Freeze Frame údaje (podmínky, při kterých chyba vznikla).',
          'Resetují se emisní Readiness monitory (před STK mohou být dočasně nedokončené).',
          'Pokud není odstraněna skutečná příčina (např. prasklá hadice nebo vadný EGR), závady se znovu vrátí.'
        ],
        userSteps: [
          'Nejprve uložte zálohu v horní liště tlačítkem Uložit protokol.',
          'Po vymazání vypněte a znovu zapněte zapalování a proveďte kontrolní jízdu.'
        ],
        sources
      };
    }

    if (q.includes('smaz') || q.includes('vymaz') || q.includes('odstran') || q.includes('clear')) {
      return {
        actionType: 'clear_module_faults',
        moduleId: '01',
        targetId: null,
        title: 'Vymazat paměť závad (01 · Motor)',
        summary: 'Vymaže uložené chybové kódy v řídicí jednotce motoru 01 (např. P0299, P0401).',
        preconditions: [
          'Zapnuté zapalování, motor vypnutý.',
          'Dostatečné napětí baterie (alespoň 12,2 V).',
          'Uložte si předchozí protokol Auto-Scan pro historii oprav.'
        ],
        risks: [
          'Nenávratně smaže Freeze Frame hodnoty zaznamenané v okamžiku vzniku závady.',
          'Resetuje Readiness monitory (na STK bude nutné nejprve absolvovat jízdní cyklus).',
          'Trvalá mechanická závada (netěsnost hadice, zanesený EGR) způsobí okamžitý návrat chyby.'
        ],
        userSteps: [
          'Zkontrolujte, že máte uložený protokol se seznamem chyb.',
          'Po potvrzení a vymazání zkontrolujte tlakovou hadici turba a ventil EGR před další jízdou.'
        ],
        sources
      };
    }

    if (q.includes('reset') && (q.includes('servis') || q.includes('olej') || q.includes('sri'))) {
      return {
        actionType: 'reset_service_interval',
        moduleId: '17',
        targetId: null,
        title: 'Reset servisního intervalu (17 · Přístrojová deska)',
        summary: 'Obnoví odpočet kilometrů a dnů do další výměny oleje na 15 000 km / 365 dní.',
        preconditions: [
          'Olej a olejový filtr již byly fyzicky vyměněny.',
          'Zapnuté zapalování, vozidlo v klidu.'
        ],
        risks: [
          'Pokud reset provedete bez skutečné výměny oleje, ztratíte správný přehled o údržbě a hrozí poškození motoru.',
          'Přepíše aktuálně uložený zbytek kilometrů a dnů v přístrojové desce.'
        ],
        userSteps: [
          'Zkontrolujte hladinu a kvalitu nového oleje.',
          'Po potvrzení ověřte na palubním displeji nový interval.'
        ],
        sources
      };
    }

    if (q.includes('epb') || (q.includes('brzd') && (q.includes('otevr') || q.includes('zavr') || q.includes('servis')))) {
      const open = !q.includes('zavr');
      return {
        actionType: open ? 'epb_open' : 'epb_close',
        moduleId: '03',
        targetId: null,
        title: open
          ? 'Otevřít zadní brzdy do servisní polohy (EPB)'
          : 'Zavřít zadní brzdy ze servisní polohy (EPB)',
        summary: open
          ? 'Zatáhne motorky zadní elektrické parkovací brzdy pro bezpečnou výměnu destiček.'
          : 'Uvede motorky zadní parkovací brzdy zpět do provozní polohy a vymezí vůli.',
        preconditions: [
          'Vozidlo stojí na rovné ploše se zaklínovanými předními koly.',
          'Připojená nabíječka baterie (stabilní napětí > 12,2 V).',
          'Při zavírání musí být brzdiče a destičky již plně smontované.'
        ],
        risks: [
          'Pokles napětí během přesunu pístku může vyvolat chybu EPB a zablokovat parkovací brzdu.',
          'S otevřenou brzdou nesmí vozidlo vyjet na silnici — parkovací brzda nebrzdí.'
        ],
        userSteps: [
          'Během pohybu motorků nevypínejte zapalování a neodpojujte kabel.',
          'Po dokončení vyzkoušejte krátké zatažení a uvolnění ruční brzdy.'
        ],
        sources
      };
    }

    if (q.includes('regenerac') || (q.includes('dpf') && q.includes('spust'))) {
      return {
        actionType: 'run_basic_setting',
        moduleId: '01',
        targetId: 'dpf-regen',
        title: 'Spustit regeneraci filtru DPF na místě (01 · Motor)',
        summary: 'Spustí řízené vypálení sazí v DPF se zvýšenými otáčkami motoru.',
        preconditions: [
          'Vozidlo stojí venku na nehořlavém povrchu (výfuk dosahuje extrémní teploty).',
          'Teplota chladicí kapaliny > 70 °C, palivo > 25 %, volnoběh.',
          'Žádná kritická mechanická závada motoru.'
        ],
        risks: [
          'Výfuk a okolí se rozpálí na několik set °C — riziko požáru u trávy nebo v garáži.',
          'Může dojít k naředění motorového oleje naftou.',
          'Při aktivní chybě plnicího tlaku (P0299) nemusí řídicí jednotka regeneraci vůbec povolit.'
        ],
        userSteps: [
          'Přesuňte vůz na otevřené prostranství a otevřete kapotu.',
          'Během procesu nevypínejte motor, sledujte teploty.'
        ],
        sources
      };
    }

    return null;
  }

  function prunePreviewPending() {
    const now = Date.now();
    for (const [id, entry] of previewPending.entries()) {
      if (now - entry.createdAtMs > PREVIEW_TTL_MS) {
        previewPending.delete(id);
      }
    }
  }

  function previewChatSend(message, vehicleContext) {
    const s = (App.state && App.state.settings) || {};
    const safetyMode = s.safetyMode === 'ask' ? 'ask' : 'read_only';
    const webSearch = s.webSearchEnabled !== false;
    const draft = buildOfflineDraft(message);

    if (draft) {
      if (safetyMode !== 'ask') {
        return {
          replyText:
            'Režim bezpečnosti je nastaven na Pouze čtení — žádný zápis, mazání závad ani změnu nastavení ve vozidle nemohu provést. Můžu vám pouze vysvětlit příčinu chyb nebo doporučit ruční postup.',
          citations: [],
          pendingAction: null,
          blockedByReadonly: true,
          usedLiveApi: false
        };
      }
      prunePreviewPending();
      const approvalId = 'preview-' + (previewSeq++);
      const sources = webSearch ? draft.sources : [];
      const pendingAction = Object.assign({}, draft, {
        approvalId,
        sources,
        createdAtEpoch: Math.floor(Date.now() / 1000)
      });
      previewPending.set(approvalId, { action: pendingAction, createdAtMs: Date.now() });
      return {
        replyText:
          'Připravil jsem návrh akce „' +
          draft.title +
          '“. V potvrzovacím okně si prosím pročtěte všechny podmínky a možná rizika — akce proběhne až po vašem souhlasu.',
        citations: sources,
        pendingAction,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }

    const q = normalizeCs(message);
    const faultsCount = Array.isArray(vehicleContext && vehicleContext.faults)
      ? vehicleContext.faults.length
      : 0;

    if (/(dojet|jezdit|pokracovat|domu|bezpec|muzu jet)/.test(q)) {
      return {
        replyText:
          'Ano, při současných chybách lze klidně dojet do dílny nebo domů. Jeďte plynule, vyhněte se prudkému zrychlování a vysoké zátěži do kopce. Pokud by kontrolka motoru začala blikat, zastavte.',
        citations: webSearch
          ? [{ title: 'Ross-Tech Wiki — P0299', url: 'https://wiki.ross-tech.com/wiki/index.php/16683/P0299/000665' }]
          : [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    if (/(cena|stoj|kolik|oprav|kc)/.test(q)) {
      return {
        replyText:
          'Prasklá tlaková hadice nebo spona obvykle vyjde na 800 až 2 500 Kč včetně práce. Výměna podtlakové hadičky či vyčištění ventilu EGR bývá mezi 1 500 a 4 500 Kč. Samotný repas turbodmychadla je dražší, proto se vždy začíná kontrolou těsnosti.',
        citations: [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    if (/(teplot|vod|olej)/.test(q)) {
      return {
        replyText:
          'Chladicí kapalina i motorový olej jsou v běžném provozním rozsahu. Přesné hodnoty vidíte v záložce 01 · Motor → 08 · Měřené hodnoty.',
        citations: [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    if (/(p0299|turbo|tlak)/.test(q)) {
      return {
        replyText:
          'Chyba P0299 znamená nízký plnicí tlak turbodmychadla. Nejčastěji ji způsobuje netěsná tlaková hadice k intercooleru, zatuhlá regulace geometrie lopatek nebo unavený ventil N75.',
        citations: webSearch
          ? [{ title: 'Ross-Tech Wiki — P0299', url: 'https://wiki.ross-tech.com/wiki/index.php/16683/P0299/000665' }]
          : [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    if (/(p0401|egr)/.test(q)) {
      return {
        replyText:
          'Chyba P0401 hlásí nedostatečný průtok přes ventil EGR. Může souviset se zanesením karbonem, prasklou podtlakovou hadičkou nebo vznikat jako navazující důsledek chyby P0299.',
        citations: [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    if (/^(ahoj|cau|dobry den|zdar|zdravim)\b/.test(q)) {
      return {
        replyText:
          'Dobrý den. V paměti je aktuálně ' +
          faultsCount +
          ' aktivních závad. Na co se chcete zeptat?',
        citations: [],
        pendingAction: null,
        blockedByReadonly: false,
        usedLiveApi: false
      };
    }
    return {
      replyText:
        'V paměti je aktuálně ' +
        faultsCount +
        ' aktivních závad. Můžete se zeptat na dojetí, orientační cenu opravy, chyby P0299 / P0401, teploty nebo (v režimu Zeptat se před akcí) požádat o návrh servisní akce.',
      citations: [],
      pendingAction: null,
      blockedByReadonly: false,
      usedLiveApi: false
    };
  }

  function sanitizeSettingsForBackend(s) {
    return {
      adapter: s.adapter || 'Autocom CDP+ USB',
      port: s.port || 'COM3',
      wsc: s.wsc || '73430',
      interval: Number(s.interval) || 500,
      pressureUnit: s.pressureUnit || 'bar',
      tempUnit: s.tempUnit || 'C',
      exportFormat: s.exportFormat || 'txt',
      autoSave: Boolean(s.autoSave),
      soundAlert: Boolean(s.soundAlert),
      geminiModel: s.geminiModel || 'gemini-4-hydrogen',
      safetyMode: s.safetyMode === 'ask' ? 'ask' : 'read_only',
      webSearchEnabled: s.webSearchEnabled !== false
    };
  }

  App.bridge = {
    isTauri: isTauriEnv,

    async initDesktop() {
      if (!isTauriEnv) {
        return null;
      }
      return invoke('get_app_state_init');
    },

    async saveSettings(settings) {
      const clean = sanitizeSettingsForBackend(settings);
      if (clean.safetyMode === 'read_only') {
        previewPending.clear();
      }
      if (!isTauriEnv) {
        return clean;
      }
      return invoke('save_app_settings', { newSettings: clean });
    },

    async saveGeminiKey(key) {
      const trimmed = String(key || '').trim();
      if (!isTauriEnv) {
        if (!trimmed) {
          return { saved: false, masked: '' };
        }
        if (!/^AIza[0-9A-Za-z_-]{16,}$/.test(trimmed)) {
          throw new Error('Neplatný formát klíče — klíč Gemini začíná na AIza a má alespoň 20 znaků.');
        }
        return { saved: true, masked: maskKey(trimmed) };
      }
      return invoke('save_gemini_api_key', { key: trimmed });
    },

    async deleteGeminiKey() {
      if (!isTauriEnv) return;
      return invoke('delete_gemini_api_key');
    },

    async verifyGeminiKey(candidateKey) {
      if (!isTauriEnv) {
        const key = String(candidateKey || '').trim();
        if (!key && !(App.state && App.state.geminiKeySaved)) {
          return {
            ok: false,
            message: 'API klíč není uložený. Zadejte klíč a klikněte na Uložit.'
          };
        }
        return {
          ok: true,
          message: 'Ověření v ukázkovém režimu OK (skutečné ověření běží v desktopové aplikaci).'
        };
      }
      return invoke('verify_gemini_api_key', {
        candidateKey: candidateKey ? String(candidateKey).trim() : null
      });
    },

    async listPorts() {
      if (!isTauriEnv) {
        return [
          { portName: 'COM3', label: 'COM3 — Autocom CDP+ USB (ukázka)', adapterHint: 'Autocom CDP+ USB' },
          { portName: 'COM4', label: 'COM4 — USB-Serial (ukázka)', adapterHint: 'ELM327 / vLinker' },
          { portName: 'COM5', label: 'COM5', adapterHint: null }
        ];
      }
      return invoke('list_serial_ports');
    },

    async testPort(adapter, port) {
      if (!isTauriEnv) {
        return {
          ok: true,
          message:
            'Port ' +
            port +
            ': OK · Rozhraní: ' +
            adapter +
            ' · CAN: Připraveno · K1/K2: OK',
          voltage: '13.8 V',
          firmware: adapter
        };
      }
      return invoke('test_serial_port', { adapter, port });
    },

    async chatSend(message, vehicleContext) {
      if (!isTauriEnv) {
        await new Promise((r) => setTimeout(r, 160));
        return previewChatSend(message, vehicleContext);
      }
      return invoke('chat_send', {
        message: String(message || ''),
        vehicleContextJson: JSON.stringify(vehicleContext || {})
      });
    },

    async confirmPendingAction(approvalId) {
      if (!isTauriEnv) {
        const s = (App.state && App.state.settings) || {};
        if (s.safetyMode !== 'ask') {
          throw new Error('Režim Pouze čtení blokuje veškeré zásahy a změny ve vozidle.');
        }
        prunePreviewPending();
        const entry = previewPending.get(approvalId);
        if (!entry) {
          throw new Error('Potvrzení akce není platné, již bylo použito nebo vypršelo.');
        }
        previewPending.delete(approvalId);
        const a = entry.action;
        const messages = {
          clear_module_faults: 'Paměť závad jednotky ' + a.moduleId + ' byla po vašem potvrzení vymazána.',
          clear_all_faults: 'Chyby ve všech nainstalovaných jednotkách byly po vašem potvrzení vymazány.',
          reset_service_interval: 'Servisní interval byl po vašem potvrzení resetován na 15 000 km / 365 dní.',
          epb_open: 'Zadní elektrická parkovací brzda (EPB) byla otevřena do servisní polohy.',
          epb_close: 'Zadní elektrická parkovací brzda (EPB) byla zavřena do provozní polohy.',
          battery_adaptation: 'Přizpůsobení baterie bylo po vašem potvrzení uloženo.',
          run_output_test: 'Test akčních členů v jednotce ' + a.moduleId + ' byl dokončen.',
          run_basic_setting: 'Základní nastavení v jednotce ' + a.moduleId + ' bylo dokončeno.'
        };
        return {
          ok: true,
          actionType: a.actionType,
          moduleId: a.moduleId,
          targetId: a.targetId || null,
          message: messages[a.actionType] || 'Akce byla po vašem potvrzení dokončena.'
        };
      }
      return invoke('confirm_pending_action', { approvalId });
    },

    async cancelPendingAction(approvalId) {
      if (!approvalId) return false;
      if (!isTauriEnv) {
        return previewPending.delete(approvalId);
      }
      return invoke('cancel_pending_action', { approvalId });
    },

    async saveProtocolFile(filename, content) {
      if (!isTauriEnv) {
        return null;
      }
      return invoke('save_protocol_file', { filename, content });
    },

    async openExternalUrl(url) {
      const trimmed = String(url || '').trim();
      if (!/^https?:\/\//i.test(trimmed)) return;
      if (!isTauriEnv) {
        window.open(trimmed, '_blank', 'noopener,noreferrer');
        return;
      }
      return invoke('open_external_url', { url: trimmed });
    }
  };
})();

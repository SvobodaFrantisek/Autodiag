import { invoke } from '@tauri-apps/api/core';

(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  const isTauriEnv =
    typeof window !== 'undefined' &&
    Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);

  function maskKey(key) {
    const s = String(key || '').trim();
    if (s.length <= 8) return '••••';
    return s.slice(0, 4) + '••••' + s.slice(-4);
  }

  function sanitizeSettingsForBackend(s) {
    return {
      adapter: s.adapter === 'ELM327 / vLinker' ? 'ELM327 / vLinker' : 'Autocom CDP+ USB',
      port: s.port && String(s.port).trim() ? String(s.port).trim() : 'Automaticky',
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
      if (!isTauriEnv) return null;
      return invoke('get_app_state_init');
    },

    async saveSettings(settings) {
      const clean = sanitizeSettingsForBackend(settings);
      if (!isTauriEnv) return clean;
      return invoke('save_app_settings', { newSettings: clean });
    },

    async saveGeminiKey(key) {
      const trimmed = String(key || '').trim();
      if (!isTauriEnv) {
        if (!trimmed) return { saved: false, masked: '' };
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
        return {
          ok: false,
          message: 'Skutečné ověření API klíče funguje v desktopové aplikaci Autodiag.'
        };
      }
      return invoke('verify_gemini_api_key', {
        candidateKey: candidateKey ? String(candidateKey).trim() : null
      });
    },

    async listPorts() {
      if (!isTauriEnv) return [];
      return invoke('list_serial_ports');
    },

    async testPort(adapter, port) {
      if (!isTauriEnv) {
        return {
          ok: false,
          message: 'Test USB portu funguje v desktopové aplikaci Autodiag.'
        };
      }
      return invoke('test_serial_port', { adapter, port });
    },

    async runAutoScan(adapter, port) {
      if (!isTauriEnv) {
        throw new Error(
          'Připojení k USB diagnostickému kabelu funguje v desktopové aplikaci Autodiag (autodiag.exe).'
        );
      }
      return invoke('run_auto_scan', { adapter, port });
    },

    async readLiveSensors(adapter, port) {
      if (!isTauriEnv) return [];
      return invoke('read_live_sensors', { adapter, port });
    },

    async clearFaultsDirect(adapter, port, moduleId) {
      if (!isTauriEnv) {
        throw new Error('Mazání závad funguje po připojení vozidla v desktopové aplikaci Autodiag.');
      }
      return invoke('clear_module_faults_direct', { adapter, port, moduleId });
    },

    async chatSend(message, vehicleContext) {
      if (!isTauriEnv) {
        return {
          replyText:
            'Pro používání chatu nejprve vložte svůj API klíč Gemini v záložce Nastavení → GEMINI API.',
          citations: [],
          pendingAction: null,
          blockedByReadonly: false,
          usedLiveApi: false
        };
      }
      return invoke('chat_send', {
        message: String(message || ''),
        vehicleContextJson: JSON.stringify(vehicleContext || {})
      });
    },

    async confirmPendingAction(approvalId) {
      if (!isTauriEnv) {
        throw new Error('Potvrzení akce vyžaduje desktopovou aplikaci Autodiag.');
      }
      return invoke('confirm_pending_action', { approvalId });
    },

    async cancelPendingAction(approvalId) {
      if (!approvalId || !isTauriEnv) return false;
      return invoke('cancel_pending_action', { approvalId });
    },

    async saveProtocolFile(filename, content) {
      if (!isTauriEnv) return null;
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

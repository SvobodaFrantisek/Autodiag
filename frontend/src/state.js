(function () {
  'use strict';

  const App = (window.AutodiagApp = window.AutodiagApp || {});
  App.views = App.views || {};

  App.VIEW_ORDER = ['prehled', 'chyby', 'ziva', 'pruvodce', 'historie', 'chat', 'nastaveni'];

  App.VIEW_TITLES = {
    prehled: 'Auto-Scan',
    chyby: 'Výběr jednotky',
    ziva: 'Jednotka',
    pruvodce: 'Servisní funkce',
    historie: 'Protokoly',
    chat: 'Chat',
    nastaveni: 'Nastavení'
  };

  App.VEHICLE = {
    name: 'Škoda Octavia III (5E) · 2.0 TDI (110 kW)',
    shortName: 'Škoda Octavia III',
    chassis: '5E',
    year: 2017,
    vin: 'TMBJJ7NE4H0148293',
    mileage: '184 210 km'
  };

  App.STORAGE_KEY = 'autodiag_apple_light_v1';

  App.DEFAULT_SETTINGS = {
    adapter: 'Autocom CDP+ USB',
    port: 'COM3',
    wsc: '73430',
    interval: 500,
    pressureUnit: 'bar',
    tempUnit: 'C',
    exportFormat: 'txt',
    autoSave: true,
    soundAlert: false,
    geminiModel: 'gemini-4-hydrogen',
    safetyMode: 'read_only',
    webSearchEnabled: true
  };

  const ALLOWED_ADAPTERS = ['Autocom CDP+ USB', 'ELM327 / vLinker', 'Simulátor'];
  const ALLOWED_PORTS = ['COM3', 'COM4', 'COM5', 'Automaticky'];
  const ALLOWED_INTERVALS = [250, 500, 1000];
  const ALLOWED_PRESSURE_UNITS = ['bar', 'kPa', 'psi'];
  const ALLOWED_TEMP_UNITS = ['C', 'F'];
  const ALLOWED_EXPORT_FORMATS = ['txt', 'json'];
  const ALLOWED_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-neon'];
  const ALLOWED_SAFETY_MODES = ['read_only', 'ask'];

  const gliderObservers = new WeakMap();

  App.INITIAL_FAULTS = [
    {
      code: 'P0299',
      title: 'Nízký plnicí tlak turbodmychadla',
      sev: 'high',
      sevLabel: 'Vysoká',
      ecu: '01 · Řídicí jednotka motoru',
      occurrences: '3×',
      mileage: '184 210 km',
      ff: { rpm: 2140, waterC: 88, boostBar: 1.05, speedKmh: 76 },
      description:
        'Řídicí jednotka motoru naměřila během zátěže nižší plnicí tlak v sání, než jaký podle aktuálních otáček a polohy plynu požaduje. Motor má slabší zátah hlavně do kopce nebo při předjíždění.',
      causes: [
        'Netěsnost nebo prasklina na tlakové hadici mezi turbodmychadlem, intercoolerem a sáním.',
        'Zatuhlá regulace geometrie lopatek turbodmychadla nebo vadná podtlaková baňka.',
        'Unavený regulační ventil tlaku N75 nebo netěsné podtlakové vedení.'
      ]
    },
    {
      code: 'P0401',
      title: 'Nedostatečný průtok ventilu EGR',
      sev: 'med',
      sevLabel: 'Střední',
      ecu: '01 · Řídicí jednotka motoru',
      occurrences: '2×',
      mileage: '184 185 km',
      ff: { rpm: 1680, waterC: 86, boostBar: 1.12, speedKmh: 58 },
      description:
        'Systém zpětného vedení výfukových plynů (EGR) hlásí nižší průtok oproti očekávané hodnotě. Při nízkém plnicím tlaku a částečném zanesení ventilu může tato chyba vznikat i jako navazující důsledek problému P0299.',
      causes: [
        'Zanesený EGR ventil nebo chladič výfukových plynů karbonovými usazeninami.',
        'Únik tlaku v sacím traktu, který mění skutečný průtok vzduchu přes snímač hmotnosti vzduchu.',
        'Prasklá podtlaková hadička nebo uvolněný konektor ovládání EGR ventilu.'
      ]
    }
  ];

  App.GUIDE_STEPS = [
    {
      id: 1,
      title: 'Zkontrolovat tlakovou hadici od turba k intercooleru',
      check:
        'Prohlédnout celou cestu tlakového vedení, spoje a spony. Hledat praskliny, mastné stopy od oleje a při krátkém přidání plynu sledovat případné syčení.',
      expect: 'Hadice jsou pevné, suché, bez prasklin a spoje těsní i v zátěži.',
      tool: 'Svítilna, případně zrcátko'
    },
    {
      id: 2,
      title: 'Prověřit konektor a podtlakovou hadičku EGR ventilu',
      check:
        'Zkontrolovat zacvaknutí konektoru EGR, stav kabeláže a zda tenká podtlaková hadička není zpuchřelá, zalomená nebo sesmeknutá.',
      expect: 'Konektor čistý a pevně zajištěný, kontakty bez oxidace, hadička nepoškozená.',
      tool: 'Svítilna a čistič kontaktů'
    },
    {
      id: 3,
      title: 'Sledovat chod táhla regulace turba při nastartování',
      check:
        'Poprosit druhou osobu o nastartování motoru a sledovat plynulý pohyb táhla na baňce regulace turbodmychadla mezi dorazy.',
      expect: 'Táhlo se ihned plynule přitáhne v celém rozsahu a po vypnutí se hladce vrátí.',
      tool: 'Svítilna (lépe ve dvou osobách)'
    }
  ];

  App.CHANNEL_DEFS = [
    {
      id: 'rpm',
      name: 'Otáčky motoru',
      kind: 'raw',
      unit: 'ot./min',
      dec: 0,
      value: 820,
      normMin: 780,
      normMax: 860,
      scaleMin: 600,
      scaleMax: 1050,
      anomaly: false,
      normText: 'norma 780–860',
      seed: [
        812, 818, 824, 819, 814, 822, 828, 821,
        816, 825, 830, 823, 817, 815, 820, 826,
        822, 818, 813, 819, 824, 821, 817, 820
      ]
    },
    {
      id: 'water',
      name: 'Teplota vody',
      kind: 'temp',
      unit: '°C',
      dec: 0,
      value: 90,
      normMin: 85,
      normMax: 95,
      scaleMin: 60,
      scaleMax: 110,
      anomaly: false,
      normText: 'norma 85–95 °C',
      seed: [
        89, 89, 89, 90, 90, 90, 90, 91,
        90, 90, 90, 90, 89, 90, 90, 90,
        91, 90, 90, 90, 90, 90, 90, 90
      ]
    },
    {
      id: 'oil',
      name: 'Teplota oleje',
      kind: 'temp',
      unit: '°C',
      dec: 0,
      value: 94,
      normMin: 85,
      normMax: 105,
      scaleMin: 65,
      scaleMax: 120,
      anomaly: false,
      normText: 'norma 85–105 °C',
      seed: [
        93, 93, 93, 93, 94, 94, 94, 94,
        94, 94, 95, 95, 94, 94, 94, 94,
        95, 94, 94, 94, 94, 94, 94, 94
      ]
    },
    {
      id: 'boost',
      name: 'Plnicí tlak turba',
      kind: 'pressure',
      unit: 'bar',
      dec: 2,
      value: 1.05,
      target: 1.45,
      normMin: 1.35,
      normMax: 1.55,
      scaleMin: 0.70,
      scaleMax: 1.80,
      anomaly: true,
      normText: 'požadavek 1,45 bar',
      seed: [
        1.19, 1.18, 1.16, 1.14, 1.13, 1.15, 1.12, 1.10,
        1.09, 1.11, 1.08, 1.07, 1.06, 1.09, 1.08, 1.06,
        1.04, 1.05, 1.07, 1.06, 1.03, 1.04, 1.06, 1.05
      ]
    },
    {
      id: 'volt',
      name: 'Napětí baterie',
      kind: 'raw',
      unit: 'V',
      dec: 1,
      value: 13.8,
      normMin: 13.5,
      normMax: 14.5,
      scaleMin: 12.0,
      scaleMax: 15.2,
      anomaly: false,
      normText: 'norma 13,5–14,5 V',
      seed: [
        13.8, 13.9, 13.8, 13.8, 13.7, 13.8, 13.9, 13.8,
        13.8, 13.8, 13.7, 13.8, 13.8, 13.9, 13.8, 13.8,
        13.8, 13.7, 13.8, 13.8, 13.9, 13.8, 13.8, 13.8
      ]
    },
    {
      id: 'dpf',
      name: 'Zaplnění DPF',
      kind: 'raw',
      unit: '%',
      dec: 0,
      value: 64,
      normMin: 0,
      normMax: 80,
      scaleMin: 0,
      scaleMax: 100,
      anomaly: false,
      normText: 'regenerace při 80 %',
      seed: [
        62, 62, 62, 62, 62, 63, 63, 63,
        63, 63, 63, 63, 63, 63, 63, 64,
        64, 64, 64, 64, 64, 64, 64, 64
      ]
    }
  ];

  function cloneFaults(list) {
    return (list || []).map(function (f) {
      return {
        code: f.code,
        title: f.title,
        sev: f.sev,
        sevLabel: f.sevLabel,
        ecu: f.ecu,
        occurrences: f.occurrences,
        mileage: f.mileage,
        ff: Object.assign({}, f.ff),
        description: f.description,
        causes: f.causes.slice()
      };
    });
  }

  App.MODULES = [
    {
      id: '01',
      name: 'Motor',
      shortName: 'Motor',
      installed: true,
      categories: ['installed', 'common', 'drivetrain'],
      sw: '04L 906 026 BN',
      hw: '04L 907 309 R',
      component: 'R4 2.0l TDI H25 3812',
      coding: '01190012032405080000',
      protocol: 'UDS / EV_ECM20TDI01104L906026BN',
      faults: cloneFaults(App.INITIAL_FAULTS),
      readiness: [
        {
          name: 'EGR',
          ok: false,
          label: 'Nevyhovuje',
          note: 'Souvisí s P0401 (nedostatečný průtok).'
        },
        {
          name: 'Filtr DPF',
          ok: true,
          label: 'Vyhovuje',
          note: 'Monitor dokončen, zaplnění 64 %.'
        },
        {
          name: 'Lambda sonda',
          ok: true,
          label: 'Vyhovuje',
          note: 'Signál v běžném provozním rozsahu.'
        },
        {
          name: 'Palivový systém',
          ok: true,
          label: 'Vyhovuje',
          note: 'Tlak paliva odpovídá požadavku.'
        },
        {
          name: 'Turbodmychadlo',
          ok: false,
          label: 'Nevyhovuje',
          note: 'Souvisí s P0299 (nízký plnicí tlak).'
        },
        {
          name: 'Katalyzátor',
          ok: true,
          label: 'Vyhovuje',
          note: 'Monitor účinnosti v normě.'
        }
      ],
      outputTests: [
        {
          id: 'n75',
          name: 'Ventil regulace plnicího tlaku N75',
          detail: 'Postupné sepnutí ovládání geometrie lopatek turba',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'egr',
          name: 'Ventil EGR',
          detail: 'Kontrola chodu zpětného vedení výfukových plynů',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'fan1',
          name: 'Ventilátor chladiče 1',
          detail: 'Krátké roztočení hlavního ventilátoru chlazení',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'fpump',
          name: 'Palivové čerpadlo',
          detail: 'Sepnutí podávacího čerpadla v palivové nádrži',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'dpf-regen',
          name: 'Regenerace filtru DPF na místě',
          precondition: 'Teplota vody > 70 °C, palivo > 25 %, volnoběh',
          detail: 'Řízené vypálení sazí se zvýšenými otáčkami motoru.',
          result: 'Základní nastavení dokončeno'
        },
        {
          id: 'fuel-bleed',
          name: 'Odvzdušnění palivového okruhu',
          precondition: 'Zapnuté zapalování, napětí baterie > 12,2 V',
          detail: 'Aktivace čerpadel po výměně palivového filtru.',
          result: 'Základní nastavení dokončeno'
        },
        {
          id: 'throttle-adapt',
          name: 'Přizpůsobení škrticí klapky',
          precondition: 'Teplota vody 10–95 °C, motor vypnutý',
          detail: 'Naučení koncových dorazů regulační klapky sání.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE00021', name: 'Omezovač rychlosti', value: '250', unit: 'km/h' },
        { channel: 'IDE00271', name: 'Otáčky volnoběhu', value: '820', unit: 'ot./min' },
        { channel: 'IDE01259', name: 'Korekce vstřikovače 1', value: '0,12', unit: 'mg/zdvih' },
        { channel: 'IDE06059', name: 'Hmotnost popílku DPF', value: '38,4', unit: 'g' }
      ],
      codingBytes: [
        { index: '00', hex: '01', label: 'Trh a emisní norma EU6' },
        { index: '01', hex: '19', label: 'Manuální převodovka 6°' },
        { index: '02', hex: '00', label: 'Typ pohonu přední nápravy' },
        { index: '03', hex: '12', label: 'Tempomat a Start-Stop' }
      ],
      channels: null
    },
    {
      id: '02',
      name: 'Automatická převodovka',
      shortName: 'Převodovka',
      installed: false,
      categories: ['drivetrain'],
      sw: '—',
      hw: '—',
      component: '—',
      coding: '—',
      protocol: '—',
      faults: [],
      readiness: [],
      outputTests: [],
      basicSettings: [],
      adaptations: [],
      codingBytes: [],
      channels: []
    },
    {
      id: '03',
      name: 'ABS / Brzdy',
      shortName: 'ABS',
      installed: true,
      categories: ['installed', 'common', 'chassis'],
      sw: '5Q0 614 517 CG',
      hw: '5Q0 614 517 AH',
      component: 'ESC H62 0643',
      coding: '1A076A9124212A6F0077060641C925385624',
      protocol: 'UDS / EV_Brake1UDSContiMK100ESP',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'abs-pump',
          name: 'Zpětné čerpadlo ABS (V39)',
          detail: 'Krátký test hydraulického čerpadla ESP',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'abs-vl',
          name: 'Ventil předního levého kola',
          detail: 'Ověření spínání vstupního ventilu LP kola',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'abs-vp',
          name: 'Ventil předního pravého kola',
          detail: 'Ověření spínání vstupního ventilu PP kola',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'abs-bleed',
          name: 'Odvzdušnění brzdového systému',
          precondition: 'Vozidlo stojí, nádobka kapaliny naplněná',
          detail: 'Postupné otevření ventilů jednotky ESP.',
          result: 'Základní nastavení dokončeno'
        },
        {
          id: 'abs-pressure',
          name: 'Kalibrace snímače tlaku brzd',
          precondition: 'Brzdový pedál nesešlápnutý, rovná plocha',
          detail: 'Nastavení nulové polohy senzoru G201.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE00820', name: 'Asistent rozjezdu do kopce', value: 'Aktivní', unit: 'stav' },
        { channel: 'IDE04772', name: 'Hydraulický posilovač brzd', value: 'Střední', unit: 'úroveň' }
      ],
      codingBytes: [
        { index: '00', hex: '1A', label: 'Konfigurace karoserie kombi' },
        { index: '01', hex: '07', label: 'Přední kotouče 288 mm' },
        { index: '02', hex: '6A', label: 'Pohon předních kol' },
        { index: '03', hex: '91', label: 'Sledování tlaku v pneu' }
      ],
      channels: [
        { id: 'abs-fl', name: 'Rychlost kola LP', value: '0,0', unit: 'km/h', norm: '0 km/h (stání)' },
        { id: 'abs-fr', name: 'Rychlost kola PP', value: '0,0', unit: 'km/h', norm: '0 km/h (stání)' },
        { id: 'abs-p', name: 'Tlak v brzd. okruhu', value: '0,0', unit: 'bar', norm: '-0,5 až 1,0 bar' },
        { id: 'abs-v', name: 'Napětí jednotky ABS', value: '13,7', unit: 'V', norm: '12,0–14,8 V' }
      ]
    },
    {
      id: '08',
      name: 'Klimatizace',
      shortName: 'Klima',
      installed: true,
      categories: ['installed', 'common', 'comfort'],
      sw: '5E0 907 044 AM',
      hw: '5E0 907 044 AM',
      component: 'Climatronic H04 1801',
      coding: '0001000400011001100500000010102A',
      protocol: 'UDS / EV_ACClimaBHBVW37X',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'ac-fan',
          name: 'Ventilátor topení',
          detail: 'Postupné zvýšení otáček vnitřního dmychadla',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'ac-flap',
          name: 'Klapa recirkulace vzduchu',
          detail: 'Pohyb servomotoru mezi otevřenou a zavřenou polohou',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'ac-comp',
          name: 'Regulační ventil kompresoru N280',
          detail: 'Kontrola elektrického buzení ventilu chladiva',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'ac-flaps',
          name: 'Základní nastavení klapek klimatizace',
          precondition: 'Zapnuté zapalování, teplota interiéru > 5 °C',
          detail: 'Uložení koncových dorazů všech servomotorů.',
          result: 'Základní nastavení dokončeno'
        },
        {
          id: 'ac-init',
          name: 'První spuštění kompresoru A/C',
          precondition: 'Běžící motor, tlak chladiva > 4 bar',
          detail: 'Ochranný záběh kompresoru po doplnění okruhu.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE03071', name: 'Paměť vyhřívání sedadel', value: '10 min', unit: 'čas' },
        { channel: 'IDE04556', name: 'Automatická recirkulace', value: 'Aktivní', unit: 'stav' }
      ],
      codingBytes: [
        { index: '00', hex: '00', label: 'Dvouzónová klimatizace' },
        { index: '01', hex: '01', label: 'Vyhřívání předních sedadel' },
        { index: '02', hex: '00', label: 'Senzor kvality vzduchu' },
        { index: '03', hex: '04', label: 'Chlazení přihrádky' }
      ],
      channels: [
        { id: 'ac-evap', name: 'Teplota výparníku', value: '4,2', unit: '°C', norm: '2–12 °C' },
        { id: 'ac-press', name: 'Tlak chladiva', value: '7,4', unit: 'bar', norm: '4,0–16,0 bar' },
        { id: 'ac-out', name: 'Venkovní teplota', value: '14,5', unit: '°C', norm: 'měřená hodnota' },
        { id: 'ac-cur', name: 'Proud ventilu N280', value: '0,62', unit: 'A', norm: '0,00–0,85 A' }
      ]
    },
    {
      id: '09',
      name: 'Centrální elektrika',
      shortName: 'El. 09',
      installed: true,
      categories: ['installed', 'common', 'comfort'],
      sw: '5Q0 937 084 CG',
      hw: '5Q0 937 084 CG',
      component: 'BCM MQBAB H34 0236',
      coding: '00000000000000000000000000000000',
      protocol: 'UDS / EV_BCMMQB',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'bcm-low',
          name: 'Přední tlumená světla',
          detail: 'Krátké rozsvícení levého i pravého světlometu',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'bcm-wip',
          name: 'Stěrače čelního skla',
          detail: 'Jeden cyklus na první rychlostní stupeň',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'bcm-fog',
          name: 'Zadní mlhové světlo',
          detail: 'Ověření spínání výstupu zadní mlhovky',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'bcm-rls',
          name: 'Synchronizace dešťového a světelného čidla',
          precondition: 'Čisté čelní sklo, zapnuté zapalování',
          detail: 'Přizpůsobení citlivosti automatického svícení.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'ENG116939', name: 'Komfortní blikání', value: '3', unit: 'bliknutí' },
        { channel: 'ENG141645', name: 'Denní svícení (DRL)', value: 'Aktivní', unit: 'stav' }
      ],
      codingBytes: [
        { index: '00', hex: '00', label: 'Konfigurace osvětlení BCM' },
        { index: '01', hex: '00', label: 'Typ předních světlometů' },
        { index: '02', hex: '00', label: 'Centrální zamykání' },
        { index: '03', hex: '00', label: 'Ovládání oken komfort' }
      ],
      channels: [
        { id: 'bcm-30', name: 'Napětí svorky 30', value: '13,8', unit: 'V', norm: '12,0–14,8 V' },
        { id: 'bcm-15', name: 'Napětí svorky 15', value: '13,7', unit: 'V', norm: '12,0–14,8 V' },
        { id: 'bcm-light', name: 'Světelný senzor', value: '480', unit: 'lx', norm: 'okolní osvětlení' },
        { id: 'bcm-hood', name: 'Spínač kapoty', value: 'Zavřeno', unit: 'stav', norm: 'Zavřeno za jízdy' }
      ]
    },
    {
      id: '15',
      name: 'Airbag',
      shortName: 'Airbag',
      installed: true,
      categories: ['installed', 'common', 'chassis'],
      sw: '5Q0 959 655 AH',
      hw: '5Q0 959 655 AH',
      component: 'Airbag VW20 014 0386',
      coding: '98CCC000000000005C5400CC000800000065',
      protocol: 'UDS / EV_AirbaVW20SMEVW37X',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'ab-lamp',
          name: 'Kontrolka airbagu',
          detail: 'Krátké rozsvícení indikátoru na přístrojovém štítu',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'ab-diag',
          name: 'Diagnostický test obvodů',
          detail: 'Kontrola odporu zážehových obvodů bez aktivace',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'ab-pass',
          name: 'Kontrola spínače airbagu spolujezdce',
          precondition: 'Zapnuté zapalování, prázdné sedadlo spolujezdce',
          detail: 'Ověření správné polohy zámku deaktivace.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE03771', name: 'Airbag spolujezdce', value: 'Aktivní', unit: 'stav' },
        { channel: 'IDE04120', name: 'Upozornění na pásy', value: 'Aktivní', unit: 'stav' }
      ],
      codingBytes: [
        { index: '00', hex: '98', label: 'Čelní a boční airbagy' },
        { index: '01', hex: 'CC', label: 'Hlavové a kolenní airbagy' },
        { index: '02', hex: 'C0', label: 'Předpínače předních pásů' },
        { index: '03', hex: '00', label: 'Rezervní bajt' }
      ],
      channels: [
        { id: 'ab-r1', name: 'Odpor řidičova airbagu', value: '2,3', unit: 'Ω', norm: '1,8–3,2 Ω' },
        { id: 'ab-r2', name: 'Odpor airbagu spolujezdce', value: '2,2', unit: 'Ω', norm: '1,8–3,2 Ω' },
        { id: 'ab-crash', name: 'Záznam nehody', value: '0', unit: 'počet', norm: '0 záznamů' },
        { id: 'ab-v', name: 'Napájecí napětí', value: '13,7', unit: 'V', norm: '11,5–15,0 V' }
      ]
    },
    {
      id: '17',
      name: 'Přístrojová deska',
      shortName: 'Přístrojovka',
      installed: true,
      categories: ['installed', 'common', 'electronics'],
      sw: '5E0 920 751 D',
      hw: '5E0 920 751 D',
      component: 'KOMBI 306 6420',
      coding: '07A402082F80000801886A00100000',
      protocol: 'UDS / EV_DashBoardVDDMQBAB',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'dash-needle',
          name: 'Test ručiček budíků',
          detail: 'Plynulé protočení otáčkoměru a rychloměru',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'dash-lcd',
          name: 'Test segmentů displeje',
          detail: 'Zobrazení kontrolního vzoru na displeji MaxiDOT',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'dash-chime',
          name: 'Zvukový signál přístrojovky',
          detail: 'Krátký akustický signál varovného reproduktoru',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'dash-sri',
          name: 'Reset servisního intervalu',
          precondition: 'Zapnuté zapalování, vozidlo v klidu',
          detail: 'Obnovení odpočtu kilometrů a dnů do další výměny oleje.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE00510', name: 'Servisní interval — vzdálenost', value: '15 000', unit: 'km' },
        { channel: 'IDE00511', name: 'Servisní interval — čas', value: '365', unit: 'dní' }
      ],
      codingBytes: [
        { index: '00', hex: '07', label: 'Evropské jednotky km/h a °C' },
        { index: '01', hex: 'A4', label: 'Ukazatel řazení a paliva' },
        { index: '02', hex: '02', label: 'Displej MaxiDOT' },
        { index: '03', hex: '08', label: 'Jazyk přístrojovky čeština' }
      ],
      channels: [
        { id: 'dash-odo', name: 'Celkový nájezd', value: '184 210', unit: 'km', norm: 'tachometr' },
        { id: 'dash-fuel', name: 'Zásoba paliva', value: '31', unit: 'l', norm: '0–50 l' },
        { id: 'dash-oil-q', name: 'Kvalita oleje', value: 'Normální', unit: 'stav', norm: 'pevný interval' },
        { id: 'dash-sri-km', name: 'Do výměny oleje', value: '2 400', unit: 'km', norm: '0–15 000 km' }
      ]
    },
    {
      id: '19',
      name: 'CAN Gateway',
      shortName: 'Gateway',
      installed: true,
      categories: ['installed', 'common', 'electronics'],
      sw: '5Q0 907 530 AM',
      hw: '5Q0 907 530 F',
      component: 'GW MQB High 128 1243',
      coding: '030100040F086400EF000248080F000100010700',
      protocol: 'UDS / EV_GatewLear',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'gw-pt',
          name: 'Kontrola sběrnice pohonu',
          detail: 'Ověření spojení s 01 · Motor a 03 · ABS',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'gw-cf',
          name: 'Kontrola sběrnice komfortu',
          detail: 'Ověření spojení s 08 · Klima a 09 · El. 09',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'gw-list',
          name: 'Aktualizace seznamu jednotek',
          precondition: 'Zapnuté zapalování, bez výpadků napájení',
          detail: 'Porovnání instalovaných adres 01 až 5F na CAN.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE03256', name: 'Kapacita baterie', value: '68', unit: 'Ah' },
        { channel: 'IDE03257', name: 'Technologie baterie', value: 'AGM', unit: 'typ' }
      ],
      codingBytes: [
        { index: '00', hex: '03', label: 'Rozhraní CAN High' },
        { index: '01', hex: '01', label: 'Systém řízení baterie' },
        { index: '02', hex: '00', label: 'Asistent únavy řidiče' },
        { index: '03', hex: '04', label: 'Režimy jízdy' }
      ],
      channels: [
        { id: 'gw-v', name: 'Napětí baterie (BDM)', value: '13,8', unit: 'V', norm: '12,0–14,8 V' },
        { id: 'gw-soc', name: 'Stav nabití (SOC)', value: '82', unit: '%', norm: '60–100 %' },
        { id: 'gw-cur', name: 'Dobíjecí proud', value: '4,2', unit: 'A', norm: 'závisí na zátěži' },
        { id: 'gw-cnt', name: 'Aktivní jednotky CAN', value: '9', unit: 'ks', norm: '9 nainstalováno' }
      ]
    },
    {
      id: '44',
      name: 'Posilovač řízení',
      shortName: 'Řízení',
      installed: true,
      categories: ['installed', 'chassis'],
      sw: '5Q0 909 144 T',
      hw: '5Q0 909 144 R',
      component: 'EPS_MQB_ZFLS 127 1072',
      coding: '0103',
      protocol: 'UDS / EV_SteerAssisMQB',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'eps-stop',
          name: 'Kontrola koncových dorazů',
          detail: 'Ověření uložených hodnot levého a pravého dorazu',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'eps-trq',
          name: 'Odezva snímače momentu',
          detail: 'Kontrola nulového bodu senzoru na sloupku řízení',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'eps-g85',
          name: 'Kalibrace snímače úhlu řízení G85',
          precondition: 'Kola rovně, zapnuté zapalování',
          detail: 'Nastavení středové polohy volantu po geometrii.',
          result: 'Základní nastavení dokončeno'
        },
        {
          id: 'eps-end',
          name: 'Nastavení dorazů řízení',
          precondition: 'Běžící motor, rovný pevný povrch',
          detail: 'Uložení maximálního rejdu na obě strany.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'IDE04646', name: 'Charakteristika posilovače', value: 'Komfort', unit: 'profil' },
        { channel: 'IDE05403', name: 'Kompenzace tahu do strany', value: 'Aktivní', unit: 'stav' }
      ],
      codingBytes: [
        { index: '00', hex: '01', label: 'Levostranné řízení' },
        { index: '01', hex: '03', label: 'Volba profilu řízení' },
        { index: '02', hex: '00', label: 'Parkovací asistent bez PLA' },
        { index: '03', hex: '00', label: 'Standardní převod řízení' }
      ],
      channels: [
        { id: 'eps-ang', name: 'Úhel volantu (G85)', value: '0,0', unit: '°', norm: '±1,5° rovně' },
        { id: 'eps-trq', name: 'Moment na volantu', value: '0,1', unit: 'Nm', norm: '±0,4 Nm v klidu' },
        { id: 'eps-v', name: 'Napětí posilovače', value: '13,7', unit: 'V', norm: '12,0–14,8 V' },
        { id: 'eps-t', name: 'Teplota řídicí jednotky', value: '36', unit: '°C', norm: '0–85 °C' }
      ]
    },
    {
      id: '5F',
      name: 'Infotainment',
      shortName: 'Infotainment',
      installed: true,
      categories: ['installed', 'electronics'],
      sw: '5Q0 035 840 B',
      hw: '5Q0 035 840 B',
      component: 'MU-S-ND-ER H30 0367',
      coding: '03730101FF00000051110001000808002F0101C40120010046',
      protocol: 'UDS / EV_MUStd4CTSAT',
      faults: [],
      readiness: [],
      outputTests: [
        {
          id: 'mib-spk',
          name: 'Test předních reproduktorů',
          detail: 'Krátký zkušební tón do levého a pravého kanálu',
          result: 'Test dokončen · Odezva OK'
        },
        {
          id: 'mib-bl',
          name: 'Test podsvícení displeje',
          detail: 'Ověření regulace jasu obrazovky',
          result: 'Test dokončen · Odezva OK'
        }
      ],
      basicSettings: [
        {
          id: 'mib-reset',
          name: 'Obnovení komunikačního rozhraní',
          precondition: 'Zapnuté zapalování, nepřerušovat napájení',
          detail: 'Měkký restart multimediální jednotky bez ztráty map.',
          result: 'Základní nastavení dokončeno'
        }
      ],
      adaptations: [
        { channel: 'ENG122227', name: 'Úvodní obrazovka', value: 'Octavia', unit: 'motiv' },
        { channel: 'IDE03471', name: 'Ztlumení při couvání', value: 'Aktivní', unit: 'stav' }
      ],
      codingBytes: [
        { index: '00', hex: '03', label: 'Značka Škoda' },
        { index: '01', hex: '73', label: 'Karoserie Octavia 5E' },
        { index: '02', hex: '01', label: 'Rozšířená konektivita USB' },
        { index: '03', hex: '01', label: 'Bluetooth handsfree' }
      ],
      channels: [
        { id: 'mib-v', name: 'Napájecí napětí', value: '13,7', unit: 'V', norm: '11,5–15,0 V' },
        { id: 'mib-t', name: 'Teplota zesilovače', value: '39', unit: '°C', norm: '0–75 °C' },
        { id: 'mib-bt', name: 'Modul Bluetooth', value: 'Připraveno', unit: 'stav', norm: 'aktivní' },
        { id: 'mib-dim', name: 'Jas displeje', value: '75', unit: '%', norm: '10–100 %' }
      ]
    }
  ];

  App.INITIAL_HISTORY = [
    {
      id: 'rec-1',
      date: 'Dnes 19:45',
      vehicle: 'Škoda Octavia III (5E) · 2.0 TDI (110 kW)',
      vehicleShort: 'Škoda Octavia III',
      year: 2017,
      mileage: '184 210 km',
      adapter: 'Autocom CDP+ USB',
      port: 'COM3',
      faults: ['P0299', 'P0401'],
      boostBar: 1.05,
      dpfPct: 64,
      volt: 13.8,
      waterC: 90,
      trend:
        'Oproti měření ze 14. 12. 2026 klesl plnicí tlak z 1,18 bar na 1,05 bar a nově přibyla chyba EGR ventilu P0401. Zaplnění DPF stouplo o 3 %.'
    },
    {
      id: 'rec-2',
      date: '14. 12. 2026',
      vehicle: 'Škoda Octavia III (5E) · 2.0 TDI (110 kW)',
      vehicleShort: 'Škoda Octavia III',
      year: 2017,
      mileage: '183 890 km',
      adapter: 'Autocom CDP+ USB',
      port: 'COM3',
      faults: ['P0299'],
      boostBar: 1.18,
      dpfPct: 61,
      volt: 13.9,
      waterC: 89,
      trend:
        'První záznam poklesu plnicího tlaku po bezchybném listopadovém testu. Ventil EGR tehdy ještě nehlásil žádnou závadu.'
    },
    {
      id: 'rec-3',
      date: '28. 11. 2026',
      vehicle: 'Škoda Octavia III (5E) · 2.0 TDI (110 kW)',
      vehicleShort: 'Škoda Octavia III',
      year: 2017,
      mileage: '182 540 km',
      adapter: 'Autocom CDP+ USB',
      port: 'COM3',
      faults: [],
      boostBar: 1.44,
      dpfPct: 52,
      volt: 14.1,
      waterC: 90,
      trend:
        'Všechny naměřené hodnoty byly v normě. Tlak turba dosahoval 1,44 bar a v paměti řídicí jednotky nebyly žádné závady.'
    },
    {
      id: 'rec-4',
      date: '10. 11. 2026',
      vehicle: 'VW Golf VII · 1.6 TDI (81 kW)',
      vehicleShort: 'VW Golf VII',
      year: 2016,
      mileage: '146 320 km',
      adapter: 'ELM327 / vLinker',
      port: 'COM4',
      faults: ['P0401'],
      boostBar: 1.38,
      dpfPct: 48,
      volt: 14.0,
      waterC: 88,
      trend:
        'Samostatné měření jiného vozidla. Plnicí tlak turba byl v pořádku, zaznamenána pouze chyba nízkého průtoku EGR ventilu.'
    }
  ];

  function cloneModules(list) {
    return list.map(function (mod) {
      return {
        id: mod.id,
        name: mod.name,
        shortName: mod.shortName,
        installed: !!mod.installed,
        categories: mod.categories.slice(),
        sw: mod.sw,
        hw: mod.hw,
        component: mod.component,
        coding: mod.coding,
        protocol: mod.protocol,
        faults: cloneFaults(mod.faults),
        readiness: mod.readiness.map(function (r) { return Object.assign({}, r); }),
        outputTests: mod.outputTests.map(function (t) { return Object.assign({}, t); }),
        basicSettings: mod.basicSettings.map(function (b) { return Object.assign({}, b); }),
        adaptations: mod.adaptations.map(function (a) { return Object.assign({}, a); }),
        codingBytes: mod.codingBytes.map(function (c) { return Object.assign({}, c); }),
        channels: mod.channels ? mod.channels.map(function (ch) { return Object.assign({}, ch); }) : null
      };
    });
  }

  function cloneHistory(list) {
    return list.map(function (rec) {
      return Object.assign({}, rec, { faults: rec.faults.slice() });
    });
  }

  function createChannels() {
    return App.CHANNEL_DEFS.map(function (def) {
      const history = def.seed.slice();
      return {
        id: def.id,
        name: def.name,
        kind: def.kind,
        unit: def.unit,
        dec: def.dec,
        value: def.value,
        target: def.target,
        normMin: def.normMin,
        normMax: def.normMax,
        scaleMin: def.scaleMin,
        scaleMax: def.scaleMax,
        anomaly: def.anomaly,
        normText: def.normText,
        history: history,
        min: Math.min.apply(null, history),
        max: Math.max.apply(null, history)
      };
    });
  }

  function sanitizeWsc(val) {
    const clean = String(val == null ? '' : val).replace(/\D/g, '').slice(0, 5);
    return clean.length === 5 ? clean : App.DEFAULT_SETTINGS.wsc;
  }

  function loadSettings() {
    const fallback = Object.assign({}, App.DEFAULT_SETTINGS);
    try {
      if (typeof window.localStorage === 'undefined') return fallback;
      const raw = window.localStorage.getItem(App.STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return fallback;

      const intervalNum = Number(parsed.interval);
      return {
        adapter: ALLOWED_ADAPTERS.indexOf(parsed.adapter) !== -1 ? parsed.adapter : fallback.adapter,
        port: ALLOWED_PORTS.indexOf(parsed.port) !== -1 ? parsed.port : fallback.port,
        wsc: parsed.wsc ? sanitizeWsc(parsed.wsc) : fallback.wsc,
        interval: ALLOWED_INTERVALS.indexOf(intervalNum) !== -1 ? intervalNum : fallback.interval,
        pressureUnit:
          ALLOWED_PRESSURE_UNITS.indexOf(parsed.pressureUnit) !== -1
            ? parsed.pressureUnit
            : fallback.pressureUnit,
        tempUnit: ALLOWED_TEMP_UNITS.indexOf(parsed.tempUnit) !== -1 ? parsed.tempUnit : fallback.tempUnit,
        exportFormat:
          ALLOWED_EXPORT_FORMATS.indexOf(parsed.exportFormat) !== -1
            ? parsed.exportFormat
            : fallback.exportFormat,
        autoSave: typeof parsed.autoSave === 'boolean' ? parsed.autoSave : fallback.autoSave,
        soundAlert: typeof parsed.soundAlert === 'boolean' ? parsed.soundAlert : fallback.soundAlert,
        geminiModel:
          ALLOWED_GEMINI_MODELS.indexOf(parsed.geminiModel) !== -1
            ? parsed.geminiModel
            : fallback.geminiModel,
        safetyMode:
          ALLOWED_SAFETY_MODES.indexOf(parsed.safetyMode) !== -1
            ? parsed.safetyMode
            : fallback.safetyMode,
        webSearchEnabled:
          typeof parsed.webSearchEnabled === 'boolean'
            ? parsed.webSearchEnabled
            : fallback.webSearchEnabled
      };
    } catch (_) {
      return fallback;
    }
  }

  const initialModules = cloneModules(App.MODULES);
  const engineMod = initialModules[0];

  App.state = {
    view: 'prehled',
    settings: loadSettings(),
    modules: initialModules,
    activeModuleId: '01',
    controllerTab: '02',
    selectCategory: 'installed',
    autoScanSelectedId: '01',
    autoScanRunning: false,
    autoScanDoneCount: 9,
    sriPreset: 'fixed',
    sriRemainingKm: 2400,
    sriRemainingDays: 42,
    epbOpen: false,
    batteryTech: 'AGM',
    batteryAh: '68',
    batteryBrand: 'Varta',
    faults: engineMod.faults,
    faultFilter: 'all',
    selectedFaultCode: 'P0299',
    selectedChannelId: 'boost',
    channels: createChannels(),
    liveRunning: true,
    checkedSteps: { 1: false, 2: false, 3: false },
    qa: [
      {
        q: 'Proč se objevují chyby P0299 a P0401 najednou?',
        aKey: 'initial',
        time: '19:46'
      }
    ],
    chatMessages: [],
    historyRecords: cloneHistory(App.INITIAL_HISTORY),
    selectedHistoryId: 'rec-1',
    historyQuery: '',
    exportTarget: 'current',
    isScanning: false,
    connCheckText: 'Kontrola komunikace zatím neproběhla.',
    connCheckOk: false,
    geminiKeySaved: false,
    geminiKeyMasked: '',
    availablePorts: [],
    ftdiDriverHint: '',
    pendingAction: null
  };

  App.getModule = function (id) {
    const key = String(id == null ? '' : id).trim().toUpperCase();
    return (
      App.state.modules.find(function (m) {
        return m.id.toUpperCase() === key;
      }) || null
    );
  };

  App.getActiveModule = function () {
    return App.getModule(App.state.activeModuleId) || App.getModule('01');
  };

  App.getInstalledModules = function () {
    return App.state.modules.filter(function (m) {
      return !!m.installed;
    });
  };

  App.getTotalFaultCount = function () {
    return App.getInstalledModules().reduce(function (sum, mod) {
      return sum + (mod.faults ? mod.faults.length : 0);
    }, 0);
  };

  App.clearModuleFaults = function (id) {
    const mod = App.getModule(id || App.state.activeModuleId);
    if (!mod || !mod.installed) return 0;
    const removed = mod.faults.length;
    mod.faults.length = 0;
    if (mod.id === '01') {
      App.state.faults = mod.faults;
      App.state.selectedFaultCode = null;
    }
    return removed;
  };

  App.clearAllFaults = function () {
    let removed = 0;
    App.getInstalledModules().forEach(function (mod) {
      removed += mod.faults.length;
      mod.faults.length = 0;
    });
    const m01 = App.getModule('01');
    if (m01) App.state.faults = m01.faults;
    App.state.selectedFaultCode = null;
    return removed;
  };

  App.restoreInitialFaults = function () {
    App.getInstalledModules().forEach(function (mod) {
      if (mod.id === '01') {
        const fresh = cloneFaults(App.INITIAL_FAULTS);
        mod.faults.splice.apply(mod.faults, [0, mod.faults.length].concat(fresh));
        App.state.faults = mod.faults;
      } else {
        mod.faults.length = 0;
      }
    });
    App.state.selectedFaultCode = 'P0299';
  };

  App.cloneInitialFaults = function () {
    return cloneFaults(App.INITIAL_FAULTS);
  };

  App.saveSettings = function () {
    try {
      if (typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem(App.STORAGE_KEY, JSON.stringify(App.state.settings));
      }
    } catch (_) {
      // Ignore storage quota or sandbox restrictions
    }
    if (App.bridge && typeof App.bridge.saveSettings === 'function') {
      App.bridge.saveSettings(App.state.settings).catch(function () {});
    }
  };

  App.resetSettings = function () {
    App.state.settings = Object.assign({}, App.DEFAULT_SETTINGS);
    App.state.connCheckText = 'Kontrola komunikace zatím neproběhla.';
    App.state.connCheckOk = false;
    App.saveSettings();
  };

  /* ------------------------------------------------------------------------
     Persistent Gliding Spring Selection Helpers
     ------------------------------------------------------------------------ */

  function ensureGliderEl(containerEl, className) {
    let el = containerEl.querySelector(':scope > .' + className);
    if (!el) {
      el = document.createElement('span');
      el.className = className;
      el.setAttribute('aria-hidden', 'true');
      containerEl.insertBefore(el, containerEl.firstChild);
    }
    return el;
  }

  App.syncHorizontalGlider = function (containerEl, activeEl, immediate) {
    if (!containerEl) return null;
    const thumb = ensureGliderEl(containerEl, 'glider-thumb');
    if (!activeEl || activeEl.offsetWidth === 0 || !containerEl.contains(activeEl)) {
      thumb.style.opacity = '0';
      thumb.dataset.ready = '0';
      return thumb;
    }

    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    const shouldSnap = !!immediate || thumb.dataset.ready !== '1';

    if (shouldSnap) {
      thumb.style.transition = 'none';
      thumb.style.transform = 'translate3d(' + left + 'px, 0, 0)';
      thumb.style.width = width + 'px';
      thumb.style.opacity = '1';
      thumb.getBoundingClientRect();
      thumb.style.transition = '';
    } else {
      thumb.style.transform = 'translate3d(' + left + 'px, 0, 0)';
      thumb.style.width = width + 'px';
      thumb.style.opacity = '1';
    }
    thumb.dataset.ready = '1';
    return thumb;
  };

  App.syncVerticalGlider = function (containerEl, activeEl, immediate) {
    if (!containerEl) return null;
    const glider = ensureGliderEl(containerEl, 'list-glider');
    if (!activeEl || activeEl.offsetHeight === 0 || !containerEl.contains(activeEl)) {
      glider.style.opacity = '0';
      glider.dataset.ready = '0';
      return glider;
    }

    const top = activeEl.offsetTop;
    const height = activeEl.offsetHeight;
    const shouldSnap = !!immediate || glider.dataset.ready !== '1';

    if (shouldSnap) {
      glider.style.transition = 'none';
      glider.style.transform = 'translate3d(0, ' + top + 'px, 0)';
      glider.style.height = height + 'px';
      glider.style.opacity = '1';
      glider.getBoundingClientRect();
      glider.style.transition = '';
    } else {
      glider.style.transform = 'translate3d(0, ' + top + 'px, 0)';
      glider.style.height = height + 'px';
      glider.style.opacity = '1';
    }
    glider.dataset.ready = '1';
    return glider;
  };

  App.observeGlider = function (containerEl, getActiveEl, axis) {
    if (!containerEl || typeof getActiveEl !== 'function') return;
    if (typeof window.ResizeObserver !== 'function') return;

    const existing = gliderObservers.get(containerEl);
    if (existing) {
      existing.getActiveEl = getActiveEl;
      existing.axis = axis === 'y' ? 'y' : 'x';
      return;
    }

    const entry = {
      getActiveEl: getActiveEl,
      axis: axis === 'y' ? 'y' : 'x',
      observer: null
    };

    const observer = new window.ResizeObserver(function () {
      const target = entry.getActiveEl();
      if (entry.axis === 'y') {
        App.syncVerticalGlider(containerEl, target, true);
      } else {
        App.syncHorizontalGlider(containerEl, target, true);
      }
    });

    entry.observer = observer;
    gliderObservers.set(containerEl, entry);
    observer.observe(containerEl);
  };

  /* ------------------------------------------------------------------------
     Number Formatting & Unit Conversion
     ------------------------------------------------------------------------ */

  App.fmtNum = function (val, dec) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '—';
    const d = typeof dec === 'number' ? dec : 0;
    const normalized = Math.abs(n) < 1e-9 ? 0 : n;
    return normalized.toFixed(d).replace('.', ',');
  };

  App.convertPressure = function (barVal) {
    const unit = App.state.settings.pressureUnit;
    const bar = Number(barVal);
    if (unit === 'kPa') {
      const num = bar * 100;
      return { num: num, text: App.fmtNum(num, 0) + ' kPa', unit: 'kPa', dec: 0 };
    }
    if (unit === 'psi') {
      const num = bar * 14.5038;
      return { num: num, text: App.fmtNum(num, 1) + ' psi', unit: 'psi', dec: 1 };
    }
    return { num: bar, text: App.fmtNum(bar, 2) + ' bar', unit: 'bar', dec: 2 };
  };

  App.convertTemp = function (cVal) {
    const c = Number(cVal);
    if (App.state.settings.tempUnit === 'F') {
      const num = (c * 9) / 5 + 32;
      return { num: num, text: App.fmtNum(num, 0) + ' °F', unit: '°F', dec: 0 };
    }
    return { num: c, text: App.fmtNum(c, 0) + ' °C', unit: '°C', dec: 0 };
  };

  App.formatChannelNumber = function (ch, val) {
    const v = val === undefined ? ch.value : val;
    if (ch.kind === 'pressure') {
      const p = App.convertPressure(v);
      return App.fmtNum(p.num, p.dec);
    }
    if (ch.kind === 'temp') {
      const t = App.convertTemp(v);
      return App.fmtNum(t.num, t.dec);
    }
    return App.fmtNum(v, ch.dec);
  };

  App.formatChannelValue = function (ch, val) {
    const v = val === undefined ? ch.value : val;
    if (ch.kind === 'pressure') return App.convertPressure(v).text;
    if (ch.kind === 'temp') return App.convertTemp(v).text;
    return App.fmtNum(v, ch.dec) + ' ' + ch.unit;
  };

  App.formatChannelNorm = function (ch) {
    if (ch.id === 'boost') {
      return 'požadavek ' + App.convertPressure(ch.target).text;
    }
    if (ch.id === 'rpm') {
      return 'norma ' + App.fmtNum(ch.normMin, 0) + '–' + App.fmtNum(ch.normMax, 0);
    }
    if (ch.id === 'water' || ch.id === 'oil') {
      const lo = App.convertTemp(ch.normMin);
      const hi = App.convertTemp(ch.normMax);
      return 'norma ' + App.fmtNum(lo.num, 0) + '–' + App.fmtNum(hi.num, 0) + ' ' + hi.unit;
    }
    if (ch.id === 'volt') {
      return 'norma ' + App.fmtNum(ch.normMin, 1) + '–' + App.fmtNum(ch.normMax, 1) + ' V';
    }
    if (ch.id === 'dpf') {
      return 'regenerace při 80 %';
    }
    return ch.normText || '';
  };

  function clampPct(v) {
    return Math.max(0, Math.min(100, v));
  }

  function pctInScale(val, ch) {
    const span = ch.scaleMax - ch.scaleMin;
    if (!Number.isFinite(span) || span <= 0) return 50;
    return clampPct(((val - ch.scaleMin) / span) * 100);
  }

  App.calcMarkerPct = function (ch) {
    const raw = pctInScale(ch.value, ch);
    return Math.max(3, Math.min(97, raw));
  };

  function findChannel(id) {
    return App.state.channels.find(function (c) {
      return c.id === id;
    });
  }

  App.getSummaryText = function () {
    const boost = findChannel('boost');
    const cur = App.convertPressure(boost ? boost.value : 1.05).text;
    const tgt = App.convertPressure(boost ? boost.target : 1.45).text;
    const codes = App.state.faults.map(function (f) {
      return f.code;
    });

    if (codes.length === 0) {
      return (
        'V paměti závad nejsou aktuálně žádné aktivní chyby. Plnicí tlak turba je nyní ' +
        cur +
        ' při požadavku ' +
        tgt +
        '. Kroky níže můžete využít pro preventivní kontrolu.'
      );
    }

    const hasP0299 = codes.indexOf('P0299') !== -1;
    const hasP0401 = codes.indexOf('P0401') !== -1;

    if (hasP0299 && hasP0401) {
      return (
        'Plnicí tlak turba (' +
        cur +
        ') nedosahuje požadovaných ' +
        tgt +
        ', což vysvětluje chybu P0299 i navazující chybu EGR (P0401). S autem lze klidně dojet, vyhněte se ale prudkému zrychlování.'
      );
    }
    if (hasP0299) {
      return (
        'Plnicí tlak turba (' +
        cur +
        ') nedosahuje požadovaných ' +
        tgt +
        ', což odpovídá chybě P0299. S autem lze klidně dojet, vyhněte se ale prudkému zrychlování.'
      );
    }
    if (hasP0401) {
      return (
        'Aktuální záznam obsahuje chybu ventilu EGR (P0401). Plnicí tlak turba je ' +
        cur +
        ' (požadavek ' +
        tgt +
        '). Doporučujeme prověřit konektor a podtlakovou hadičku EGR.'
      );
    }
    return (
      'V paměti závad jsou záznamy: ' +
      codes.join(', ') +
      '. Plnicí tlak turba je aktuálně ' +
      cur +
      ' (požadavek ' +
      tgt +
      ').'
    );
  };

  function getBoostStrings() {
    const boost = findChannel('boost');
    return {
      cur: App.convertPressure(boost ? boost.value : 1.05).text,
      tgt: App.convertPressure(boost ? boost.target : 1.45).text
    };
  }

  const QA_BUILDERS = {
    initial: function () {
      const b = getBoostStrings();
      return (
        'Když turbo nedodá požadovaný tlak (' +
        b.cur +
        ' místo ' +
        b.tgt +
        '), mění se průtok vzduchu sacím traktem i poměr zpětných plynů. Proto řídicí jednotka často uloží P0299 a spolu s ní i P0401. Vyplatí se začít kontrolou tlakových hadic a spojů od turba k intercooleru.'
      );
    },
    dojeti: function () {
      return 'Ano, s autem lze klidně dojet do dílny nebo domů. Jeďte plynule, vyhněte se prudkému zrychlování, vysokým otáčkám a jízdě pod plným plynem do kopce. Pokud by se rozblikala kontrolka motoru nebo klesl výkon úplně, raději zastavte.';
    },
    cena: function () {
      return 'Záleží na skutečné příčině. Prasklá tlaková hadice nebo spona vyjde většinou na 800 až 2 500 Kč včetně práce. Výměna podtlakové hadičky či vyčištění EGR ventilu se obvykle pohybuje mezi 1 500 a 4 500 Kč. Samotná regulace nebo repas turbodmychadla už bývá výrazně dražší, proto se vždy začíná kontrolou těsnosti.';
    },
    cukani: function () {
      const b = getBoostStrings();
      return (
        'Cukání nebo slabší tah při akceleraci s těmito chybami souvisí přímo. Motor při plnicím tlaku ' +
        b.cur +
        ' (místo ' +
        b.tgt +
        ') nemá dostatek vzduchu a při současně přivřeném či váznoucím EGR ventilu může v nízkých až středních otáčkách znatelně polevit.'
      );
    },
    turbo: function () {
      const b = getBoostStrings();
      return (
        'Chyba P0299 znamená nízký plnicí tlak turbodmychadla. Momentálně měříme ' +
        b.cur +
        ' při požadavku ' +
        b.tgt +
        '. Nejčastějším důvodem je prasklá hadice k intercooleru, uvolněná spona, únik podtlaku na ovládání nebo zatuhlé táhlo regulace geometrie lopatek.'
      );
    },
    egr: function () {
      return 'Chyba P0401 hlásí nedostatečný průtok spalin přes ventil EGR. Může být zanesený sazemi, mít špatný kontakt na konektoru nebo prasklou podtlakovou hadičku. Zároveň se ale umí objevit i kvůli úniku tlaku v sání při chybě P0299, takže zkontrolujte obojí postupně.';
    },
    dpf: function () {
      const dpf = findChannel('dpf');
      const val = dpf ? App.fmtNum(dpf.value, 0) : '64';
      return (
        'Aktuální zaplnění filtru pevných částic (DPF) je ' +
        val +
        ' %, přičemž automatická regenerace se spouští zhruba kolem 80 %. Tento údaj je zatím v pořádku. Při aktivních chybách motoru však jednotka někdy regeneraci odkládá, proto je dobré problém s tlakem turba vyřešit dřív.'
      );
    },
    baterie: function () {
      const volt = findChannel('volt');
      const val = volt ? App.fmtNum(volt.value, 1) : '13,8';
      return (
        'Napětí baterie při běžícím motoru je ' +
        val +
        ' V, což spadá do běžného rozsahu 13,5–14,5 V. Dobíjení tedy pracuje správně a s chybami P0299 ani P0401 baterie nesouvisí.'
      );
    },
    fallback: function () {
      const count = App.state.faults.length;
      const b = getBoostStrings();
      const faultNote =
        count === 0
          ? 'V paměti závad teď nejsou žádné aktivní chyby'
          : count === 1
            ? 'V paměti je aktuálně 1 chyba (' + App.state.faults[0].code + ')'
            : 'V paměti jsou aktuálně ' +
              count +
              ' chyby (' +
              App.state.faults
                .map(function (f) {
                  return f.code;
                })
                .join(', ') +
              ')';
      return (
        faultNote +
        ' a plnicí tlak turba ukazuje ' +
        b.cur +
        ' při požadavku ' +
        b.tgt +
        '. Můžete se konkrétně zeptat na dojetí, orientační cenu opravy, cukání motoru, turbo (P0299), EGR (P0401), filtr DPF nebo baterii.'
      );
    }
  };

  App.buildQaAnswer = function (entry) {
    if (!entry) return QA_BUILDERS.fallback();
    if (typeof entry === 'string') {
      return QA_BUILDERS[entry] ? QA_BUILDERS[entry]() : entry;
    }
    if (entry.aKey && QA_BUILDERS[entry.aKey]) {
      return QA_BUILDERS[entry.aKey]();
    }
    if (typeof entry.a === 'string' && QA_BUILDERS[entry.a]) {
      return QA_BUILDERS[entry.a]();
    }
    if (typeof entry.a === 'string' && entry.a.trim()) return entry.a;
    if (typeof entry.text === 'string' && entry.text.trim()) return entry.text;
    return QA_BUILDERS.fallback();
  };

  App.generateReply = function (question) {
    const q = String(question || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    if (/(dojet|jezdit|pokracovat|domu|dalk|bezpec|muzu jet|djet)/.test(q)) {
      return 'dojeti';
    }
    if (/(cena|stoj|kolik|drah|oprav|kc|korun|peniz|rozpocet)/.test(q)) {
      return 'cena';
    }
    if (/(cuk|skub|vykon|tahne|netahne|kour|ducha|zrychl|kopec|nouz)/.test(q)) {
      return 'cukani';
    }
    if (/(p0299|turbo|plnic|tlak|hadic|intercool|regulac|n75|lopatk)/.test(q)) {
      return 'turbo';
    }
    if (/(p0401|egr|prutok|ventil|podtlak|karbon|spalin)/.test(q)) {
      return 'egr';
    }
    if (/(dpf|filtr|saz|regenerac|vyfuk)/.test(q)) {
      return 'dpf';
    }
    if (/(bater|napet|alternat|volt|dobij|akumul)/.test(q)) {
      return 'baterie';
    }
    return 'fallback';
  };

  App.nowTimeStr = function () {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  };

  App.escapeHtml = function (str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  App.maybeBeep = function () {
    if (!App.state.settings.soundAlert) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(740, ctx.currentTime);
      gain.gain.setValueAtTime(0.06, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
      osc.onended = function () {
        if (typeof ctx.close === 'function') ctx.close().catch(function () {});
      };
    } catch (_) {
      // Ignore audio restrictions in headless or muted browsers
    }
  };

  App.buildAutoScanText = function () {
    const v = App.VEHICLE;
    const s = App.state.settings;
    const doneSteps = App.GUIDE_STEPS.filter(function (step) {
      return !!App.state.checkedSteps[step.id];
    }).map(function (step) {
      return step.id + '. ' + step.title;
    });

    const header = [
      'AUTODIAG — PROTOKOL AUTO-SCAN (VCDS)',
      '====================================',
      'Datum:        Dnes ' + App.nowTimeStr(),
      'VIN:          ' + v.vin,
      'Podvozek:     ' + v.chassis + ' (' + v.shortName + ', ' + v.year + ')',
      'Vozidlo:      ' + v.name,
      'Nájezd:       ' + v.mileage,
      'WSC:          ' + (s.wsc || '73430'),
      'Rozhraní:     ' + s.adapter + ' (' + s.port + ')',
      '',
      'SEZNAM ŘÍDICÍCH JEDNOTEK (01–5F)',
      '-------------------------------'
    ];

    const tableRows = App.state.modules.map(function (mod) {
      const addr = mod.id + '-' + mod.name;
      const padded = addr + ' '.repeat(Math.max(2, 28 - addr.length));
      if (!mod.installed) return padded + 'Nenainstalováno';
      if (mod.faults.length > 0) {
        return padded + 'Chyby ' + mod.faults.length + ' (' + mod.sw + ')';
      }
      return padded + 'OK 0000 (' + mod.sw + ')';
    });

    const detailBlocks = [];
    App.getInstalledModules().forEach(function (mod) {
      if (mod.faults.length === 0 && mod.id !== '01') return;
      detailBlocks.push('');
      detailBlocks.push('-------------------------------------------------------------------------------');
      detailBlocks.push('Adresa ' + mod.id + ': ' + mod.name + '  (' + mod.sw + ')');
      detailBlocks.push('   SW: ' + mod.sw + '    HW: ' + mod.hw);
      detailBlocks.push('   Díl: ' + mod.component);
      detailBlocks.push('   Kódování: ' + mod.coding + '    WSC: ' + (s.wsc || '73430'));
      detailBlocks.push('   Protokol: ' + mod.protocol);
      if (mod.faults.length === 0) {
        detailBlocks.push('   0000 — Nebyla nalezena žádná závada.');
      } else {
        detailBlocks.push('   Nalezeny chyby: ' + mod.faults.length);
        mod.faults.forEach(function (f) {
          detailBlocks.push('   ' + f.code + ' — ' + f.title + ' [' + f.sevLabel + ']');
          detailBlocks.push('      Výskyt: ' + f.occurrences + ' | Nájezd: ' + f.mileage);
          if (f.ff) {
            detailBlocks.push(
              '      Freeze Frame: ' +
                f.ff.rpm +
                ' ot./min | ' +
                App.convertTemp(f.ff.waterC).text +
                ' | ' +
                App.convertPressure(f.ff.boostBar).text +
                ' | ' +
                f.ff.speedKmh +
                ' km/h'
            );
          }
        });
      }
    });

    const liveLines = App.state.channels.map(function (ch) {
      return (
        '- ' +
        ch.name +
        ': ' +
        App.formatChannelValue(ch) +
        ' (' +
        App.formatChannelNorm(ch) +
        (ch.anomaly ? ' · mimo normu' : '') +
        ')'
      );
    });

    return header
      .concat(tableRows)
      .concat(detailBlocks)
      .concat(['', 'MĚŘENÉ HODNOTY (01 · MOTOR)', '---------------------------'])
      .concat(liveLines)
      .concat([
        '',
        'SHRNUTÍ',
        '-------',
        App.getSummaryText(),
        'Hotové kroky: ' + (doneSteps.length ? doneSteps.join('; ') : 'zatím žádné'),
        'Konec protokolu Auto-Scan.'
      ])
      .join('\n');
  };

  App.buildExportContent = function (recordId) {
    const fmt = App.state.settings.exportFormat === 'json' ? 'json' : 'txt';
    const isCurrent = !recordId || recordId === 'current';
    const rec = isCurrent
      ? null
      : App.state.historyRecords.find(function (r) {
          return r.id === recordId;
        });

    if (rec) {
      const boostText = App.convertPressure(rec.boostBar).text;
      const waterText = App.convertTemp(rec.waterC).text;
      const voltText = App.fmtNum(rec.volt, 1) + ' V';
      const dpfText = App.fmtNum(rec.dpfPct, 0) + ' %';
      const wsc = App.state.settings.wsc || '73430';

      if (fmt === 'json') {
        return {
          ext: 'json',
          mime: 'application/json;charset=utf-8',
          text: JSON.stringify(
            {
              app: 'Autodiag',
              type: 'history-protocol',
              id: rec.id,
              date: rec.date,
              vehicle: rec.vehicle,
              chassis: rec.vehicleShort === 'Škoda Octavia III' ? '5E' : '5G',
              year: rec.year,
              mileage: rec.mileage,
              wsc: wsc,
              adapter: rec.adapter,
              port: rec.port,
              faults: rec.faults.slice(),
              values: {
                boost: boostText,
                dpf: dpfText,
                battery: voltText,
                waterTemp: waterText
              },
              comparison: rec.trend
            },
            null,
            2
          )
        };
      }

      const lines = [
        'AUTODIAG — ULOŽENÝ PROTOKOL (VCDS)',
        '==================================',
        'Datum:        ' + rec.date,
        'Vozidlo:      ' + rec.vehicle + ' (' + rec.year + ')',
        'Nájezd:       ' + rec.mileage,
        'WSC:          ' + wsc,
        'Rozhraní:     ' + rec.adapter + ' (' + rec.port + ')',
        '',
        'ZAZNAMENANÉ CHYBY',
        '-----------------',
        rec.faults.length ? rec.faults.join(', ') : '0000 — Bez aktivních závad v paměti',
        '',
        'KLÍČOVÉ HODNOTY',
        '---------------',
        'Plnicí tlak turba: ' + boostText,
        'Zaplnění DPF:      ' + dpfText,
        'Napětí baterie:    ' + voltText,
        'Teplota vody:      ' + waterText,
        '',
        'POROVNÁNÍ',
        '---------',
        rec.trend
      ];
      return {
        ext: 'txt',
        mime: 'text/plain;charset=utf-8',
        text: lines.join('\n')
      };
    }

    const doneSteps = App.GUIDE_STEPS.filter(function (s) {
      return !!App.state.checkedSteps[s.id];
    }).map(function (s) {
      return s.id + '. ' + s.title;
    });

    if (fmt === 'json') {
      return {
        ext: 'json',
        mime: 'application/json;charset=utf-8',
        text: JSON.stringify(
          {
            app: 'Autodiag',
            type: 'auto-scan',
            date: 'Dnes ' + App.nowTimeStr(),
            vin: App.VEHICLE.vin,
            chassis: App.VEHICLE.chassis,
            vehicle: App.VEHICLE.name,
            year: App.VEHICLE.year,
            mileage: App.VEHICLE.mileage,
            wsc: App.state.settings.wsc || '73430',
            adapter: App.state.settings.adapter,
            port: App.state.settings.port,
            units: {
              pressure: App.state.settings.pressureUnit,
              temperature: App.state.settings.tempUnit === 'F' ? '°F' : '°C'
            },
            modules: App.state.modules.map(function (mod) {
              return {
                id: mod.id,
                name: mod.name,
                installed: mod.installed,
                sw: mod.sw,
                hw: mod.hw,
                coding: mod.coding,
                faultCount: mod.faults.length,
                faults: mod.faults.map(function (f) { return f.code; })
              };
            }),
            faults: App.state.faults.map(function (f) {
              return {
                code: f.code,
                title: f.title,
                severity: f.sevLabel,
                ecu: f.ecu,
                occurrences: f.occurrences,
                mileage: f.mileage
              };
            }),
            channels: App.state.channels.map(function (ch) {
              return {
                id: ch.id,
                name: ch.name,
                value: App.formatChannelValue(ch),
                reference: App.formatChannelNorm(ch),
                anomaly: !!ch.anomaly
              };
            }),
            summary: App.getSummaryText(),
            completedSteps: doneSteps
          },
          null,
          2
        )
      };
    }

    return {
      ext: 'txt',
      mime: 'text/plain;charset=utf-8',
      text: App.buildAutoScanText()
    };
  };

  App.renderCheckSvg = function () {
    return (
      '<svg class="check-svg" viewBox="0 0 14 14" width="14" height="14" fill="none" aria-hidden="true">' +
      '<path d="M2.5 7.4L5.6 10.5L11.5 3.7" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round" pathLength="1"></path>' +
      '</svg>'
    );
  };

  App.renderGaugeRowsHtml = function (selectedId, markSelected) {
    return App.state.channels
      .map(function (ch) {
        const isSelected = !!markSelected && selectedId === ch.id;
        const markerPct = App.calcMarkerPct(ch);
        const normLabel = App.formatChannelNorm(ch) + (ch.anomaly ? ' · mimo normu' : '');

        let zoneHtml = '';
        if (typeof ch.normMin === 'number' && typeof ch.normMax === 'number' && !ch.anomaly) {
          const zStart = pctInScale(ch.normMin, ch);
          const zEnd = pctInScale(ch.normMax, ch);
          const zWidth = Math.max(0, zEnd - zStart);
          zoneHtml =
            '<span class="track-zone" style="left:' +
            zStart.toFixed(1) +
            '%;width:' +
            zWidth.toFixed(1) +
            '%"></span>';
        }

        let targetHtml = '';
        if (typeof ch.target === 'number') {
          const tPct = pctInScale(ch.target, ch);
          targetHtml =
            '<span class="track-target" style="left:' + tPct.toFixed(1) + '%"></span>';
        }

        const cls =
          'gauge-row' +
          (ch.anomaly ? ' anomaly' : '') +
          (isSelected ? ' selected' : '');
        const pressedAttr = markSelected
          ? ' aria-pressed="' + (isSelected ? 'true' : 'false') + '"'
          : '';

        return (
          '<button type="button" class="' +
          cls +
          '" data-channel="' +
          App.escapeHtml(ch.id) +
          '"' +
          pressedAttr +
          '>' +
          '<span class="g-info">' +
          '<span class="g-name">' +
          App.escapeHtml(ch.name) +
          '</span>' +
          '<span class="g-norm">' +
          App.escapeHtml(normLabel) +
          '</span>' +
          '</span>' +
          '<span class="track" aria-hidden="true">' +
          zoneHtml +
          targetHtml +
          '<span class="track-marker' +
          (ch.anomaly ? ' bad' : '') +
          '" style="left:' +
          markerPct.toFixed(1) +
          '%"></span>' +
          '</span>' +
          '<span class="g-val mono">' +
          App.escapeHtml(App.formatChannelValue(ch)) +
          '</span>' +
          '</button>'
        );
      })
      .join('');
  };
})();

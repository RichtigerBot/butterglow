// Settings: a sheet on the right with tabs, cards and a search over all settings. It is built from descriptions that
// visualizers and effects bring along themselves:
//   { id, label, type: 'range' | 'toggle' | 'select' | 'color', default, min, max, step, unit, options: [{ value, label }] }
// `label` and `hint` are translation keys (see i18n/) or functions returning the text.
// Where a setting is shown: `tab` and `card` of the field, else those of its section (visualizer fields: Picture tab,
// Visualizer card). Further optional field properties:
//   hint       a short explanation below the setting
//   advanced   only under "More settings" at the end of the card
//   when       (settings of the section) → false greys the row out, e.g. while auto-switching is off
//   display    'segmented' or 'select' overrides the automatic choice for selects
//   swatches   colours offered by a 'color' field
import { getLanguagePreference, onLanguageChange, setLanguage, t } from '../i18n/i18n.js';

const STORAGE_KEY = 'hud';
const SAVE_DELAY_MS = 300;

// Line icons, 16 × 16, drawn with the text colour.
const TABS = [
  { id: 'picture', icon: '<rect x="2" y="3" width="12" height="10" rx="2"/><circle cx="6" cy="6.5" r="1.200"/><path d="M2.500 11.500l3.500-3 2.500 2 2-1.500 3 2.500"/>' },
  { id: 'switching', icon: '<path d="M2.500 5.500h10l-2.500-2.500M13.500 10.500h-10l2.500 2.500"/>' },
  { id: 'water', icon: '<path d="M1.500 10c1.500 0 1.500-1 3.200-1s1.700 1 3.300 1 1.700-1 3.300-1 1.700 1 3.200 1M1.500 13.500c1.500 0 1.500-1 3.200-1s1.700 1 3.300 1 1.700-1 3.300-1 1.700 1 3.200 1M8 1.800S5.600 4.500 5.600 6A2.400 2.400 0 0 0 10.400 6C10.400 4.500 8 1.800 8 1.800z"/>' },
  { id: 'sound', icon: '<path d="M2.500 6.200v3.600H5L8.500 12.500v-9L5 6.200zM11 5.600a3.200 3.200 0 0 1 0 4.800M12.800 3.800a5.800 5.800 0 0 1 0 8.400"/>' },
  { id: 'player', icon: '<rect x="2" y="9" width="12" height="4.500" rx="1.500"/><path d="M6.800 10.400v1.700l1.500-.850z"/><rect x="2" y="2.500" width="12" height="4.500" rx="1.500" opacity=".45"/>' },
  { id: 'general', icon: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c1.800 1.900 1.800 10.100 0 12M8 2c-1.800 1.900-1.800 10.100 0 12"/>' },
];

// The first one is the default: a soft white that lets the visualizer's colours stand out.
export const ACCENT_SWATCHES = ['#e9e6f2', '#ff4fd8', '#a78bfa', '#4f8bff', '#4fd8ff', '#3ee0a1', '#ffd84f', '#ff9a4f', '#ff4f6d'];

export function defaultsOf(schema) {
  return Object.fromEntries(schema.map(({ id, default: value }) => [id, value]));
}

function isValid(field, value) {
  if (field.type === 'toggle') return typeof value === 'boolean';
  if (field.type === 'range') return Number.isFinite(value) && value >= field.min && value <= field.max;
  if (field.type === 'color') return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  if (field.custom && Number.isFinite(value) && value >= field.custom.min && value <= field.custom.max) return true;
  return field.options.some((option) => option.value === value);
}

const CUSTOM = 'custom';
const text = (label) => (typeof label === 'function' ? label() : t(label));

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

// Two to four short choices fit next to each other; longer lists stay a select.
function isSegmented(field) {
  if (field.display) return field.display === 'segmented';
  if (field.custom || field.options.length > 4) return false;
  return field.options.reduce((sum, option) => sum + text(option.label).length, 0) <= 30;
}

// Buttons in a row, one of them chosen. Arrow keys move the choice (and do not switch the preset).
export function createSegmented(options, value, onChange, label) {
  const group = element('div', { className: 'segmented' });
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', label);
  const buttons = options.map((option) => {
    const button = element('button', { type: 'button', textContent: text(option.label) });
    button.dataset.value = String(option.value);
    button.setAttribute('role', 'radio');
    button.addEventListener('click', () => choose(option));
    return button;
  });
  const show = (current) =>
    buttons.forEach((button, index) => {
      const chosen = options[index].value === current;
      button.setAttribute('aria-checked', String(chosen));
      button.tabIndex = chosen || (current === null && index === 0) ? 0 : -1;
    });
  function choose(option) {
    show(option.value);
    onChange(option.value);
  }
  group.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const index = buttons.indexOf(document.activeElement);
    const next = (index + step + buttons.length) % buttons.length;
    buttons[next].focus();
    choose(options[next]);
  });
  show(value);
  group.append(...buttons);
  return group;
}

// Colour of the interface: a few swatches and a free choice.
function createColorControl(field, value, onChange) {
  const box = element('div', { className: 'setting-swatches' });
  const swatches = (field.swatches ?? ACCENT_SWATCHES).map((color) => {
    const button = element('button', { type: 'button', className: 'swatch', title: color });
    button.style.setProperty('--swatch', color);
    button.dataset.value = color;
    button.setAttribute('aria-label', color);
    button.addEventListener('click', () => pick(color));
    return button;
  });
  const free = element('input', { type: 'color', className: 'swatch-custom', value, title: t('settings.appearance.custom') });
  free.setAttribute('aria-label', t('settings.appearance.custom'));
  free.addEventListener('input', () => pick(free.value));
  function show(current) {
    let known = false;
    for (const swatch of swatches) {
      const chosen = swatch.dataset.value.toLowerCase() === current.toLowerCase();
      known ||= chosen;
      swatch.setAttribute('aria-pressed', String(chosen));
    }
    free.classList.toggle('chosen', !known);
  }
  function pick(color) {
    show(color);
    onChange(color);
  }
  show(value);
  box.append(...swatches, free);
  return box;
}

// One row: name (with a dot when changed), control, optional explanation.
function createControl(field, value, onChange) {
  const segmented = field.type === 'select' && isSegmented(field);
  // A <label> forwards clicks to its control; for button groups that would always press the first button.
  const row = element(segmented || field.type === 'color' ? 'div' : 'label', { className: `setting setting-${segmented ? 'segmented' : field.type}` });
  row.append(element('span', { className: 'setting-label', textContent: text(field.label) }));

  if (field.type === 'toggle') {
    const input = element('input', { type: 'checkbox', className: 'switch', checked: value });
    input.setAttribute('role', 'switch');
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input);
  } else if (field.type === 'color') {
    row.append(createColorControl(field, value, onChange));
  } else if (segmented) {
    row.append(createSegmented(field.options, value, onChange, text(field.label)));
  } else if (field.type === 'select') {
    const select = document.createElement('select');
    for (const option of field.options) select.add(new Option(text(option.label), String(option.value)));
    const known = field.options.some((option) => option.value === value);
    // With `custom` there is also "Custom …" and a number field, for example for a custom time in seconds.
    let number = null;
    if (field.custom) {
      select.add(new Option(text(field.custom.label ?? 'settings.custom'), CUSTOM));
      number = element('input', { type: 'number', className: 'setting-custom' });
      Object.assign(number, { min: field.custom.min, max: field.custom.max, step: field.custom.step ?? 1 });
      number.value = known ? field.custom.default : value;
      number.hidden = known; // transferred to the wrapper below
      number.title = t('settings.range', { min: field.custom.min, max: field.custom.max, unit: field.custom.unit ?? '' });
      number.setAttribute('aria-label', t('settings.customValue', { label: text(field.label), unit: field.custom.unit ?? '' }));
      const commit = () => {
        const clamped = Math.min(field.custom.max, Math.max(field.custom.min, Number(number.value) || field.custom.default));
        if (String(clamped) !== number.value) number.value = clamped;
        onChange(clamped);
      };
      number.addEventListener('change', commit);
      number.addEventListener('keydown', (event) => {
        event.stopPropagation(); // digits and arrows are not keyboard shortcuts
        if (event.key === 'Enter') number.blur();
      });
      select.addEventListener('change', () => {
        if (select.value !== CUSTOM) return;
        commit();
        // Only after all reactions to the selection (show the number field, the select gives up focus).
        setTimeout(() => {
          number.focus();
          number.select();
        });
      });
    }
    select.value = known || !field.custom ? String(value) : CUSTOM;
    select.addEventListener('change', () => {
      if (select.value === CUSTOM) return;
      onChange(field.options.find((option) => String(option.value) === select.value).value);
    });
    row.append(select);
    if (number) {
      // Own row below the select, right-aligned: number and unit.
      const wrap = element('span', { className: 'setting-custom-wrap', hidden: number.hidden });
      number.hidden = false;
      wrap.append(number);
      if (field.custom.unit) wrap.append(element('span', { className: 'setting-unit', textContent: field.custom.unit.trim() }));
      row.append(wrap);
      select.addEventListener('change', () => (wrap.hidden = select.value !== CUSTOM));
    }
  } else {
    const format = (current) => `${current}${field.unit ?? ''}`;
    const output = element('output', { textContent: format(value) });
    const input = element('input', { type: 'range', min: field.min, max: field.max, step: field.step ?? 1, value });
    input.setAttribute('aria-label', text(field.label));
    const paint = () => input.style.setProperty('--fill', `${((input.value - field.min) / (field.max - field.min)) * 100}%`);
    input.addEventListener('input', () => {
      output.textContent = format(input.value);
      paint();
      onChange(Number(input.value));
    });
    // Double-click: back to the default.
    input.addEventListener('dblclick', () => {
      input.value = field.default;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    paint();
    row.append(output, input);
  }
  if (field.hint) row.append(element('span', { className: 'setting-hint', textContent: text(field.hint) }));
  return row;
}

// Readable text on the accent colour: dark on light colours, white on dark ones.
export function applyAccent(color, root = document.documentElement) {
  const [r, g, b] = [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16) / 255);
  const linear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  root.style.setProperty('--accent', color);
  root.style.setProperty('--accent-ink', luminance > 0.35 ? '#0b0914' : '#ffffff');
}

// `backup`: { exportAll(), read(file) → { summary, apply() } } for the backup card; optional.
// `actions`: extra rows with a button, e.g. { tab: 'sound', card: 'audio', label, hint, button, run }.
export async function createSettingsPanel({ hud, visualizers, sections, onSelectVisualizer, onPinChange, onOpenChange = () => {}, backup = null, actions = [] }) {
  const menu = document.getElementById('hud-menu');
  const menuToggle = hud.querySelector('#hud-menu-toggle');
  const pinButton = hud.querySelector('#hud-pin');
  const keysButton = hud.querySelector('#hud-keys-toggle');
  const tabList = menu.querySelector('#settings-tabs');
  const body = menu.querySelector('#settings-body');
  const search = menu.querySelector('#settings-search');

  const { [STORAGE_KEY]: saved } = await chrome.storage.local.get(STORAGE_KEY);
  const values = saved?.values ?? {};
  const state = {
    pinned: saved?.pinned === true,
    expanded: saved?.expanded === true,
    keys: saved?.keys === true, // key hints above the dock: off until asked for (button or ?)
    tab: TABS.some(({ id }) => id === saved?.tab) ? saved.tab : TABS[0].id,
  };
  let query = '';
  let saveTimer;

  // Sliders save after a short pause, so dragging does not write on every step.
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, SAVE_DELAY_MS);
  }
  // Buttons (key hints, pin, menu) save at once: the page may be closed or the extension restarted right after.
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    return chrome.storage.local.set({ [STORAGE_KEY]: { ...state, values } });
  }
  // Whatever is still waiting is written when the page goes away.
  window.addEventListener('pagehide', () => {
    if (saveTimer) saveNow();
  });

  // Returns an object that visualizers and effects read directly. Changes therefore take effect immediately.
  const live = new Map();
  function settingsFor(id, schema) {
    if (live.has(id)) return live.get(id);
    const settings = {};
    for (const field of schema) {
      const stored = values[id]?.[field.id];
      settings[field.id] = isValid(field, stored) ? stored : field.default;
    }
    live.set(id, settings);
    return settings;
  }

  // Reactions to changes, per section: the section's own onChange and watchers elsewhere (e.g. the player's volume).
  const reactions = new Map();
  const react = (id, settings) => {
    for (const reaction of reactions.get(id) ?? []) reaction(settings);
  };
  const addReaction = (id, reaction) => {
    if (!reactions.has(id)) reactions.set(id, new Set());
    reactions.get(id).add(reaction);
    return () => reactions.get(id).delete(reaction);
  };
  for (const { id, onChange } of sections) if (onChange) addReaction(id, onChange);

  function store(id, field, value) {
    const settings = live.get(id);
    settings[field.id] = value;
    values[id] = { ...values[id], [field.id]: value };
    save();
    react(id, settings);
  }

  // ---- Building the sheet: tab panels with cards, cards with rows.
  let panels = new Map();
  let cards = new Map();
  let rows = [];
  const moreOpen = {}; // card key → "More settings" unfolded
  const noResults = element('p', { className: 'settings-empty', hidden: true });

  function cardFor(tab, key) {
    const id = `${tab}|${key}`;
    if (cards.has(id)) return cards.get(id);
    const title = element('h3', {}, element('span', { className: 'settings-card-where', textContent: `${t(`settings.tabs.${tab}`)} › ` }), t(`settings.cards.${key}`));
    const reset = element('button', { type: 'button', className: 'settings-reset', textContent: t('settings.reset'), title: t('settings.resetTitle'), hidden: true });
    const node = element('section', { className: 'settings-card' }, element('div', { className: 'settings-card-head' }, title, reset));
    node.dataset.card = key;
    const card = { key, tab, node, title, rows: [], details: null, reset };
    reset.addEventListener('click', () => {
      for (const row of card.rows) if (row.field) setValue(row.section, row.field.id, row.field.default);
      renderAll();
    });
    panels.get(tab).append(node);
    cards.set(id, card);
    return card;
  }

  function addRow(card, node, { section = null, field = null, extraText = '' } = {}) {
    const searchText = [node.textContent, extraText, card.title.textContent, ...(field?.options ?? []).map((option) => text(option.label))]
      .join(' ')
      .toLowerCase();
    const row = { node, card, section, field, searchText };
    card.rows.push(row);
    rows.push(row);
    if (field?.advanced) {
      if (!card.details) {
        card.details = element('details', { className: 'settings-more', open: moreOpen[card.key] === true }, element('summary'));
        card.details.addEventListener('toggle', () => {
          if (!query.trim()) moreOpen[card.key] = card.details.open;
        });
        card.node.append(card.details);
      }
      card.details.append(node);
      card.details.firstChild.textContent = t('settings.more', { count: card.details.children.length - 1 });
    } else if (card.details) {
      card.node.insertBefore(node, card.details);
    } else {
      card.node.append(node);
    }
    return row;
  }

  // Changed dots, reset buttons and greyed-out rows follow the current values.
  function refreshRows() {
    for (const row of rows) {
      if (!row.field) continue;
      const settings = live.get(row.section);
      row.node.classList.toggle('changed', settings[row.field.id] !== row.field.default);
      row.node.classList.toggle('inactive', row.field.when ? !row.field.when(settings) : false);
    }
    for (const card of cards.values()) card.reset.hidden = !card.rows.some((row) => row.node.classList.contains('changed'));
  }

  function renderFields(id, schema, place) {
    const settings = settingsFor(id, schema);
    for (const field of schema) {
      const node = createControl(field, settings[field.id], (value) => {
        store(id, field, value);
        refreshRows();
      });
      node.dataset.setting = `${id}.${field.id}`; // fixed name for tests, independent of the language
      addRow(cardFor(field.tab ?? place.tab, field.card ?? place.card), node, { section: id, field });
    }
  }

  // Language: not a schema field, because i18n stores it itself and everything has to re-render when it changes.
  // Each language is named in itself, so it can be found whatever is currently shown.
  function renderLanguage() {
    const row = element('label', { className: 'setting setting-select' });
    const select = element('select', { id: 'hud-language' });
    select.add(new Option(t('settings.languageAuto'), 'auto'));
    select.add(new Option('English', 'en'));
    select.add(new Option('Deutsch', 'de'));
    select.value = getLanguagePreference();
    select.addEventListener('change', () => setLanguage(select.value));
    row.append(element('span', { className: 'setting-label', textContent: t('settings.language') }), select);
    return row;
  }

  // Backup: one file with everything. Reading one first shows what is in it; replacing needs a second click.
  let backupMessage = null; // function, so it follows a language switch
  let pendingRestore = null; // { summary, apply } after a file was chosen
  function renderBackup() {
    const box = element('div', { className: 'setting setting-backup' });
    const buttons = element('div', { className: 'setting-backup-buttons' });
    const message = element('p', { className: 'setting-backup-message', textContent: backupMessage?.() ?? t('backup.help') });
    const show = (next) => {
      backupMessage = next;
      renderAll();
    };
    const fileInput = element('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const action = (label, onClick, className = 'setting-button') => {
      const node = element('button', { type: 'button', className, textContent: label });
      node.addEventListener('click', onClick);
      return node;
    };
    if (pendingRestore) {
      message.textContent = pendingRestore.summary();
      buttons.append(
        action(t('backup.replace'), async () => {
          const { apply } = pendingRestore;
          pendingRestore = null;
          show(() => t('backup.restoring'));
          try {
            await apply();
          } catch (error) {
            show(() => t('backup.failed', { error: error.message }));
          }
        }, 'setting-button danger'),
        action(t('browser.cancel'), () => {
          pendingRestore = null;
          show(null);
        }),
      );
    } else {
      buttons.append(
        action(t('backup.export'), async () => {
          // Nothing of the menu still waiting: write the current state before reading the storage.
          clearTimeout(saveTimer);
          await chrome.storage.local.set({ [STORAGE_KEY]: { ...state, values } });
          try {
            show(await backup.exportAll());
          } catch (error) {
            show(() => t('backup.failed', { error: error.message }));
          }
        }),
        action(t('backup.import'), () => fileInput.click()),
      );
    }
    fileInput.addEventListener('change', async () => {
      const [file] = fileInput.files;
      if (!file) return;
      try {
        pendingRestore = await backup.read(file);
        show(null);
      } catch (error) {
        const known = ['not-json', 'not-backup', 'too-new', 'broken'].includes(error.message);
        show(() => (known ? t(`backup.error.${error.message}`) : t('backup.failed', { error: error.message })));
      }
    });
    box.append(buttons, message, fileInput);
    return box;
  }

  function renderTabs() {
    tabList.replaceChildren(
      ...TABS.map(({ id, icon }) => {
        const tab = element('button', { type: 'button', className: 'settings-tab', id: `settings-tab-${id}` });
        tab.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${icon}</svg>`;
        tab.append(element('span', { textContent: t(`settings.tabs.${id}`) }));
        tab.dataset.tab = id;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', `settings-panel-${id}`);
        tab.addEventListener('click', () => selectTab(id));
        return tab;
      }),
    );
  }

  let shownIndex = null;
  function renderAll() {
    const scroll = body.scrollTop;
    renderTabs();
    panels = new Map(
      TABS.map(({ id }) => {
        const panel = element('div', { className: 'settings-panel', id: `settings-panel-${id}` });
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', `settings-tab-${id}`);
        return [id, panel];
      }),
    );
    cards = new Map();
    rows = [];

    // The visualizer itself and the settings of the one shown.
    const chooserRow = element('div', { className: 'setting setting-segmented' }, element('span', { className: 'setting-label', textContent: t('hud.visualizer') }));
    const chooser = createSegmented(
      visualizers.map(({ name }, index) => ({ value: index, label: () => name })),
      shownIndex,
      (index) => onSelectVisualizer(index),
      t('hud.visualizer'),
    );
    chooser.id = 'hud-visualizer';
    chooserRow.append(chooser);
    addRow(cardFor('picture', 'visualizer'), chooserRow, { extraText: visualizers.map(({ name }) => name).join(' ') });
    if (shownIndex !== null) {
      const { id, settingsSchema = [] } = visualizers[shownIndex];
      renderFields(id, settingsSchema, { tab: 'picture', card: 'visualizer' });
    }

    for (const { id, schema, tab, card } of sections) renderFields(id, schema, { tab, card: card ?? id });

    for (const { tab, card, label, hint, button, run } of actions) {
      const row = element('div', { className: 'setting setting-action' }, element('span', { className: 'setting-label', textContent: t(label) }));
      const node = element('button', { type: 'button', className: 'setting-button', textContent: t(button) });
      node.addEventListener('click', run);
      row.append(node);
      if (hint) row.append(element('span', { className: 'setting-hint', textContent: t(hint) }));
      addRow(cardFor(tab, card), row);
    }
    addRow(cardFor('general', 'language'), renderLanguage(), { extraText: 'language sprache' });
    if (backup) addRow(cardFor('general', 'backup'), renderBackup());

    body.replaceChildren(...panels.values(), noResults);
    refreshRows();
    applyState();
    body.scrollTop = scroll;
  }

  function selectTab(id) {
    state.tab = id;
    query = '';
    search.value = '';
    body.scrollTop = 0;
    applyState();
    saveNow();
  }

  // Searching shows the hits of all tabs at once, each card with the name of its tab.
  function applySearch() {
    const words = query.trim().toLowerCase();
    menu.classList.toggle('searching', words !== '');
    for (const [id, panel] of panels) panel.hidden = words ? false : id !== state.tab;
    for (const row of rows) row.node.hidden = words !== '' && !row.searchText.includes(words);
    for (const card of cards.values()) {
      card.node.hidden = words !== '' && card.rows.every((row) => row.node.hidden);
      if (card.details) card.details.open = words ? card.rows.some((row) => row.field?.advanced && !row.node.hidden) : moreOpen[card.key] === true;
    }
    noResults.hidden = !words || rows.some((row) => !row.node.hidden);
    noResults.textContent = t('settings.noResults', { query: query.trim() });
    for (const tab of tabList.children) {
      const selected = !words && tab.dataset.tab === state.tab;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected || (words && tab === tabList.firstElementChild) ? 0 : -1;
    }
  }
  search.addEventListener('input', () => {
    query = search.value;
    applySearch();
  });
  search.addEventListener('keydown', (event) => {
    // Escape first empties the search, only then closes the sheet.
    if (event.key === 'Escape' && search.value) {
      event.stopPropagation();
      search.value = '';
      query = '';
      applySearch();
    }
  });
  tabList.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const index = TABS.findIndex(({ id }) => id === state.tab);
    selectTab(TABS[(index + step + TABS.length) % TABS.length].id);
    tabList.querySelector(`[data-tab="${state.tab}"]`).focus();
  });

  function applyState() {
    hud.classList.toggle('pinned', state.pinned);
    menu.classList.toggle('pinned', state.pinned);
    menu.hidden = !state.expanded;
    menuToggle.setAttribute('aria-expanded', String(state.expanded));
    pinButton.setAttribute('aria-pressed', String(state.pinned));
    pinButton.title = t(state.pinned ? 'hud.pinMenuOff' : 'hud.pinMenuOn');
    hud.classList.toggle('no-keys', !state.keys);
    keysButton.setAttribute('aria-pressed', String(state.keys));
    keysButton.title = t(state.keys ? 'hud.hideKeyHints' : 'hud.showKeyHints');
    applySearch();
  }

  function setExpanded(expanded) {
    if (state.expanded === expanded) return;
    state.expanded = expanded;
    if (!expanded && menu.contains(document.activeElement)) document.activeElement.blur();
    applyState();
    saveNow();
    onOpenChange();
  }

  function toggleKeys() {
    state.keys = !state.keys;
    applyState();
    saveNow();
  }

  keysButton.addEventListener('click', toggleKeys);
  menuToggle.addEventListener('click', () => setExpanded(!state.expanded));
  menu.querySelector('#settings-close').addEventListener('click', () => setExpanded(false));
  pinButton.addEventListener('click', () => {
    state.pinned = !state.pinned;
    applyState();
    saveNow();
    onPinChange();
  });

  renderAll();
  onLanguageChange(renderAll);

  function showVisualizer(index) {
    shownIndex = index;
    renderAll();
  }

  // Changes a value from outside the menu (e.g. the volume slider in the player): saved, shown in the menu, and
  // passed on like a change made in the menu.
  function setValue(id, fieldId, value) {
    const settings = live.get(id);
    if (!settings || settings[fieldId] === value) return;
    settings[fieldId] = value;
    values[id] = { ...values[id], [fieldId]: value };
    save();
    const row = menu.querySelector(`[data-setting="${id}.${fieldId}"]`);
    const input = row?.querySelector('input[type="range"]');
    if (input) {
      input.value = value;
      input.style.setProperty('--fill', `${((value - input.min) / (input.max - input.min)) * 100}%`);
      const output = row.querySelector('output');
      if (output) output.textContent = output.textContent.replace(/^-?[\d.]+/, String(value));
    }
    react(id, settings);
    refreshRows();
  }

  // Every setting for the command palette: a switch is flipped right there, anything else opens the sheet at it.
  function commandEntries() {
    return rows
      .filter((row) => row.field)
      .map((row) => {
        const { field, section, card } = row;
        const where = `${t(`settings.tabs.${card.tab}`)} › ${t(`settings.cards.${card.key}`)}`;
        const settings = () => live.get(section);
        const entry = {
          id: `setting:${section}.${field.id}`,
          label: text(field.label),
          where,
          keywords: row.searchText,
          reveal: () => reveal(section, field.id, card.tab),
        };
        if (field.type === 'toggle') {
          entry.value = () => settings()[field.id];
          entry.toggle = () => {
            setValue(section, field.id, !settings()[field.id]);
            renderAll();
            return settings()[field.id];
          };
        }
        return entry;
      });
  }

  // Opens the sheet at one setting and lets it light up briefly.
  function reveal(section, fieldId, tab) {
    setExpanded(true);
    query = '';
    search.value = '';
    state.tab = tab;
    applyState();
    const node = menu.querySelector(`[data-setting="${section}.${fieldId}"]`);
    const details = node?.closest('details');
    if (details) details.open = true;
    node?.scrollIntoView({ block: 'center' });
    node?.classList.remove('flash');
    void node?.offsetWidth;
    node?.classList.add('flash');
    node?.querySelector('input, select, button')?.focus({ preventScroll: true });
  }

  return {
    settingsFor,
    setValue,
    commandEntries,
    // `listener(settings)` after every change of the section, from the menu or setValue. Returns a function to stop.
    watch: addReaction,
    get pinned() {
      return state.pinned;
    },
    get open() {
      return state.expanded;
    },
    toggle: () => setExpanded(!state.expanded),
    close: () => setExpanded(false),
    toggleKeys,
    showVisualizer,
  };
}

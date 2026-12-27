// Command palette (Ctrl+K): one search field for everything – actions, settings, equalizer presets, visualizers and
// Milkdrop presets. Arrow keys choose, Enter runs, Escape closes. The last commands used come first.
import { onLanguageChange, t } from '../i18n/i18n.js';

const RECENT_KEY = 'paletteRecent';
const MAX_RECENT = 5;
const MAX_PER_GROUP = { actions: 12, settings: 8, equalizer: 6, visualizers: 4, presets: 8 };
const GROUP_ORDER = ['recent', 'actions', 'settings', 'equalizer', 'visualizers', 'presets'];

// Lower case without accents, so "uberblend" finds "Überblendung".
export function fold(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

// Every word of the query must appear; hits at the start of the label or of a word count most.
export function scoreCommand(command, words) {
  if (words.length === 0) return 1;
  const label = fold(command.label);
  const haystack = `${label} ${fold(command.keywords ?? '')} ${fold(command.where ?? '')}`;
  let score = 0;
  for (const word of words) {
    if (label.startsWith(word)) score += 6;
    else if (label.includes(` ${word}`) || label.includes(`-${word}`)) score += 4;
    else if (label.includes(word)) score += 3;
    else if (haystack.includes(word)) score += 1;
    else return 0;
  }
  return score - label.length / 200;
}

// Picks and orders what to show: by group, best hits first, a few per group.
export function rankCommands(commands, query, recentIds = []) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const groups = new Map();
  if (words.length === 0) {
    const byId = new Map(commands.map((command) => [command.id, command]));
    const recent = recentIds.map((id) => byId.get(id)).filter(Boolean);
    if (recent.length) groups.set('recent', recent);
    groups.set(
      'actions',
      commands.filter((command) => command.group === 'actions' && !recentIds.includes(command.id)),
    );
  } else {
    for (const command of commands) {
      const score = scoreCommand(command, words);
      if (score <= 0) continue;
      if (!groups.has(command.group)) groups.set(command.group, []);
      groups.get(command.group).push({ command, score });
    }
    for (const [group, hits] of groups) {
      hits.sort((a, b) => b.score - a.score);
      groups.set(
        group,
        hits.slice(0, MAX_PER_GROUP[group] ?? 8).map((hit) => hit.command),
      );
    }
  }
  return GROUP_ORDER.filter((group) => groups.get(group)?.length).map((group) => ({ group, commands: groups.get(group) }));
}

// `getCommands()` returns [{ id, group, label, where?, keywords?, key?, state?, run }] freshly on every opening, so
// it always matches the current visualizer and settings.
export async function createCommandPalette({ root, getCommands, onOpenChange = () => {} }) {
  const input = root.querySelector('#palette-input');
  const list = root.querySelector('#palette-list');
  const empty = root.querySelector('#palette-empty');
  let commands = [];
  let shown = []; // flat list of what is visible, in order
  let active = 0;
  let { [RECENT_KEY]: recent = [] } = await chrome.storage.local.get(RECENT_KEY);
  if (!Array.isArray(recent)) recent = [];
  let returnFocus = null;

  function render() {
    const groups = rankCommands(commands, input.value, recent);
    shown = groups.flatMap((group) => group.commands);
    active = Math.min(active, Math.max(0, shown.length - 1));
    const items = [];
    let index = 0;
    for (const { group, commands: entries } of groups) {
      const heading = document.createElement('li');
      heading.className = 'palette-group';
      heading.setAttribute('role', 'presentation');
      heading.textContent = t(`palette.groups.${group}`);
      items.push(heading);
      for (const command of entries) {
        const item = document.createElement('li');
        item.className = 'palette-item';
        item.id = `palette-item-${index}`;
        item.dataset.index = index;
        item.dataset.command = command.id;
        item.setAttribute('role', 'option');
        const label = document.createElement('span');
        label.className = 'palette-label';
        label.textContent = command.label;
        item.append(label);
        if (command.where) {
          const where = document.createElement('span');
          where.className = 'palette-where';
          where.textContent = command.where;
          item.append(where);
        }
        const state = command.state?.();
        if (state !== undefined && state !== null) {
          const badge = document.createElement('span');
          badge.className = 'palette-state';
          badge.textContent = typeof state === 'boolean' ? t(state ? 'palette.on' : 'palette.off') : state;
          item.append(badge);
        }
        if (command.key) {
          const key = document.createElement('kbd');
          key.textContent = command.key;
          item.append(key);
        }
        items.push(item);
        index++;
      }
    }
    list.replaceChildren(...items);
    empty.hidden = shown.length > 0;
    empty.textContent = t('palette.noResults', { query: input.value.trim() });
    markActive();
  }

  function markActive() {
    for (const item of list.querySelectorAll('.palette-item')) {
      const selected = Number(item.dataset.index) === active;
      item.setAttribute('aria-selected', String(selected));
      if (selected) {
        input.setAttribute('aria-activedescendant', item.id);
        item.scrollIntoView({ block: 'nearest' });
      }
    }
    if (shown.length === 0) input.removeAttribute('aria-activedescendant');
  }

  function remember(command) {
    recent = [command.id, ...recent.filter((id) => id !== command.id)].slice(0, MAX_RECENT);
    chrome.storage.local.set({ [RECENT_KEY]: recent });
  }

  function run(command) {
    if (!command) return;
    remember(command);
    // Closed first, so a command that opens a panel can take the focus.
    close({ restoreFocus: false });
    command.run();
  }

  function open() {
    if (!root.hidden) return;
    returnFocus = document.activeElement;
    commands = getCommands();
    input.value = '';
    active = 0;
    root.hidden = false;
    render();
    input.focus();
    onOpenChange(true);
  }

  function close({ restoreFocus = true } = {}) {
    if (root.hidden) return;
    root.hidden = true;
    input.blur();
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    onOpenChange(false);
  }

  input.addEventListener('input', () => {
    active = 0;
    render();
  });
  input.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && shown.length) {
      event.preventDefault();
      event.stopPropagation();
      active = (active + step + shown.length) % shown.length;
      markActive();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      run(shown[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (input.value) {
        input.value = '';
        active = 0;
        render();
      } else close();
    }
  });
  list.addEventListener('mousemove', (event) => {
    const item = event.target.closest('.palette-item');
    if (!item || Number(item.dataset.index) === active) return;
    active = Number(item.dataset.index);
    markActive();
  });
  list.addEventListener('click', (event) => {
    const item = event.target.closest('.palette-item');
    if (item) run(shown[Number(item.dataset.index)]);
  });
  // A click beside the box closes it.
  root.addEventListener('mousedown', (event) => {
    if (event.target === root) close();
  });
  onLanguageChange(() => {
    if (root.hidden) return;
    commands = getCommands();
    render();
  });

  return {
    get open() {
      return !root.hidden;
    },
    show: open,
    close,
    toggle: () => (root.hidden ? open() : close()),
  };
}

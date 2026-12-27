import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fold, rankCommands, scoreCommand } from '../src/ui/command-palette.js';

const command = (id, group, label, extra = {}) => ({ id, group, label, run() {}, ...extra });
const commands = [
  command('action:equalizer', 'actions', 'Equalizer öffnen'),
  command('action:settings', 'actions', 'Einstellungen öffnen'),
  command('setting:milkdrop.blend', 'settings', 'Überblendung', { where: 'Wechsel › Presets' }),
  command('setting:milkdrop.water', 'settings', 'Wasser anzeigen', { where: 'Wasser › Wasser' }),
  command('eq:rock', 'equalizer', 'Equalizer: Rock', { keywords: 'equalizer eq preset' }),
  ...Array.from({ length: 30 }, (_, i) => command(`preset:Geiss ${i}`, 'presets', `Geiss - Artifact ${i}`)),
];

test('Search ignores case and accents', () => {
  assert.equal(fold('Überblendung'), 'uberblendung');
  assert.ok(scoreCommand(commands[2], ['uberbl']) > 0);
});

test('Every word must match; a hit at the start of the label ranks first', () => {
  assert.equal(scoreCommand(commands[3], ['wasser', 'kick']), 0);
  assert.ok(scoreCommand(commands[0], ['equ']) > scoreCommand(commands[4], ['rock', 'equ']) - 100);
  const groups = rankCommands(commands, 'equalizer');
  assert.deepEqual(groups.map((group) => group.group), ['actions', 'equalizer']);
  assert.equal(groups[0].commands[0].id, 'action:equalizer');
});

test('Words may also hit the place or keywords, groups stay in a fixed order and are limited', () => {
  assert.deepEqual(rankCommands(commands, 'wechsel').flatMap((group) => group.commands.map((entry) => entry.id)), ['setting:milkdrop.blend']);
  const presets = rankCommands(commands, 'geiss').find((group) => group.group === 'presets');
  assert.equal(presets.commands.length, 8);
});

test('Without a query: recent commands first, then the actions', () => {
  const groups = rankCommands(commands, '', ['eq:rock', 'action:settings', 'gone']);
  assert.deepEqual(groups.map((group) => group.group), ['recent', 'actions']);
  assert.deepEqual(groups[0].commands.map((entry) => entry.id), ['eq:rock', 'action:settings']);
  assert.deepEqual(groups[1].commands.map((entry) => entry.id), ['action:equalizer']);
});

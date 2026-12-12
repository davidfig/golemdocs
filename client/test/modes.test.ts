// Modes (src/ui/modes.ts): a layer over the view's choices, turned on and off without changing what is saved.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};

const { SYNCED_KEYS } = await import('../src/settingsSync.ts');
const { FLOW_DEFAULTS, FLOW_KEY, flowOptions, parseFlowOptions, savedFlowOptions, setFlowOption } = await import('../src/ui/flowOptions.ts');
const { ACTIVE_MODE_KEY, activeMode, addMode, deleteMode, MODES_KEY, modes, modeValue, parseModes, rereadModes, setActiveMode, setModeValue, toggleMode, updateMode, WRITING_ID } = await import('../src/ui/modes.ts');
const { savedViewMode, saveViewMode, VIEWS_KEY } = await import('../src/ui/viewMode.ts');

beforeEach(() => {
  setActiveMode(null);
  localStorage.removeItem(MODES_KEY);
  localStorage.removeItem(FLOW_KEY);
  localStorage.removeItem(VIEWS_KEY);
  rereadModes();
});

test('the modes follow the account; which one is on stays on the device', () => {
  assert.ok(SYNCED_KEYS.includes(MODES_KEY));
  assert.ok(!SYNCED_KEYS.includes(ACTIVE_MODE_KEY));
});

test('with nothing kept there is one mode, Writing: Flow, medium lines, focus and typewriter scrolling', () => {
  const [writing, ...rest] = parseModes(null);
  assert.equal(rest.length, 0);
  assert.equal(writing!.id, WRITING_ID);
  assert.deepEqual(writing!.values, { view: 'flow', lineLength: 'medium', focus: true, typewriter: true });
  assert.deepEqual(parseModes('[]'), [], 'deleting every mode is kept');
});

test('unreadable modes and values are left out', () => {
  const kept = parseModes(JSON.stringify([{ id: 'a', name: 'A', values: { view: 'grid', focus: 'yes', lineLength: 'wide', bogus: 1 } }, { name: 'no id' }, { id: 'a', name: 'twice' }, 7]));
  assert.deepEqual(kept, [{ id: 'a', name: 'A', values: { lineLength: 'wide' } }]);
  assert.deepEqual(parseModes('not json').map((m) => m.id), [WRITING_ID]);
});

test('turning a mode on lays its choices over the saved ones, and turning it off puts them back', () => {
  setFlowOption('lineLength', 'wide');
  saveViewMode('docx', 'print');
  toggleMode(WRITING_ID);
  assert.equal(activeMode()?.id, WRITING_ID);
  assert.equal(flowOptions().lineLength, 'medium');
  assert.equal(flowOptions().focus, true);
  assert.equal(flowOptions().typewriter, true);
  assert.equal(savedViewMode('docx'), 'flow');
  assert.equal(savedFlowOptions().lineLength, 'wide', 'what is saved is untouched');
  assert.equal(parseFlowOptions(localStorage.getItem(FLOW_KEY)).focus, false);
  toggleMode(WRITING_ID);
  assert.equal(activeMode(), null);
  assert.equal(flowOptions().lineLength, 'wide');
  assert.equal(flowOptions().focus, FLOW_DEFAULTS.focus);
  assert.equal(savedViewMode('docx'), 'print');
});

test('a change to a choice the mode holds stays in the mode; any other goes to the saved choices', () => {
  setActiveMode(WRITING_ID);
  setFlowOption('lineLength', 'narrow');
  setFlowOption('pageBreaks', false);
  saveViewMode('md', 'print');
  assert.equal(modes()[0]!.values.lineLength, 'narrow');
  assert.equal(modes()[0]!.values.view, 'print');
  assert.equal(savedFlowOptions().lineLength, FLOW_DEFAULTS.lineLength);
  assert.equal(savedFlowOptions().pageBreaks, false, 'Writing holds no page-break choice, so the saved one changed');
  setActiveMode(null);
  assert.equal(flowOptions().lineLength, FLOW_DEFAULTS.lineLength);
  assert.equal(savedViewMode('md'), 'flow', 'the saved view of Markdown is still Flow');
  setActiveMode(WRITING_ID);
  assert.equal(flowOptions().lineLength, 'narrow', 'the mode remembers it next time');
});

test('the toolbars and status bar are held the same way', () => {
  assert.equal(setModeValue('footer', false), false, 'no mode is on');
  const quiet = addMode('Quiet', { footer: false, toolbars: false });
  setActiveMode(quiet.id);
  assert.equal(modeValue('footer'), false);
  assert.equal(setModeValue('toolbars', true), true);
  assert.equal(modeValue('toolbars'), true);
  assert.equal(setModeValue('fullScreen', true), false, 'Quiet leaves full screen alone');
});

test('modes are added, renamed and deleted; deleting the one that is on turns it off', () => {
  const mine = addMode('Editing', { view: 'print' });
  assert.deepEqual(modes().map((m) => m.id), [WRITING_ID, mine.id]);
  updateMode(mine.id, { name: 'Proofing' });
  assert.equal(modes()[1]!.name, 'Proofing');
  setActiveMode(mine.id);
  deleteMode(mine.id);
  assert.equal(activeMode(), null);
  assert.equal(localStorage.getItem(ACTIVE_MODE_KEY), null);
  assert.deepEqual((JSON.parse(localStorage.getItem(MODES_KEY)!) as { id: string }[]).map((m) => m.id), [WRITING_ID]);
});

test('a mode deleted on another device is turned off here when the account brings the change', () => {
  setActiveMode(WRITING_ID);
  localStorage.setItem(MODES_KEY, '[]');
  rereadModes();
  assert.equal(activeMode(), null);
  assert.equal(flowOptions().focus, FLOW_DEFAULTS.focus);
});

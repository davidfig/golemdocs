// What is typed while a document is on its way (ui/typeAhead.ts): whose it is when something else is asked for, and what a dialog that
// opens meanwhile gets of it. (Typing it again into a document is in e2e/files/new-typing.spec.ts.)

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { heldText, TypeAhead, type Held } from '../src/ui/typeAhead.ts';

const press = (key: string, init: KeyboardEventInit = {}): Held => ({ kind: 'key', init: { key, ...init } }) as Held;
const input = (data: string, inputType = 'insertText'): Held => ({ kind: 'input', data, inputType }) as Held;

test('what was typed is given as text: no key that acts on a document', () => {
  assert.equal(heldText([input('Noom'), press('Backspace'), input('n'), press('Enter'), input('Night')]), 'Noon\nNight');
  assert.equal(heldText([input('Noon '), press('a', { metaKey: true }), press('ArrowLeft'), press('Delete'), input('tea')]), 'Noon tea');
  assert.equal(heldText([input('one two'), press('Backspace', { altKey: true }), { kind: 'paste', text: 'a\r\nb' } as Held]), 'one a\nb');
  assert.equal(heldText([press('Backspace'), input('😀'), press('Backspace')]), '');
});

/** A window whose events are given by hand. */
let listeners: Map<string, (e: unknown) => void>;
let ahead: TypeAhead;
const body = {};
beforeEach(() => {
  (globalThis as { KeyboardEvent?: unknown }).KeyboardEvent ??= class {};
  (globalThis as { HTMLTextAreaElement?: unknown }).HTMLTextAreaElement ??= class {};
  listeners = new Map();
  ahead = new TypeAhead({ document: { body }, addEventListener: (type: string, listen: (e: unknown) => void) => void listeners.set(type, listen) } as unknown as Window);
});
/** Types `text`, with the keyboard on `target`; whether it was taken. */
function type(text: string, target: object = body): boolean {
  let taken = false;
  listeners.get('beforeinput')!({ target, inputType: 'insertText', data: text, isComposing: false, preventDefault: () => (taken = true), stopImmediatePropagation: () => undefined });
  return taken;
}
const holder = (pane = 'a') => ({ asked: false, pane });

test('what is held for one that must not lose it goes back to it, and never to what takes its place', () => {
  let words = '';
  const diary = holder();
  ahead.hold(diary, (text) => void (words += text));
  type('For the diary');
  const next = holder();
  ahead.hold(next);
  assert.equal(words, 'For the diary');
  assert.equal(ahead.any, false);
  type('For the new one');
  assert.equal(ahead.take(diary), '');
  assert.equal(ahead.take(next), 'For the new one');
});

test('a New’s words are given to whatever takes its place to say what becomes of them, apart from its own', () => {
  let earlier = '';
  ahead.hold(holder());
  type('For the new one');
  const diary = holder();
  ahead.hold(diary, () => undefined, (text) => void (earlier += text));
  type('For the diary');
  assert.equal(earlier, 'For the new one');
  assert.equal(ahead.take(diary), 'For the diary');
});

test('a New after a New has what was typed since the first', () => {
  ahead.hold(holder());
  type('Hello');
  const second = holder();
  ahead.hold(second);
  type(' there');
  assert.equal(ahead.take(second), 'Hello there');
});

test('let go of as something else is asked for or another pane has the keyboard: told to one that must not lose it, dropped for a New', () => {
  for (const letGo of [() => ahead.dropFor('a'), () => ahead.dropUnless('b')]) {
    let words = '';
    ahead.hold(holder(), (text) => void (words += text));
    type('Noon');
    ahead.dropFor('b');
    assert.equal(words, '');
    letGo();
    assert.equal(words, 'Noon');
    ahead.hold(holder());
    type('Gone');
    letGo();
    assert.equal(words, 'Noon');
    assert.equal(ahead.any, false);
  }
});

/** A dialog, of which `field` is a part. */
function dialog() {
  const field = {};
  const heard = new Map<string, () => void>();
  const el = { isConnected: true, contains: (x: unknown) => x === field || x === el, addEventListener: (name: string, listen: () => void) => void heard.set(name, listen), removeEventListener: () => undefined };
  return { el: el as unknown as HTMLElement, field, press: () => heard.get('pointerdown')!() };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('typing on into a dialog that has just opened is held with the rest, until a pause', async () => {
  const mine = holder();
  ahead.hold(mine, () => undefined);
  type('No');
  const { el, field } = dialog();
  // (Well apart, so that a busy computer's late timers don't count as a pause; the two waits together are longer than one.)
  const settled = ahead.settle(el, 800);
  await wait(300);
  assert.equal(type('on', field), true);
  await wait(550);
  assert.equal(type('!', field), true, 'the pause starts again with each key');
  assert.deepEqual(await settled, { text: '', meant: true });
  assert.equal(type('Journal', field), false, 'then its keys are its own');
  assert.equal(ahead.take(mine), 'Noon!');
});

test('with nothing held, a dialog that has just opened is given what was typed on; a press ends that', async () => {
  const { el, field, press } = dialog();
  const settled = ahead.settle(el, 60);
  type('on', field);
  assert.equal(type('elsewhere', {}), false);
  assert.deepEqual(await settled, { text: 'on', meant: true });
  const again = ahead.settle(el, 10_000);
  press();
  assert.deepEqual(await again, { text: '', meant: true });
});

/** Presses a key on `target`; whether it was taken. */
function pressKey(key: string, target: object): boolean {
  let taken = false;
  const event = Object.create(KeyboardEvent.prototype) as object;
  Object.assign(event, { key, target, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, getModifierState: () => false, preventDefault: () => (taken = true), stopImmediatePropagation: () => undefined });
  listeners.get('keydown')!(event);
  return taken;
}

test('in a dialog that has just opened, a second Escape is for the dialog, and Tab is no part of the words', async () => {
  ahead.leaves = (e) => e.key === 'Escape'; // as in the app
  const { el, field } = dialog();
  const settled = ahead.settle(el, 10_000, true);
  type('on', field);
  assert.equal(pressKey('Tab', field), true);
  assert.equal(pressKey('Escape', field), true, 'the first may be the end of the typing');
  assert.equal(pressKey('Escape', field), false);
  assert.deepEqual(await settled, { text: 'on', meant: true });
  const once = ahead.settle(el, 10_000);
  assert.equal(pressKey('Escape', field), false, 'one is enough where nothing is lost');
  assert.equal((await once).meant, true);
  ahead.leaves = () => false;
});

test('a dialog that goes before anyone can have meant it says so', async () => {
  const { el, field } = dialog();
  const settled = ahead.settle(el, 10_000);
  type('on', field);
  (el as { isConnected: boolean }).isConnected = false;
  assert.deepEqual(await settled, { text: 'on', meant: false });
});

test('a pause is waited for wherever the typing goes', async () => {
  type('x', {}); // in a search box, say
  const from = performance.now();
  await ahead.paused(80);
  assert.ok(performance.now() - from >= 75);
  await ahead.paused(80);
  assert.ok(performance.now() - from < 160);
});

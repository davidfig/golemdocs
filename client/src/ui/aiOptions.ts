// Tools › Options › AI (docs/ai-chat.md): the model endpoints this computer's chats reach, through the shell. The tab lists them, each
// with Edit… and Remove, under one Add a Model… button. Adding or changing one happens in a dialog of its own, over Options: a model on
// this computer through Ollama, set up step by step (localModelSetup.ts); Anthropic with an API key; or any other OpenAI-compatible
// server by its address (Jan, LM Studio, llama-server, another cloud) with an optional key. Keys go straight to the shell, which keeps
// them in the Keychain: the page never reads one back, so a key field is always empty and leaving it so keeps the key.

import { t } from '../i18n/index.ts';
import { checkRow, h, segmented } from './dom.ts';
import { dialogTitleBar, showChoice } from './popup.ts';
import { showToast } from './toast.ts';
import { LlmError, ShellTooOldError, type LlmBridge, type LlmProvider } from '../desktop/bridge.ts';
import { DEFAULT_CONTEXT, MIN_CONTEXT } from '../chat/context.ts';
import { contextSize, setContextSize } from '../chat/contextSetting.ts';
import { autoChanges, setAutoChanges } from '../chat/changeSetting.ts';
import { localModelSetup } from './localModelSetup.ts';
import { offerModelsAgain, PROVIDERS_CHANGED, updateRelay } from '../chat/enabled.ts';
import { computerName, lendOn, setComputerName, setLendOn } from '../chat/relay/lend.ts';


/** What a new model is: one on this computer through Ollama (set up step by step, then kept as an `openai` provider), or a provider kind. */
type Kind = LlmProvider['kind'] | 'local';

/** An address shown as an example: Jan's local server (an address, the same in every language). */
const LOCAL_EXAMPLE = 'http://localhost:1337/v1';

const failure = (error: unknown): string => (error instanceof ShellTooOldError ? t('chat.shellTooOld') : error instanceof LlmError ? error.body || `HTTP ${error.status}` : String((error as Error)?.message ?? error));

/**
 * The AI tab. `addAtOnce`: with no model set up yet, Add a Model opens as soon as the list is read (the chat's Set Up a Model… opens
 * Options this way).
 */
export function aiPane(llm: LlmBridge, addAtOnce = false): HTMLElement {
  const list = h('ul', { class: 'wm-ai-models', attrs: { 'aria-label': t('chat.options.models') } });
  const add = h('button', { class: 'wm-button', text: t('chat.options.add'), attrs: { type: 'button' } });
  add.addEventListener('click', () => modelDialog(llm, null, changed, add));
  const pane = h(
    'div',
    { class: 'wm-options-pane' },
    h('fieldset', {}, h('legend', { text: t('chat.options.models') }), list, h('div', { class: 'wm-options-row wm-ai-add' }, add), h('p', { class: 'wm-hint', text: t('chat.options.hint') })),
    h('fieldset', {}, h('legend', { text: t('chat.options.changes') }), checkRow(t('chat.options.autoChanges'), autoChanges(), setAutoChanges), h('p', { class: 'wm-hint', text: t('chat.options.autoChangesHint') })),
    lendFieldset(),
  );

  function changed(): void {
    window.dispatchEvent(new Event(PROVIDERS_CHANGED));
    void load();
  }

  async function load(): Promise<LlmProvider[]> {
    const providers = await llm.providers().catch((error: unknown) => (showToast(failure(error)), [] as LlmProvider[]));
    // The keyboard stays on the row it was on (an Edit… that saved), else goes to Add a Model… (a Remove).
    const inList = list.contains(document.activeElement);
    const focused = inList ? (document.activeElement as HTMLElement).dataset.id : undefined;
    list.replaceChildren(
      ...providers.map((p) => {
        const edit = h('button', { class: 'wm-button', text: t('chat.options.edit'), attrs: { type: 'button', 'aria-label': t('chat.options.editNamed', { name: p.label }), 'data-id': p.id } });
        edit.addEventListener('click', () => modelDialog(llm, p, changed, edit));
        const remove = h('button', { class: 'wm-button', text: t('chat.options.remove'), attrs: { type: 'button', 'aria-label': t('chat.options.removeNamed', { name: p.label }) } });
        remove.addEventListener('click', () => void removeModel(llm, p, remove).then((gone) => gone && changed()));
        const detail = [p.kind === 'anthropic' ? t('chat.options.anthropic') : p.baseUrl, p.hasKey ? t('chat.options.keySaved') : ''].filter(Boolean).join(' · ');
        return h('li', { class: 'wm-ai-model' }, h('div', { class: 'wm-ai-model-text' }, h('span', { class: 'wm-ai-model-name', text: p.label }), h('span', { class: 'wm-ai-model-detail', text: detail, title: detail })), edit, remove);
      }),
    );
    if (!providers.length) list.append(h('li', { class: 'wm-ai-none', text: t('chat.options.none') }));
    add.classList.toggle('wm-primary', !providers.length);
    if (inList) ((focused && list.querySelector<HTMLElement>(`[data-id="${CSS.escape(focused)}"]`)) || add).focus();
    return providers;
  }

  void load().then((providers) => {
    if (addAtOnce && !providers.length) modelDialog(llm, null, changed, add);
  });
  return pane;
}

/**
 * Other Devices: this computer lends its models to the account's other sessions (a browser, another computer) through the relay
 * (docs/ai-relay.md), under a name they see it by. Off until the person turns it on, and kept for this computer only.
 */
function lendFieldset(): HTMLElement {
  const name = h('input', { class: 'wm-input', attrs: { type: 'text', maxlength: '100', autocomplete: 'off', spellcheck: 'false' } });
  name.value = computerName();
  name.disabled = !lendOn();
  name.addEventListener('change', () => {
    setComputerName(name.value);
    name.value = computerName();
    offerModelsAgain();
  });
  const lend = checkRow(t('chat.relay.lend'), lendOn(), (on) => {
    setLendOn(on);
    name.disabled = !on;
    updateRelay();
  });
  return h(
    'fieldset',
    {},
    h('legend', { text: t('chat.relay.otherDevices') }),
    lend,
    h('label', { class: 'wm-options-row' }, h('span', { text: t('chat.relay.computerName') }), name),
    h('p', { class: 'wm-hint', text: t('chat.relay.lendHint') }),
  );
}

/**
 * Add a Model (`provider` null) or Edit <name>, in a dialog over Options: the kind (only for a new one), then the guided setup for this
 * computer, or the fields to fill in. `changed` is told of every model saved or set up; the keyboard goes back to `back` on closing.
 */
function modelDialog(llm: LlmBridge, provider: LlmProvider | null, changed: () => void, back: HTMLElement): void {
  const title = provider ? t('chat.options.editNamed', { name: provider.label }) : t('chat.options.addTitle');
  const dialog = h('dialog', { class: 'wm-dialog wm-ai-dialog', attrs: { 'aria-label': title } });
  let kind: Kind = provider?.kind ?? 'local';

  const input = (type: string, extra: Record<string, string> = {}) => h('input', { class: 'wm-input', attrs: { type, autocomplete: 'off', spellcheck: 'false', ...extra } });
  /** A label and its field, as two cells of the form's grid. */
  const field = (label: string, control: HTMLElement) => h('label', { class: 'wm-ai-field' }, h('span', { text: label }), control);
  const name = input('text');
  name.value = provider?.label ?? '';
  const address = input('url', { placeholder: LOCAL_EXAMPLE });
  address.value = provider?.kind === 'openai' ? provider.baseUrl : '';
  const key = input('password', { placeholder: provider?.hasKey ? t('chat.options.keyKept') : '' });
  // The context window: the kind's default until the person types one (docs/ai-chat.md, Long chats).
  const context = input('number', { min: String(MIN_CONTEXT), step: '1024', inputmode: 'numeric' });
  const defaultContext = () => DEFAULT_CONTEXT[kind === 'local' ? 'openai' : kind];
  context.value = String(provider ? contextSize(provider) : defaultContext());
  let contextTyped = false;
  context.addEventListener('input', () => (contextTyped = true));
  const addressRow = field(t('chat.options.address'), address);
  const fields = h(
    'div',
    { class: 'wm-ai-form' },
    field(t('chat.options.name'), name),
    addressRow,
    field(t('chat.options.key'), key),
    field(t('chat.options.context'), context),
    h('p', { class: 'wm-hint wm-ai-form-hint', text: t('chat.options.contextHint') }),
  );

  const kinds = segmented<Kind>(
    t('chat.options.kind'),
    [
      // A provider being changed is what it is: only a new one can be set up on this computer.
      ...(provider ? [] : [{ value: 'local' as const, text: t('chat.options.local') }]),
      { value: 'anthropic', text: t('chat.options.anthropic') },
      { value: 'openai', text: t('chat.options.otherServer') },
    ],
    (value) => {
      kind = value;
      kinds.set(value);
      shape();
      if (!contextTyped && !provider) context.value = String(defaultContext());
    },
  );
  kinds.set(kind);
  const kindRow = h('div', { class: 'wm-ai-kind' }, kinds.el);

  const setup = h('div', { class: 'wm-ai-local-setup' });
  const save = h('button', { class: 'wm-button wm-primary', text: t('chat.options.save'), attrs: { type: 'button' } });
  const cancel = h('button', { class: 'wm-button', text: t('chat.options.cancel'), attrs: { type: 'button' } });

  /** The dialog for the kind picked: the guided setup for this computer (with only Done), or the fields to fill in. */
  const shape = () => {
    const isLocal = kind === 'local';
    fields.hidden = isLocal;
    save.hidden = isLocal;
    cancel.textContent = isLocal ? t('chat.options.done') : t('chat.options.cancel');
    addressRow.hidden = kind !== 'openai';
    // Made the first time it is shown, and stopped (it looks for Ollama while shown) when the dialog closes.
    if (isLocal && !setup.firstChild) setup.append(localModelSetup(llm, changed));
    setup.hidden = !isLocal;
  };

  const close = () => dialog.close();
  const submit = () => {
    if (kind === 'local' || save.disabled) return;
    const label = name.value.trim() || (kind === 'anthropic' ? t('chat.options.anthropic') : address.value.trim());
    if (kind === 'openai' && !address.value.trim()) return address.focus();
    if (kind === 'anthropic' && !provider?.hasKey && !key.value.trim()) return key.focus();
    const tokens = Math.round(Number(context.value));
    if (!Number.isFinite(tokens) || tokens < MIN_CONTEXT) return context.focus();
    save.disabled = true;
    void llm
      .save({ ...(provider && { id: provider.id }), kind, label, ...(kind === 'openai' && { baseUrl: address.value.trim() }), ...(key.value.trim() && { key: key.value.trim() }) })
      .then((saved) => {
        setContextSize(saved.id, tokens === DEFAULT_CONTEXT[saved.kind] ? null : tokens);
        close();
        changed();
      }, (error: unknown) => showToast(failure(error)))
      .finally(() => (save.disabled = false));
  };
  cancel.addEventListener('click', close);
  save.addEventListener('click', submit);
  fields.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      submit();
    }
  });

  dialog.append(dialogTitleBar(title, close), h('div', { class: 'wm-dialog-body' }, kindRow, setup, fields), h('div', { class: 'wm-dialog-buttons' }, cancel, save));
  // Keys stay in the dialog: Options and the document listen further up.
  dialog.addEventListener('keydown', (e) => e.stopPropagation());
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (back.isConnected) back.focus();
  });
  shape();
  document.body.append(dialog);
  dialog.showModal();
  (provider ? name : (kinds.el.querySelector<HTMLElement>('[aria-checked="true"]') ?? name)).focus();
}

/**
 * Asks before a model is removed, since its API key goes from the keychain with it and can't be brought back; then removes it.
 * Resolves true once it is gone. The keyboard goes back to `from` when it is kept.
 */
async function removeModel(llm: LlmBridge, p: LlmProvider, from: HTMLElement): Promise<boolean> {
  const body = h('p', { text: t(p.hasKey ? 'chat.options.removeKeyNote' : 'chat.options.removeNote') });
  const sure = await showChoice(t('chat.options.removeTitle', { name: p.label }), body, [{ label: t('chat.options.remove'), value: true }], { role: 'alertdialog' });
  if (!sure) {
    from.focus();
    return false;
  }
  try {
    await llm.remove(p.id);
    setContextSize(p.id, null);
    return true;
  } catch (error) {
    showToast(failure(error));
    from.focus();
    return false;
  }
}

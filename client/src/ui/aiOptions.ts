// Tools › Options › AI (docs/ai-chat.md): the model endpoints this computer's chats reach, through the shell. Anthropic with an API
// key, or any OpenAI-compatible address (Jan, Ollama, LM Studio, another cloud) with an optional key. Keys go straight to the shell,
// which keeps them in the Keychain: the page never reads one back, so a key field is always empty and leaving it so keeps the key.

import { t } from '../i18n/index.ts';
import { checkRow, h, segmented } from './dom.ts';
import { showToast } from './toast.ts';
import { LlmError, ShellTooOldError, type LlmBridge, type LlmProvider } from '../desktop/bridge.ts';
import { DEFAULT_CONTEXT, MIN_CONTEXT } from '../chat/context.ts';
import { contextSize, setContextSize } from '../chat/contextSetting.ts';
import { autoChanges, setAutoChanges } from '../chat/changeSetting.ts';

/** Sent on `window` when the providers change, so an open chat reads its models again. */
export const PROVIDERS_CHANGED = 'golem-llm-providers';

type Kind = LlmProvider['kind'];

/** An address shown as an example: Jan's local server (an address, the same in every language). */
const LOCAL_EXAMPLE = 'http://localhost:1337/v1';

export function aiPane(llm: LlmBridge): HTMLElement {
  const list = h('div', { class: 'wm-ai-providers' });
  const form = h('div', { class: 'wm-ai-form', attrs: { hidden: '' } });
  const add = h('button', { class: 'wm-button', text: t('chat.options.add'), attrs: { type: 'button' } });
  add.addEventListener('click', () => edit(null));
  const pane = h(
    'div',
    { class: 'wm-options-pane' },
    h('fieldset', {}, h('legend', { text: t('chat.options.models') }), list, h('div', { class: 'wm-options-row' }, add), form, h('p', { class: 'wm-hint', text: t('chat.options.hint') })),
    h('fieldset', {}, h('legend', { text: t('chat.options.changes') }), checkRow(t('chat.options.autoChanges'), autoChanges(), setAutoChanges), h('p', { class: 'wm-hint', text: t('chat.options.autoChangesHint') })),
  );

  const changed = () => {
    window.dispatchEvent(new Event(PROVIDERS_CHANGED));
    void load();
  };

  const fail = (error: unknown) => showToast(error instanceof ShellTooOldError ? t('chat.shellTooOld') : error instanceof LlmError ? error.body || `HTTP ${error.status}` : String((error as Error)?.message ?? error));

  async function load(): Promise<void> {
    const providers = await llm.providers().catch((error: unknown) => (fail(error), [] as LlmProvider[]));
    list.replaceChildren(
      ...providers.map((p) => {
        const change = h('button', { class: 'wm-button', text: t('chat.options.edit'), attrs: { type: 'button', 'aria-label': t('chat.options.editNamed', { name: p.label }) } });
        change.addEventListener('click', () => edit(p));
        const remove = h('button', { class: 'wm-button', text: t('chat.options.remove'), attrs: { type: 'button', 'aria-label': t('chat.options.removeNamed', { name: p.label }) } });
        remove.addEventListener('click', () => void llm.remove(p.id).then(() => (setContextSize(p.id, null), changed()), fail));
        const detail = p.kind === 'anthropic' ? t('chat.options.anthropic') : p.baseUrl;
        return h('div', { class: 'wm-ai-provider' }, h('div', { class: 'wm-ai-provider-name' }, h('strong', { text: p.label }), h('span', { class: 'wm-hint', text: [detail, p.hasKey ? t('chat.options.keySaved') : ''].filter(Boolean).join(' · ') })), change, remove);
      }),
    );
    if (!providers.length) list.append(h('p', { class: 'wm-hint', text: t('chat.options.none') }));
  }

  function edit(provider: LlmProvider | null): void {
    let kind: Kind = provider?.kind ?? 'anthropic';
    const field = (label: string, input: HTMLInputElement) => h('label', { class: 'wm-ai-field' }, h('span', { text: label }), input);
    const name = h('input', { class: 'wm-input', attrs: { type: 'text', autocomplete: 'off' } });
    name.value = provider?.label ?? '';
    const address = h('input', { class: 'wm-input', attrs: { type: 'url', autocomplete: 'off', spellcheck: 'false', placeholder: LOCAL_EXAMPLE } });
    address.value = provider?.kind === 'openai' ? provider.baseUrl : '';
    const key = h('input', { class: 'wm-input', attrs: { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: provider?.hasKey ? t('chat.options.keyKept') : '' } });
    const addressRow = field(t('chat.options.address'), address);
    // The context window: the kind's default until the person types one (docs/ai-chat.md, Long chats).
    const context = h('input', { class: 'wm-input', attrs: { type: 'number', min: String(MIN_CONTEXT), step: '1024', inputmode: 'numeric' } });
    context.value = String(provider ? contextSize(provider) : DEFAULT_CONTEXT[kind]);
    let contextTyped = false;
    context.addEventListener('input', () => (contextTyped = true));
    const contextRow = h('div', {}, field(t('chat.options.context'), context), h('p', { class: 'wm-hint', text: t('chat.options.contextHint') }));
    const kinds = segmented<Kind>(
      t('chat.options.kind'),
      [
        { value: 'anthropic', text: t('chat.options.anthropic') },
        { value: 'openai', text: t('chat.options.openai') },
      ],
      (value) => {
        kind = value;
        kinds.set(value);
        addressRow.hidden = kind !== 'openai';
        if (!contextTyped && !provider) context.value = String(DEFAULT_CONTEXT[kind]);
      },
    );
    kinds.set(kind);
    addressRow.hidden = kind !== 'openai';
    const save = h('button', { class: 'wm-button wm-primary', text: t('chat.options.save'), attrs: { type: 'button' } });
    const cancel = h('button', { class: 'wm-button', text: t('chat.options.cancel'), attrs: { type: 'button' } });
    const close = () => {
      form.hidden = true;
      form.replaceChildren();
      add.hidden = false;
      add.focus();
    };
    cancel.addEventListener('click', close);
    save.addEventListener('click', () => {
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
        }, fail)
        .finally(() => (save.disabled = false));
    });
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    });
    form.replaceChildren(h('div', { class: 'wm-options-row' }, h('span', { text: t('chat.options.kind') }), kinds.el), field(t('chat.options.name'), name), addressRow, field(t('chat.options.key'), key), contextRow, h('div', { class: 'wm-ai-form-buttons' }, cancel, save));
    form.hidden = false;
    add.hidden = true;
    (provider ? name : kinds.el.querySelector('button') ?? name).focus();
  }

  void load();
  return pane;
}

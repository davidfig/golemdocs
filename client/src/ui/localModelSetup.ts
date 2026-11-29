// The guided setup of a model on this computer (docs/ai-chat.md, "A model on this computer"), shown in Options › AI under "On
// This Computer" when adding a model. It finds Ollama, says whether it is installed and running (checking again while it is
// shown), opens Ollama's download page, has Ollama download the model recommended for this computer's memory, and makes Golem's
// copy of it with its context window set, so the chat's count of tokens matches what the model reads. The app never runs,
// bundles or installs a model or runtime itself: Ollama does all of that, and the shell only passes the calls on (llm.rs).

import { getLocale, t } from '../i18n/index.ts';
import { h } from './dom.ts';
import { choiceButton } from './dropdown.ts';
import { progressBar } from './progressToast.ts';
import { announce } from './announce.ts';
import { LlmError, ShellTooOldError, type LlmBridge, type LlmProvider, type OllamaStatus } from '../desktop/bridge.ts';
import { setContextSize } from '../chat/contextSetting.ts';
import {
  CHOSEN_MODEL_KEY,
  contextWindow,
  createRequest,
  fitsMemory,
  hasModel,
  installedModels,
  LOCAL_MODELS,
  OLLAMA_BASE_URL,
  PullReader,
  recommendedModel,
  showContextLength,
  showNumCtx,
  type LocalModel,
} from '../chat/localModels.ts';

/** How often Ollama is looked for again while the setup is shown (it may be installed, opened or quit meanwhile). */
const RECHECK_MS = 3000;

const GIB = 1024 ** 3;

/** `bytes` as gigabytes, in the page's language (ollama.com gives sizes in decimal gigabytes; memory is binary). */
function gigabytes(bytes: number, binary = false): string {
  const value = bytes / (binary ? GIB : 1e9);
  return new Intl.NumberFormat(getLocale(), { style: 'unit', unit: 'gigabyte', maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
}

/** Whether a provider is Ollama on this computer. */
export const isOllama = (p: Pick<LlmProvider, 'kind' | 'baseUrl'>): boolean => p.kind === 'openai' && /^http:\/\/(localhost|127\.0\.0\.1):11434(\/|$)/.test(p.baseUrl);

const message = (error: unknown): string => (error instanceof ShellTooOldError ? t('chat.shellTooOld') : error instanceof LlmError ? error.body || `HTTP ${error.status}` : String((error as Error)?.message ?? error));

/**
 * The setup, ready to be put in a form. `changed` is told when it has set up a provider and model, so the list and any open chat
 * read them again. It stops looking for Ollama once it is taken off the page.
 */
export function localModelSetup(llm: LlmBridge, changed: () => void): HTMLElement {
  const status = h('p', { class: 'wm-ai-local-status', attrs: { role: 'status' }, text: t('chat.local.checking') });
  const hint = h('p', { class: 'wm-hint' });
  /** The model to use, once Ollama is running: "Model" and its drop-down, as the other rows of Options are laid out. */
  const modelRow = h('div', { class: 'wm-options-row', attrs: { hidden: '' } });
  const actions = h('div', { class: 'wm-options-row wm-ai-local-actions' });
  const bar = progressBar(t('chat.local.progressLabel'));
  const progressText = h('span', { class: 'wm-hint' });
  const cancel = h('button', { class: 'wm-button', text: t('chat.local.cancel'), attrs: { type: 'button' } });
  const progress = h('div', { class: 'wm-ai-local-progress', attrs: { hidden: '' } }, bar.element, h('div', { class: 'wm-options-row' }, progressText, cancel));
  const el = h('div', { class: 'wm-ai-local' }, h('p', { class: 'wm-hint', text: t('chat.local.intro') }), status, modelRow, hint, actions, progress);

  let busy = false;
  /** What was last shown, so a check that finds nothing new leaves the controls (and the keyboard's place) alone. */
  let shown = '';
  let timer = 0;
  /** How the last download or setup went, shown in place of "Ollama is running" until the next one. */
  let note: string | null = null;

  const show = (key: string, text: string, hintText: string, model: HTMLElement | null, ...buttons: HTMLElement[]) => {
    if (key === shown) return;
    const focused = el.contains(document.activeElement) && !progress.contains(document.activeElement);
    shown = key;
    status.textContent = text;
    hint.textContent = hintText;
    hint.hidden = !hintText;
    modelRow.replaceChildren(...(model ? [h('span', { text: t('chat.local.model') }), model] : []));
    modelRow.hidden = !model;
    actions.replaceChildren(...buttons);
    actions.hidden = !buttons.length;
    if (focused) (actions.querySelector<HTMLElement>('.wm-primary') ?? actions.querySelector('button'))?.focus();
  };

  async function check(): Promise<void> {
    if (busy) return;
    let state: OllamaStatus;
    try {
      state = await llm.ollama.status();
      if (!state || typeof state.installed !== 'boolean') throw new ShellTooOldError();
    } catch (error) {
      // An older app can't do this: say to update it, and stop asking.
      show('error', message(error), '', null);
      return stop();
    }
    if (busy) return;
    if (!state.installed) {
      const get = h('button', { class: 'wm-button wm-primary', text: t('chat.local.get'), attrs: { type: 'button' } });
      get.addEventListener('click', () => void llm.ollama.openDownload().catch((error: unknown) => (status.textContent = message(error))));
      return show('missing', t('chat.local.missing'), t('chat.local.getHint'), null, get);
    }
    if (state.version === null) return show('stopped', t('chat.local.stopped'), '', null);
    let installed: string[] = [];
    try {
      installed = installedModels(await llm.ollama.call('tags'));
    } catch {
      // Listed again on the next check.
    }
    ready(state, installed);
  }

  /** Ollama is running: the model to use, recommended for this computer, and the button that sets it up. */
  function ready(state: OllamaStatus, installed: string[]): void {
    const recommended = recommendedModel(state.memory);
    const key = `ready:${installed.join(',')}:${note}`;
    if (key === shown) return;
    const offered = LOCAL_MODELS.filter((m) => m.id !== recommended.id && fitsMemory(m, state.memory));
    // Models the person downloaded themselves, except Golem's own copies (`qwen3:8b-16k`).
    const own = installed.filter((id) => !/-\d+k$/.test(id) && !LOCAL_MODELS.some((m) => hasModel([m.id], id)));
    const known = (id: string): LocalModel | undefined => LOCAL_MODELS.find((m) => m.id === id);
    const name = (id: string) => {
      const m = known(id);
      if (!m) return id;
      return id === recommended.id ? t('chat.local.recommended', { name: m.name, size: gigabytes(m.size) }) : t('chat.local.sized', { name: m.name, size: gigabytes(m.size) });
    };
    let model = recommended.id;
    const go = h('button', { class: 'wm-button wm-primary', attrs: { type: 'button' } });
    const label = () => {
      const m = known(model);
      go.textContent = hasModel(installed, model) ? t('chat.local.use', { name: m?.name ?? model }) : t('chat.local.download', { name: m?.name ?? model, size: gigabytes(m?.size ?? 0) });
    };
    const choice = choiceButton(
      {
        label: t('chat.local.model'),
        groups: () => [{ values: [recommended.id] }, ...(offered.length + own.length ? [{ heading: t('chat.local.otherModels'), values: [...offered.map((m) => m.id), ...own] }] : [])],
        name,
        width: 280,
      },
      (value) => {
        model = value;
        choice.set(value);
        label();
      },
    );
    choice.set(model);
    label();
    go.addEventListener('click', () => void setUp(model, state));
    const memoryHint = state.memory > 0 ? t('chat.local.memory', { memory: gigabytes(state.memory, true), name: recommended.name }) : '';
    show(key, note ?? t('chat.local.running'), memoryHint, choice.el, go);
  }

  /** Downloads `id` if Ollama hasn't it yet, then makes Golem's copy with its window set and points the chat at it. */
  async function setUp(id: string, state: OllamaStatus): Promise<void> {
    if (busy) return;
    busy = true;
    note = null;
    const name = LOCAL_MODELS.find((m) => m.id === id)?.name ?? id;
    const buttons = [...actions.querySelectorAll('button'), ...modelRow.querySelectorAll('button')];
    buttons.forEach((b) => (b.disabled = true));
    try {
      const installed = installedModels(await llm.ollama.call('tags').catch(() => null));
      if (!hasModel(installed, id) && !(await download(id, name))) return;
      status.textContent = t('chat.local.preparing', { name });
      const details = await llm.ollama.call('show', { model: id });
      const tokens = contextWindow(state.memory, showContextLength(details) ?? LOCAL_MODELS.find((m) => m.id === id)?.maxContext);
      const request = createRequest(id, tokens);
      await llm.ollama.call('create', request);
      // Golem counts tokens against this number: make sure Ollama took it.
      if (showNumCtx(await llm.ollama.call('show', { model: request.model })) !== tokens) throw new Error(t('chat.local.windowRefused'));
      const providers = await llm.providers();
      const provider = providers.find(isOllama) ?? (await llm.save({ kind: 'openai', label: t('chat.local.provider'), baseUrl: OLLAMA_BASE_URL }));
      setContextSize(provider.id, tokens);
      localStorage.setItem(CHOSEN_MODEL_KEY, `${provider.id}\n${request.model}`);
      changed();
      note = t('chat.local.ready', { name, tokens: tokens.toLocaleString(getLocale()) });
      announce(note);
    } catch (error) {
      note = t('chat.local.failed', { name, error: message(error) });
      announce(note, true);
    } finally {
      // Cancel goes with the bar: the keyboard goes back to the setup's button.
      const refocus = progress.contains(document.activeElement);
      busy = false;
      progress.hidden = true;
      buttons.forEach((b) => (b.disabled = false));
      // Drawn again with what happened, and the models Ollama has now.
      status.textContent = note ?? status.textContent;
      shown = '';
      void check().then(() => refocus && actions.querySelector<HTMLElement>('.wm-primary')?.focus());
    }
  }

  /** Has Ollama download `id`, showing its progress; false if it was cancelled. Throws what Ollama said if it failed. */
  async function download(id: string, name: string): Promise<boolean> {
    const request = `ollama-pull-${Date.now()}`;
    const reader = new PullReader();
    let told = 0;
    status.textContent = t('chat.local.downloading', { name });
    bar.set(0);
    progressText.textContent = '';
    progress.hidden = false;
    const stop = () => void llm.cancel(request);
    cancel.addEventListener('click', stop);
    cancel.focus();
    try {
      await llm.ollama.pull(id, request, (line) => {
        const p = reader.read(line);
        if (!p.total) return;
        bar.set(p.done / p.total);
        progressText.textContent = t('chat.local.progress', { done: gigabytes(p.done), total: gigabytes(p.total) });
        // A screen reader hears every quarter, not every line.
        const quarter = Math.floor((p.done / p.total) * 4);
        if (quarter > told && quarter < 4) {
          told = quarter;
          announce(t('chat.local.percent', { name, percent: quarter * 25 }));
        }
      });
    } catch (error) {
      if (error instanceof LlmError && error.cancelled) {
        note = t('chat.local.cancelled');
        announce(note);
        return false;
      }
      throw error;
    } finally {
      cancel.removeEventListener('click', stop);
    }
    if (reader.progress.error) throw new Error(reader.progress.error);
    if (!reader.progress.finished) throw new Error(t('chat.local.incomplete'));
    return true;
  }

  function stop(): void {
    window.clearInterval(timer);
    timer = 0;
  }

  void check();
  timer = window.setInterval(() => {
    if (!el.isConnected) return stop();
    void check();
  }, RECHECK_MS);
  return el;
}

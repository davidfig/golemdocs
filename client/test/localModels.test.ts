// The guided setup of a model on this computer (docs/ai-chat.md): the pick by memory, the window, and reading Ollama's answers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contextWindow, createRequest, fitsMemory, hasModel, installedModels, LOCAL_MODELS, PullReader, recommendedModel, showContextLength, showNumCtx, variantName } from '../src/chat/localModels.ts';

const GIB = 1024 ** 3;

test('one model is recommended by the memory: ~4B for 8 GB, 8B for 16 GB, the 30B mixture of experts from 32 GB', () => {
  assert.equal(recommendedModel(8 * GIB).id, 'qwen3:4b');
  assert.equal(recommendedModel(16 * GIB).id, 'qwen3:8b');
  assert.equal(recommendedModel(24 * GIB).id, 'qwen3:8b');
  assert.equal(recommendedModel(32 * GIB).id, 'qwen3:30b');
  assert.equal(recommendedModel(128 * GIB).id, 'qwen3:30b');
  // Unknown memory: the one that runs anywhere.
  assert.equal(recommendedModel(0).id, 'qwen3:4b');
  // Every recommendation fits the memory it is made for.
  for (const gb of [8, 16, 24, 32, 64]) assert.ok(fitsMemory(recommendedModel(gb * GIB), gb * GIB), `${gb} GB`);
});

test('a model too large for the memory is not offered', () => {
  const big = LOCAL_MODELS.find((m) => m.id === 'qwen3:30b')!;
  assert.equal(fitsMemory(big, 16 * GIB), false);
  assert.equal(fitsMemory(big, 32 * GIB), true);
});

test('the window grows with the memory and never passes what the model takes', () => {
  assert.equal(contextWindow(8 * GIB), 8192);
  assert.equal(contextWindow(16 * GIB), 16_384);
  assert.equal(contextWindow(32 * GIB), 32_768);
  assert.equal(contextWindow(64 * GIB), 65_536);
  assert.equal(contextWindow(64 * GIB, 40_960), 40_960);
  assert.equal(contextWindow(0), 8192);
});

test("Golem's copy of a model is named for its window, and made from the model with num_ctx set", () => {
  assert.equal(variantName('qwen3:8b', 16_384), 'qwen3:8b-16k');
  assert.equal(variantName('llama3', 8192), 'llama3:latest-8k');
  assert.deepEqual(createRequest('qwen3:8b', 16_384), { model: 'qwen3:8b-16k', from: 'qwen3:8b', parameters: { num_ctx: 16_384 }, stream: false });
});

test("Ollama's lists and model details are read", () => {
  const tags = { models: [{ name: 'qwen3:8b', size: 1 }, { name: 'llama3:latest' }, { nope: 1 }] };
  assert.deepEqual(installedModels(tags), ['qwen3:8b', 'llama3:latest']);
  assert.deepEqual(installedModels(null), []);
  assert.equal(hasModel(installedModels(tags), 'qwen3:8b'), true);
  assert.equal(hasModel(installedModels(tags), 'llama3'), true);
  assert.equal(hasModel(installedModels(tags), 'qwen3:4b'), false);
  assert.equal(showContextLength({ model_info: { 'general.architecture': 'qwen3', 'qwen3.context_length': 40_960 } }), 40_960);
  assert.equal(showContextLength({}), undefined);
  assert.equal(showNumCtx({ parameters: 'num_ctx                        16384\nstop "<|im_end|>"' }), 16_384);
  assert.equal(showNumCtx({ parameters: 'temperature 0.6' }), undefined);
});

test("a download's progress counts every file, never runs back, and ends on success", () => {
  const reader = new PullReader();
  assert.deepEqual(reader.read('{"status":"pulling manifest"}'), { done: 0, total: 0, status: 'pulling manifest', finished: false });
  reader.read('{"status":"pulling a","digest":"a","total":1000}');
  assert.deepEqual(reader.read('{"status":"pulling a","digest":"a","total":1000,"completed":400}'), { done: 400, total: 1000, status: 'pulling a', finished: false });
  reader.read('{"status":"pulling b","digest":"b","total":100,"completed":50}');
  assert.equal(reader.progress.done, 450);
  assert.equal(reader.progress.total, 1100);
  // A line without `completed` for a file under way keeps what it had.
  reader.read('{"status":"pulling a","digest":"a","total":1000}');
  assert.equal(reader.progress.done, 450);
  reader.read('not json');
  reader.read('{"status":"verifying sha256 digest"}');
  assert.deepEqual(reader.read('{"status":"success"}'), { done: 1100, total: 1100, status: 'success', finished: true });
  assert.equal(new PullReader().read('{"error":"pull model manifest: file does not exist"}').error, 'pull model manifest: file does not exist');
});

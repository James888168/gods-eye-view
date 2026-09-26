import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GEMINI_ACTION_NAMES,
  createGeminiTools,
} from './geminiTools.js';

test('Gemini tools expose only the Phase 1 GEV actions', () => {
  const tools = createGeminiTools();
  const declarations = tools[0].functionDeclarations;

  assert.deepEqual(
    declarations.map(({ name }) => name),
    [...GEMINI_ACTION_NAMES],
  );
  assert.equal(tools.length, 1);
  assert.equal(declarations[0].name, 'fly_to_location');
  assert.equal(declarations[0].parametersJsonSchema.type, 'object');
  assert.equal(declarations[1].name, 'zoom_to_globe');
  assert.equal(declarations[2].name, 'set_layer_visibility');
});

test('Gemini tool conversion does not use the OpenAI tool envelope', () => {
  const declaration = createGeminiTools()[0].functionDeclarations[0];

  assert.equal('type' in declaration, false);
  assert.equal('parameters' in declaration, false);
  assert.equal(typeof declaration.parametersJsonSchema, 'object');
});

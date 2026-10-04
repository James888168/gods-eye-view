import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GEMINI_ACTION_NAMES,
  createGeminiTools,
} from './geminiTools.js';
import { GEMINI_SYSTEM_INSTRUCTION } from './geminiInstructions.js';

test('Gemini tools expose the Phase 1.2 actions and router fallback', () => {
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
  assert.equal(declarations[3].name, 'orbit_around_target');
  assert.equal(declarations[4].name, 'control_cctv');
  assert.equal(declarations[5].name, 'unsupported_action');
  assert.deepEqual(declarations[5].parametersJsonSchema.required, ['reason']);
});

test('Gemini tool conversion does not use the OpenAI tool envelope', () => {
  const declaration = createGeminiTools()[0].functionDeclarations[0];

  assert.equal('type' in declaration, false);
  assert.equal('parameters' in declaration, false);
  assert.equal(typeof declaration.parametersJsonSchema, 'object');
});

test('Gemini tool descriptions state the required command triggers', () => {
  const declarations = createGeminiTools()[0].functionDeclarations;

  assert.match(
    declarations[0].description,
    /must use fly_to_location.*帶我去/i,
  );
  assert.match(
    declarations[1].description,
    /must use zoom_to_globe.*回到地球全景/i,
  );
  assert.match(
    declarations[2].description,
    /must use set_layer_visibility.*打開.*Live Flights/i,
  );
  assert.match(
    declarations[3].description,
    /must use orbit_around_target.*台北 101/i,
  );
  assert.match(
    declarations[4].description,
    /must use control_cctv.*nearby.*nearest/i,
  );
  assert.deepEqual(
    declarations[4].parametersJsonSchema.properties.mode.enum,
    ['nearby', 'nearest'],
  );
  assert.equal(
    declarations[4].parametersJsonSchema.properties.locationQuery.type,
    'string',
  );
  assert.match(
    declarations[5].description,
    /unsupported_action.*尚未支援/i,
  );
});

test('Gemini Live instructions defer app commands to the router', () => {
  assert.match(GEMINI_SYSTEM_INSTRUCTION, /not a navigation route planner/i);
  assert.match(GEMINI_SYSTEM_INSTRUCTION, /separate command router/i);
  assert.match(GEMINI_SYSTEM_INSTRUCTION, /finalized user transcript/i);
  assert.match(GEMINI_SYSTEM_INSTRUCTION, /do not claim an app action is completed/i);
});

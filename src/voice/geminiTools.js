import { GEV_ACTION_SCHEMAS } from './actionSchemas.js';

export const GEMINI_ACTION_NAMES = Object.freeze([
  'fly_to_location',
  'zoom_to_globe',
  'set_layer_visibility',
]);

const GEMINI_ACTION_DESCRIPTIONS = Object.freeze({
  fly_to_location:
    "Fly the God's Eye View camera to a city, landmark, or place requested by the user.",
  zoom_to_globe:
    'Reset the camera to the whole-Earth globe view when the user asks to reset or see the entire globe.',
  set_layer_visibility:
    'Enable or disable one data layer when the user explicitly asks to open, close, show, hide, turn on, or turn off that layer.',
});

function schemaFor(name, schemas) {
  const schema = schemas.find((candidate) => candidate.name === name);
  if (!schema) throw new TypeError(`Unknown GEV action schema: ${name}`);
  return schema;
}

/** Convert the canonical GEV schemas to Gemini function declarations. */
export function createGeminiTools({ schemas = GEV_ACTION_SCHEMAS } = {}) {
  return [
    {
      functionDeclarations: GEMINI_ACTION_NAMES.map((name) => {
        const schema = schemaFor(name, schemas);
        return {
          name,
          description: GEMINI_ACTION_DESCRIPTIONS[name],
          parametersJsonSchema: schema.parameters,
        };
      }),
    },
  ];
}

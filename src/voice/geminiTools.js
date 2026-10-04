import { GEMINI_ACTION_SCHEMAS, GEV_ACTION_SCHEMAS } from './actionSchemas.js';

export const GEMINI_ACTION_NAMES = Object.freeze([
  'fly_to_location',
  'zoom_to_globe',
  'set_layer_visibility',
  'orbit_around_target',
  'control_cctv',
  'unsupported_action',
]);

const GEMINI_ACTION_DESCRIPTIONS = Object.freeze({
  fly_to_location:
    "MUST use fly_to_location when the user asks in English or Chinese to go to, fly to, move to, or show a city, landmark, or place (for example, 「帶我去台北 101」). This moves the God's Eye View camera; do not answer with navigation directions or route planning instead.",
  zoom_to_globe:
    'MUST use zoom_to_globe when the user asks to return to the whole-Earth view, reset the globe, or zoom out to the entire Earth (for example, 「回到地球全景」 or 「重設地球視角」).',
  set_layer_visibility:
    'MUST use set_layer_visibility when the user asks to 開啟、打開、關閉、顯示、隱藏、啟用或停用 a data layer (for example, 「打開 Live Flights」 means layerId "flights" and enabled true).',
  orbit_around_target:
    'MUST use orbit_around_target when the user asks to orbit, circle, or rotate around a current target or place (for example, 「繞著台北 101 轉一圈」). Use degrees 360 and duration 8 when the user does not specify them.',
  control_cctv:
    'MUST use control_cctv for Taiwan CCTV requests. Use mode "nearby" for 「顯示這附近的 CCTV」, 「顯示附近的道路攝影機」, 「顯示永和附近的省道 CCTV」, or 「顯示附近監視器」; use mode "nearest" for 「打開最近的 CCTV」, 「打開最近的道路攝影機」, or 「打開永和最近的公路 CCTV」. When the request names a place, preserve it in locationQuery so the app resolves that place before selecting cameras. This reuses the existing live viewer.',
  unsupported_action:
    'MUST use unsupported_action when no provided function can safely complete the user request (for example, 「幫我讓天空下雪」). Never force an unsupported request into the closest action; the app will show 「目前這個操作尚未支援。」.',
});

const GEMINI_ROUTER_SCHEMAS = Object.freeze({
  control_cctv: {
    name: 'control_cctv',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        mode: {
          type: 'string',
          enum: ['nearby', 'nearest'],
        },
        locationQuery: {
          type: 'string',
          maxLength: 120,
        },
      },
      required: ['mode'],
    },
  },
  unsupported_action: {
    name: 'unsupported_action',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        reason: {
          type: 'string',
          maxLength: 240,
        },
      },
      required: ['reason'],
    },
  },
});

function schemaFor(name, schemas) {
  const schema = schemas.find((candidate) => candidate.name === name);
  if (!schema) throw new TypeError(`Unknown GEV action schema: ${name}`);
  return schema;
}

/** Convert the canonical GEV schemas to Gemini function declarations. */
export function createGeminiTools({
  schemas = [...GEV_ACTION_SCHEMAS, ...GEMINI_ACTION_SCHEMAS],
} = {}) {
  return [
    {
      functionDeclarations: GEMINI_ACTION_NAMES.map((name) => {
        const schema = GEMINI_ROUTER_SCHEMAS[name] || schemaFor(name, schemas);
        return {
          name,
          description: GEMINI_ACTION_DESCRIPTIONS[name],
          parametersJsonSchema: schema.parameters,
        };
      }),
    },
  ];
}

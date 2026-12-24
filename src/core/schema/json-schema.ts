import { z } from 'zod';
import { assetRecord } from './asset.js';
import { type TypedBlock, blockBodies } from './blocks.js';
import { editList } from './edit-list.js';
import { settingsSchema } from '../settings/schema.js';
import { envelope, knownEvent } from './event.js';
import { designSpec } from './design.js';
import { mixSpec } from './mix.js';
import { modelFile } from './models.js';
import { toolEntry } from './registry.js';

type JsonSchema = Record<string, unknown>;

// A sub-schema without its own `$schema`: the dialect is named once, at the top of the file.
function toJson(schema: z.ZodType): JsonSchema {
  const json: JsonSchema = z.toJSONSchema(schema, { io: 'input' });
  delete json['$schema'];
  return json;
}

/*
 * The event schema matches what the reader accepts: a known type with its data, or a valid
 * envelope whose type is not a known type, with any data. The known-type list comes from the
 * same union, so a new event type moves out of the second branch on its own.
 */
function eventJsonSchema(): JsonSchema {
  const knownTypes = knownEvent.options.map((option) => option.shape.type.value);
  const unknown = toJson(envelope) as { properties: Record<string, JsonSchema> };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'my-creative-studio event',
    description: [
      'One line of .my-creative-studio/events.jsonl (run format v1).',
      'Forward compatibility: a newer writer can add event types within v1.',
      'A line with a valid envelope and a type that is not listed here is valid;',
      'a reader keeps it and does not fail on it.',
      'A listed type must carry the data of that type.',
    ].join(' '),
    anyOf: [
      toJson(knownEvent),
      {
        ...unknown,
        properties: {
          ...unknown.properties,
          type: { ...unknown.properties['type'], not: { enum: knownTypes } },
        },
      },
    ],
  };
}

/*
 * The blocks schema checks the `data` of a `doc.put` event: each typed block's body is in
 * `$defs`, and an if/then picks it by `block`. A block type with no entry keeps any body.
 */
function blocksJsonSchema(): JsonSchema {
  const blocks = Object.keys(blockBodies) as TypedBlock[];
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'my-creative-studio composed block bodies',
    description: [
      'The data of a doc.put event (run format v1): the body of each composed block type,',
      'by type, in $defs. A block type that is not listed here keeps any body;',
      'the studio page shows it as a plain card.',
      'In a storyboard row, in_s and out_s come together and out_s is greater than in_s;',
      'the deliverable of a row is the id of one of the deliverables of the plan.',
    ].join(' '),
    type: 'object',
    required: ['block', 'id', 'body'],
    properties: {
      block: { type: 'string', minLength: 1 },
      id: { type: 'string', minLength: 1 },
      title: { type: 'string' },
      body: {},
    },
    allOf: blocks.map((block) => ({
      if: { properties: { block: { const: block } } },
      then: { properties: { body: { $ref: `#/$defs/${block}` } } },
    })),
    $defs: Object.fromEntries(blocks.map((block) => [block, toJson(blockBodies[block])])),
  };
}

/**
 * Renders the JSON Schema files of the run format, by file name, as the text that goes into the
 * `schemas/` folder. They come from the same zod schemas the CLI uses.
 */
export function renderJsonSchemas(): Record<string, string> {
  const files: Record<string, JsonSchema> = {
    'event.schema.json': eventJsonSchema(),
    'blocks.schema.json': blocksJsonSchema(),
    'asset.schema.json': z.toJSONSchema(
      assetRecord.meta({
        title: 'my-creative-studio asset record',
        description: 'One line of .my-creative-studio/assets.jsonl (run format v1).',
      }),
      { io: 'input' },
    ),
    'registry.schema.json': z.toJSONSchema(
      toolEntry.meta({
        title: 'my-creative-studio tool registry entry',
        description: 'One file data/tools/<id>.json: a tool that mycs run <id> starts.',
      }),
      { io: 'input' },
    ),
    'edit-list.schema.json': z.toJSONSchema(
      editList.meta({
        title: 'my-creative-studio edit list',
        description:
          'The edit list that mycs run video.assemble renders into a version: clips with in and out, transitions, title cards, overlays and sound tracks, at one frame size and rate.',
      }),
      { io: 'input' },
    ),
    'design.schema.json': z.toJSONSchema(
      designSpec.meta({
        title: 'my-creative-studio design spec',
        description:
          'The layout file that mycs run design.render --spec <file> draws: canvas, layers (image, shape, text) and carousel slides.',
      }),
      { io: 'input' },
    ),
    'models.schema.json': z.toJSONSchema(
      modelFile.meta({
        title: 'my-creative-studio paid model list',
        description:
          'data/models.json: the paid models, their inputs, limits and cost model, each price with its source and the day it was checked. A drop-in <home>/models/<id>.json holds one entry of models[].',
      }),
      { io: 'input' },
    ),
    'settings.schema.json': z.toJSONSchema(
      settingsSchema.meta({
        title: 'my-creative-studio settings',
        description: [
          "settings.json in the studio home folder or in a project's .my-creative-studio folder.",
          'hooks, keys_command, reviewer_command and share are read only from the home folder.',
        ].join(' '),
      }),
      { io: 'input' },
    ),
    'mix.schema.json': z.toJSONSchema(
      mixSpec.meta({
        title: 'my-creative-studio mix spec',
        description:
          'The file that mycs run audio.mix --spec <file> mixes: voice, music and effect tracks on one timeline, the ducking of the music under the speech of the voices, and the target loudness.',
      }),
      { io: 'input' },
    ),
  };
  return Object.fromEntries(
    Object.entries(files).map(([name, schema]) => [name, `${JSON.stringify(schema, null, 2)}\n`]),
  );
}

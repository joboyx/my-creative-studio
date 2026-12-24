import { z } from 'zod';
import { GATES } from '../rules/gates.js';
import { craftNoteId } from './craft.js';
import type { Stage } from './event.js';

/**
 * The kinds of media a brief can bring in (`inputs`) or ask for (`outputs`). A brief always has
 * `text` (the brief itself).
 */
export const MEDIA_KINDS = ['video', 'audio', 'image', 'text', '3d'] as const;

/**
 * A kind of media.
 */
export type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * The page layouts of the stages W3 to W5 (the five job shapes).
 */
export const LAYOUTS = ['batch', 'storyboard', 'clock', 'edit-room', 'rounds'] as const;

/**
 * The run sizes: which stages a run goes through.
 */
export const SIZES = ['quick', 'standard', 'full'] as const;

/**
 * A workflow or sub-workflow name: lowercase words joined by `-`, the file name without `.md`.
 */
export const workflowName = z
  .string()
  .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, 'must be lowercase words joined by -, such as clips');

/**
 * An output of a workflow or a brief: a media kind, with an aspect for a picture
 * (`video:9x16`, `image:1x1`). No aspect means any aspect.
 */
export const mediaOutput = z
  .string()
  .regex(
    /^(video|audio|image|3d)(:[1-9]\d*x[1-9]\d*)?$/,
    'must be video, audio, image or 3d, with an aspect such as video:9x16 when it matters',
  );

/**
 * A tool capability of the registry (`data/tools/*.json` `capability`), such as `video.edit`.
 */
export const capabilityName = z
  .string()
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$/, 'must be a capability such as video.edit');

/**
 * How many real runs passed with the workflow: `0 real runs` until one does.
 */
export const provenRuns = z
  .string()
  .regex(/^\d+ real runs?$/, 'must be "<n> real runs", such as "0 real runs"');

const STEP = /^(W[0-7]): *(\S.*?) +-> +(\S.*)$/;

/**
 * One step of a workflow as its header writes it: `W2: Choose the moments -> the scored moments`.
 */
export const workflowStep = z
  .string()
  .regex(
    STEP,
    'must be "<stage>: <the step> -> <what the user sees from it>", such as "W2: Choose the moments -> the scored moments"',
  );

/**
 * Reads one step of a workflow header (`workflowStep`): its stage, its plain name and what the
 * user sees from it.
 */
export function parseWorkflowStep(step: string): { stage: Stage; name: string; expect: string } {
  const [, stage, name, expect] = STEP.exec(step)!;
  return { stage: stage as Stage, name: name!, expect: expect! };
}

/**
 * The header of a workflow file (`workflows/<name>.md`): what `mycs workflow find` matches and
 * `mycs workflow show` reports. `part` is what one part of the job is called, and several;
 * `steps` gives each stage the workflow uses in plain words (a workflow of the user may have
 * neither). `capabilities` are the registry capabilities the production chain uses; `needs` names
 * capabilities the studio has no tool for yet; `craft` names the craft notes the steps link.
 */
export const workflowHeader = z.strictObject({
  name: workflowName,
  summary: z.string().min(1),
  inputs: z.array(z.enum(MEDIA_KINDS)).min(1),
  outputs: z.array(mediaOutput).min(1),
  size: z.enum(SIZES),
  layout: z.enum(LAYOUTS),
  part: z
    .array(z.string().min(1))
    .length(2, 'must be the word for one part and for many, such as [clip, clips]')
    .optional(),
  steps: z
    .array(workflowStep)
    .min(1)
    .refine(
      (steps) => new Set(steps.map((step) => step.slice(0, 2))).size === steps.length,
      'must name each stage once',
    )
    .optional(),
  gates: z.array(z.enum(GATES)).optional(),
  'sub-workflows': z.array(workflowName).optional(),
  capabilities: z.array(capabilityName).min(1),
  needs: z.array(capabilityName).optional(),
  craft: z.array(craftNoteId).optional(),
  checks: z.string().min(1).optional(),
  proven: provenRuns,
});

/**
 * The header of a workflow.
 */
export type WorkflowHeader = z.infer<typeof workflowHeader>;

/**
 * The header of a sub-workflow file (`workflows/sub/<name>.md`): a shared part of several
 * workflows, such as `transcribe`.
 */
export const subWorkflowHeader = z.strictObject({
  name: workflowName,
  summary: z.string().min(1),
  capabilities: z.array(capabilityName).optional(),
  needs: z.array(capabilityName).optional(),
  craft: z.array(craftNoteId).optional(),
});

/**
 * The header of a sub-workflow.
 */
export type SubWorkflowHeader = z.infer<typeof subWorkflowHeader>;

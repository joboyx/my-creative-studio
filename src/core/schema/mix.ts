import { z } from 'zod';
import { assetId } from './ids.js';

/**
 * What a track is in a mix. Voice tracks key the ducking of the music; sound effects are not
 * ducked.
 */
export const mixRole = z.enum(['voice', 'music', 'sfx']);

/**
 * The role of a track in a mix.
 */
export type MixRole = z.infer<typeof mixRole>;

/**
 * The level of each role under the voice when a track gives no `gain_db`, in dB: every track is
 * first levelled to the same loudness, then moved by its gain. A music bed sits 18 dB under the
 * voice and an effect 8 dB under it.
 */
export const ROLE_GAIN_DB: Record<MixRole, number> = { voice: 0, music: -18, sfx: -8 };

const seconds = z.number().nonnegative();

/**
 * The fade at each edge of a track's segments when `edge_fade_ms` is absent, in milliseconds:
 * long enough that a cut on a loud bed does not click, short enough to keep the word next to it.
 */
export const EDGE_FADE_MS = 30;

/**
 * One part of an asset that a track plays, in seconds of the asset.
 */
export const mixSegment = z.strictObject({
  from: seconds.describe('Where the part starts, in seconds of the asset.'),
  to: seconds.describe('Where the part ends, in seconds of the asset.'),
});

/**
 * A range of a track's asset that plays quieter, or not at all: a muted word or a duck.
 */
export const mixMute = z.strictObject({
  from: seconds.describe(
    'Where the mute starts, in seconds of the asset: the range is at its level from this sample.',
  ),
  to: seconds.describe('Where the mute ends, in seconds of the asset.'),
  db: z
    .number()
    .min(-100)
    .max(0)
    .default(-100)
    .describe('The gain inside the range, in dB: -100 is silence, -35 a deep duck.'),
  ramp_ms: z
    .number()
    .min(1)
    .max(500)
    .default(20)
    .describe('The ramp down before the range and up after it, in milliseconds.'),
});

/**
 * One track of a mix: an audio asset (or a video with sound), placed on the mix timeline.
 */
export const mixTrack = z.strictObject({
  asset: assetId.describe('The asset id of an audio file or a video with sound.'),
  role: mixRole,
  at: seconds.default(0).describe('Where the track starts on the mix timeline, in seconds.'),
  from: seconds.default(0).describe('Where in the asset the track starts playing, in seconds.'),
  to: seconds
    .optional()
    .describe('Where in the asset the track stops, in seconds; the end of the asset when absent.'),
  segments: z
    .array(mixSegment)
    .min(1)
    .optional()
    .describe(
      'The parts of the asset to play, in order, joined end to end at sample precision (the cuts of a clip); with segments, leave out from and to.',
    ),
  edge_fade_ms: z
    .number()
    .min(0)
    .max(500)
    .optional()
    .describe(
      `The fade out before and the fade in after each edge of the segments, in milliseconds: ${EDGE_FADE_MS} when absent; 0 is a hard cut.`,
    ),
  mutes: z
    .array(mixMute)
    .optional()
    .describe(
      'Ranges of the asset to mute or duck at sample precision (a swear), in seconds of the asset.',
    ),
  gain_db: z
    .number()
    .min(-60)
    .max(12)
    .optional()
    .describe(
      'The level against the voice, in dB, after every track is levelled to the same loudness: voice 0, music -18 and sfx -8 when absent.',
    ),
  fade_in: seconds.optional().describe('The fade in, in seconds: 1 for music, 0 else.'),
  fade_out: seconds
    .optional()
    .describe('The fade out at the end of the track, in seconds: 2 for music, 0 else.'),
  loop: z
    .boolean()
    .default(false)
    .describe('Repeat the track (a music bed shorter than the mix) until the mix ends.'),
});

/**
 * One track of a mix spec, with its defaults filled in.
 */
export type MixTrack = z.infer<typeof mixTrack>;

/**
 * A mix spec: the file `mycs run audio.mix --spec <file>` reads. The speech of the voices keys
 * the ducking of the music; the whole mix is brought to a target loudness under a true-peak ceiling.
 */
export const mixSpec = z
  .strictObject({
    $schema: z.string().optional(),
    length_s: z
      .number()
      .positive()
      .optional()
      .describe(
        'The length of the mix in seconds; when absent, where the last voice or effect ends (or the longest track, with no voice or effect).',
      ),
    lufs: z
      .number()
      .min(-40)
      .max(-5)
      .default(-16)
      .describe('The integrated loudness of the mix, in LUFS.'),
    true_peak: z
      .number()
      .min(-9)
      .max(0)
      .default(-1)
      .describe('The true-peak ceiling of the mix, in dBTP.'),
    duck: z
      .strictObject({
        depth_db: z
          .number()
          .min(0)
          .max(40)
          .default(12)
          .describe('How far the music dips under speech, in dB; 0 turns ducking off.'),
        attack_ms: z.number().min(1).max(2000).default(50),
        release_ms: z.number().min(10).max(5000).default(400),
      })
      .prefault({})
      .describe('Ducking of the music under the speech of the voices.'),
    tracks: z.array(mixTrack).min(1),
  })
  .superRefine((spec, context) => {
    const after = (path: (string | number)[], range: { from: number; to: number }) => {
      if (range.to <= range.from) {
        context.addIssue({ code: 'custom', path, message: 'must be greater than from' });
      }
    };
    spec.tracks.forEach((track, index) => {
      if (track.to !== undefined)
        after(['tracks', index, 'to'], { from: track.from, to: track.to });
      if (track.segments !== undefined && (track.from !== 0 || track.to !== undefined)) {
        context.addIssue({
          code: 'custom',
          path: ['tracks', index, 'segments'],
          message: 'leave out from and to: the segments say what the track plays',
        });
      }
      track.segments?.forEach((segment, part) =>
        after(['tracks', index, 'segments', part, 'to'], segment),
      );
      // A mute must reach a part that plays, or it mutes nothing and its check cannot run.
      const parts = track.segments ?? [{ from: track.from, to: track.to ?? Infinity }];
      track.mutes?.forEach((mute, part) => {
        after(['tracks', index, 'mutes', part, 'to'], mute);
        if (!parts.some((segment) => mute.from < segment.to && mute.to > segment.from)) {
          context.addIssue({
            code: 'custom',
            path: ['tracks', index, 'mutes', part],
            message: 'is in no part the track plays',
          });
        }
      });
    });
  });

/**
 * A mix spec with its defaults filled in.
 */
export type MixSpec = z.infer<typeof mixSpec>;

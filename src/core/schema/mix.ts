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
    spec.tracks.forEach((track, index) => {
      if (track.to !== undefined && track.to <= track.from) {
        context.addIssue({
          code: 'custom',
          path: ['tracks', index, 'to'],
          message: 'must be greater than from',
        });
      }
    });
  });

/**
 * A mix spec with its defaults filled in.
 */
export type MixSpec = z.infer<typeof mixSpec>;

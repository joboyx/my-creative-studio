import { z } from 'zod';

const time = z.number().nonnegative();

/**
 * The beats file that `mycs run audio.beats` writes: the tempo, the beat and downbeat times in
 * seconds, and the onset strength at each beat (0 to 1), so cuts can land on beats and bars.
 */
export const beatsFile = z.object({
  tempo_bpm: z.number().nonnegative(),
  beats_per_bar: z.number().int().positive(),
  duration_s: z.number().positive(),
  beats: z.array(time),
  downbeats: z.array(time),
  strength: z.array(z.number().min(0).max(1)),
});

/**
 * A beats file.
 */
export type BeatsFile = z.infer<typeof beatsFile>;

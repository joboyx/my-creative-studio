import { z } from 'zod';

/**
 * One spoken word with its start and end in seconds from the start of the source, and the
 * probability the speech model gave it (0 to 1).
 */
export const transcriptWord = z.object({
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  word: z.string(),
  prob: z.number().min(0).max(1),
});

/**
 * One segment of speech (about a sentence): its times in seconds, its text and its words.
 */
export const transcriptSegment = z.object({
  start: z.number().nonnegative(),
  end: z.number().nonnegative(),
  text: z.string(),
  words: z.array(transcriptWord),
});

/**
 * A transcript: the file that `mycs run speech.transcribe` makes. `language` is the language
 * code the speech model used (given or detected); `duration_s` is the length of the decoded
 * source audio.
 */
export const transcript = z.object({
  language: z.string().min(1),
  duration_s: z.number().positive(),
  segments: z.array(transcriptSegment),
});

/**
 * A transcript.
 */
export type Transcript = z.infer<typeof transcript>;

/**
 * One spoken word of a transcript.
 */
export type TranscriptWord = z.infer<typeof transcriptWord>;

/**
 * One segment of a transcript.
 */
export type TranscriptSegment = z.infer<typeof transcriptSegment>;

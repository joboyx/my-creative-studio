import { describe, expect, it } from 'vitest';
import { checkBlockBody } from '../../src/core/index.js';

const clip = {
  id: 'c1',
  title: 'The lighthouse keeper',
  in_s: 62.5,
  out_s: 91,
  hook: 'Nobody had seen the light go out in forty years',
  why: 'A complete story in under 30 seconds',
  crop_x: 0.4,
};

describe('composed block bodies', () => {
  it.each([
    ['brief', { goal: 'Short clips from a lecture', questions: [{ text: 'Which platform?' }] }],
    ['concepts', { concepts: [{ id: 'k1', title: 'Night drive', pitch: 'A city at 3 am' }] }],
    ['storyboard', { rows: [clip, { ...clip, id: 'c2', crop_x: undefined }] }],
    ['storyboard', { rows: [{ id: 'poster', title: 'The poster, 2:3' }] }],
    [
      'storyboard',
      {
        rows: [{ id: 'scene-1', title: 'The harbour', deliverable: 'film' }],
        deliverables: [{ id: 'film', title: 'The last ferry', length_s: 24 }],
      },
    ],
    ['card', '# Notes\n\nThe pilot sets the house style.'],
    ['html', '<!doctype html><title>Timeline</title>'],
  ])('accepts a valid %s body', (block, body) => {
    expect(checkBlockBody(block, body)).toEqual({ ok: true });
  });

  it('keeps fields a newer agent adds', () => {
    expect(checkBlockBody('brief', { goal: 'Launch', tone: 'warm' })).toEqual({ ok: true });
  });

  it.each([
    ['brief', { audience: 'students' }, 'goal'],
    ['concepts', { concepts: [] }, 'concepts'],
    ['storyboard', { rows: [{ ...clip, out_s: 60 }] }, 'rows[0].out_s'],
    ['storyboard', { rows: [{ ...clip, crop_x: 1.5 }] }, 'rows[0].crop_x'],
    ['storyboard', { rows: [{ ...clip, hook: '' }] }, 'rows[0].hook'],
    ['storyboard', { rows: [{ ...clip, out_s: undefined }] }, 'rows[0].out_s'],
    ['storyboard', { rows: [clip, { ...clip, in_s: undefined }] }, 'rows[1].out_s'],
    ['storyboard', { rows: [{ ...clip, deliverable: 'film' }] }, 'rows[0].deliverable'],
    ['card', { markdown: '# Notes' }, 'expected string'],
  ])('rejects a bad %s body and names the field', (block, body, field) => {
    const check = checkBlockBody(block, body);

    expect(check.ok).toBe(false);
    expect(check.ok ? '' : check.problems).toContain(field);
  });

  it('asks for both times or neither', () => {
    expect(checkBlockBody('storyboard', { rows: [{ ...clip, out_s: undefined }] })).toEqual({
      ok: false,
      problems: expect.stringContaining('give both in_s and out_s, or neither'),
    });
  });

  it('names the files of the plan when a row names one it does not list', () => {
    const deliverables = [
      { id: 'film', title: 'The film', length_s: 60 },
      { id: 'loop', title: 'The loop', length_s: 6 },
    ];
    const body = { rows: [{ ...clip, deliverable: 'movie' }], deliverables };
    expect(checkBlockBody('storyboard', body)).toEqual({
      ok: false,
      problems: expect.stringContaining(
        '"movie" is not in the deliverables of this plan (film, loop): name one of them, or add it there',
      ),
    });
    expect(checkBlockBody('storyboard', { rows: body.rows })).toEqual({
      ok: false,
      problems: expect.stringContaining('(it has none)'),
    });
  });

  it('says out_s must be greater than in_s', () => {
    expect(checkBlockBody('storyboard', { rows: [{ ...clip, out_s: clip.in_s }] })).toEqual({
      ok: false,
      problems: expect.stringContaining('out_s must be greater than in_s'),
    });
  });

  it.each([
    ['script', 'VO: The light went out.'],
    ['moodboard', { anything: [1, 2] }],
  ])('accepts any body for the %s block, which has no body schema', (block, body) => {
    expect(checkBlockBody(block, body)).toEqual({ ok: true });
  });
});

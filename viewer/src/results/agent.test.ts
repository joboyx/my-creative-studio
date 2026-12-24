import { describe, expect, it } from 'vitest';
import type { Listening } from '../data/api.js';
import { Job } from '../now/job-fixture.js';
import { handOverText, noteReach } from './agent.js';
import { openNoteIds } from './model.js';

const NOBODY: Listening = { listening: false, handed: [] };

/*
 * What the page says `minutes` after the last line of the log.
 */
const reach = (job: Job, listening: Listening | null = NOBODY, minutes = 1, quietMinutes = 15) =>
  noteReach({
    state: job.state(),
    events: job.log.events,
    open: openNoteIds(job.state()),
    listening,
    now: Date.parse(job.log.events.at(-1)!.at) + minutes * 60_000,
    quietMinutes,
  });
const ended = () => new Job().version('clip-1', 1).end();
const reopened = () => ended().note('as_clip-1_v1', 'Louder').reopen('Louder');

describe('who has the note', () => {
  it('is nobody after the end, however fresh the last word of the agent is', () => {
    expect(reach(reopened(), NOBODY, 0)).toBe('nobody');
  });

  it('is the agent that waits, the one that took it, and the one that works again', () => {
    expect(reach(reopened(), { listening: true, handed: [] })).toBe('has-it');
    expect(reach(reopened(), { listening: false, handed: ['n_6'] })).toBe('has-it');
    expect(reach(reopened().enters({ stage: 'W5' }))).toBe('has-it');
    expect(reach(reopened().starts('wk_1', { title: 'Cut it again' }), NOBODY, 500)).toBe('has-it');
  });

  it('is not the agent that took an earlier note only', () => {
    const job = reopened().note('as_clip-1_v1', 'Shorter');
    expect(reach(job, { listening: false, handed: ['n_6'] })).toBe('nobody');
  });

  it('is nobody again once the working agent went quiet', () => {
    const job = reopened().enters({ stage: 'W5' });
    expect(reach(job, NOBODY, 14)).toBe('has-it');
    expect(reach(job, NOBODY, 16)).toBe('nobody');
    expect(reach(job, NOBODY, 14, 0)).toBe('has-it');
  });

  it('waits for the answer while a question is open', () => {
    const job = new Job().version('clip-1', 1).note('as_clip-1_v1', 'Louder');
    job.log.add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] });
    expect(reach(job, { listening: true, handed: [] })).toBe('with-answer');
    expect(reach(job, NOBODY, 60)).toBe('nobody');
  });

  it('is final on a stopped job, and nothing to say with no open note or no answer yet', () => {
    const job = new Job().version('clip-1', 1);
    job.log.add('run.stop', 'user', {});
    expect(reach(job.note('as_clip-1_v1', 'Louder'), null)).toBe('stopped');
    expect(reach(ended())).toBeNull();
    expect(reach(reopened(), null)).toBeNull();
  });
});

it('hands the job over with its folder, its name and the command', () => {
  expect(handOverText('/work/harbour', 'r2', 'Harbour job')).toBe(
    'In the folder /work/harbour, the my-creative-studio job “Harbour job” (run r2) has a new note from me. Run "mycs wait --run r2" there, make the change and answer the note.',
  );
});

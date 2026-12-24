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

  it('is the agent that waits, and the one that took it', () => {
    expect(reach(reopened(), { listening: true, handed: [] })).toBe('has-it');
    expect(reach(reopened(), { listening: false, handed: ['n_6'] })).toBe('has-it');
  });

  it('is not yet the agent that works on: it reads the note at its next step', () => {
    const going = () => new Job().version('clip-1', 1).note('as_clip-1_v1', 'Louder');
    expect(reach(going())).toBe('working');
    expect(reach(reopened().enters({ stage: 'W5' }))).toBe('working');
    const tool = () => reopened().starts('wk_1', { title: 'Cut it again', tool: 'video.cut' });
    expect(reach(tool(), NOBODY, 500)).toBe('working');
    // A tool run is a step of the agent; the studio that finds a killed one is not.
    expect(reach(tool().ends('wk_1', 'done'))).toBe('working');
    expect(reach(tool().ends('wk_1', 'done'), NOBODY, 16)).toBe('nobody');
    const killed = tool().ends('wk_1', 'lost');
    expect(reach(killed, NOBODY, 0.5, 2)).toBe('working');
    expect(reach(killed, NOBODY, 1.5, 2)).toBe('nobody');
  });

  it('is not the agent that took an earlier note only', () => {
    const job = reopened().note('as_clip-1_v1', 'Shorter');
    expect(reach(job, { listening: false, handed: ['n_6'] })).toBe('nobody');
  });

  it('is nobody again once the working agent went quiet', () => {
    const job = reopened().enters({ stage: 'W5' });
    expect(reach(job, NOBODY, 14)).toBe('working');
    expect(reach(job, NOBODY, 16)).toBe('nobody');
    expect(reach(job, NOBODY, 14, 0)).toBe('working');
  });

  it('waits for the answer while a question is open', () => {
    const job = new Job().version('clip-1', 1).note('as_clip-1_v1', 'Louder');
    job.log.add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] });
    expect(reach(job, { listening: true, handed: [] })).toBe('with-answer');
    expect(reach(job, NOBODY, 60)).toBe('nobody');
    // An agent that took the note before the question has it already.
    expect(reach(job, { listening: true, handed: ['n_6'] })).toBe('has-it');
  });

  it('waits for the user to resume a paused job, where a waiting agent hears no note', () => {
    const job = new Job().version('clip-1', 1).note('as_clip-1_v1', 'Louder');
    job.log.add('run.pause', 'user', {});
    expect(reach(job, { listening: true, handed: [] })).toBe('with-resume');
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
    'In the folder /work/harbour, the my-creative-studio job “Harbour job” (run r2) has a new note from me. Run "mycs wait --run r2" there, make the change and answer the note, with --run r2 on every mycs command.',
  );
});

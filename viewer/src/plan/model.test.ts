import { describe, expect, it } from 'vitest';
import { Job } from '../now/job-fixture.js';
import { buildPlan } from './model.js';

const plan = (job: Job) => buildPlan(job.state(), job.now());

describe('the plan of a job', () => {
  it('is the brief, then the parts, with the platforms and the budget in words', () => {
    const job = new Job().enters({ stage: 'W2' }).plan([['clip-01', 'The lighthouse', 6834, 6861]]);
    job.log.add('doc.put', 'agent', {
      block: 'brief',
      id: 'brief',
      body: { goal: 'One clip of the harbour talk', platforms: ['reels', 'shorts'] },
    });
    job.version('clip-01', 1).deliver('clip-01', 'as_clip-01_v1', 'video', 'tiktok');

    expect(plan(job)).toMatchObject({
      docs: [{ block: 'brief' }, { block: 'storyboard' }],
      // The row of the plan is the file.
      files: [],
      platforms: ['reels', 'shorts', 'tiktok'],
      budget: 'Free',
    });
    expect(plan(new Job(12)).budget).toBe('Up to $12.00');
  });

  it('lists the finished files that the parts make', () => {
    const job = new Job().plan(
      [['pier', 'The pier', 0, 6]],
      [
        ['wide', 'Harbour film, wide', 16],
        ['tall', 'Harbour film, tall', 12],
      ],
    );

    expect(plan(job.version('wide', 1)).files).toMatchObject([
      { name: 'Harbour film, wide', lengthS: 16, part: { stateText: 'Drafted' } },
      { name: 'Harbour film, tall', lengthS: 12, part: { stateText: 'Not started' } },
    ]);
  });
});

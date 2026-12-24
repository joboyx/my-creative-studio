import {
  type AssetRecord,
  type AssetType,
  type BlockBodyOf,
  type CheckVerdict,
  type EventDataOf,
  type PartName,
  type RunState,
  type WorkOutcome,
  fold,
} from '../../../src/core/pure.js';
import { LogBuilder } from '../model/run-fixture.js';
import { type NowModel, buildNow } from './model.js';

/*
 * Test fixture: a made-up job for the tests of Now, Results and Plan. Only tests import this file.
 */

/**
 * A made-up job: a run log with one line per file, review and answer, and the asset records the
 * files get.
 */
export class Job {
  /**
   * The log.
   */
  readonly log = new LogBuilder();
  /**
   * The asset records.
   */
  readonly assets: AssetRecord[] = [];

  /**
   * Starts a job with a budget and, when given, the workflow's word for a part.
   */
  constructor(budget_usd = 0, part_name?: PartName) {
    this.log.add('run.start', 'user', {
      title: 'Harbour job',
      size: 'standard',
      budget_usd,
      gates: 'checkpoints',
      ...(part_name === undefined ? {} : { part_name }),
    });
  }

  /**
   * Enters a stage.
   */
  enters(data: EventDataOf<'stage.enter'>) {
    this.log.add('stage.enter', 'agent', data);
    return this;
  }

  /**
   * Writes a storyboard.
   */
  storyboard(body: BlockBodyOf<'storyboard'>) {
    this.log.add('doc.put', 'agent', { block: 'storyboard', id: 'plan', body });
    return this;
  }

  /**
   * Writes a storyboard of rows with times, and the files they make.
   */
  plan(
    rows: [id: string, title: string, from: number, to: number][],
    files?: [id: string, title: string, lengthS?: number][],
    id = 'plan',
  ) {
    this.log.add('doc.put', 'agent', {
      block: 'storyboard',
      id,
      body: {
        rows: rows.map(([id, title, in_s, out_s]) => ({
          id,
          title,
          in_s,
          out_s,
          hook: 'A hook',
          why: 'A reason',
        })),
        ...(files === undefined
          ? {}
          : { deliverables: files.map(([id, title, length_s = 30]) => ({ id, title, length_s })) }),
      },
    });
    return this;
  }

  /**
   * Adds a file.
   */
  file(id: string, type: AssetType, more: Partial<AssetRecord> = {}) {
    this.assets.push({
      v: 1,
      id,
      path: `assets/${type}/${id}`,
      type,
      hash: `sha256:${'0'.repeat(64)}`,
      parents: ['as_source'],
      made: { tool: 'video.cut', deterministic: true },
      cost_usd: 0,
      rights: { source: null, licence: 'public-domain', ai_made: false, people: [] },
      ...more,
    });
    this.log.add('asset.add', 'studio', { asset: id });
    return this;
  }

  /**
   * Adds a file as a version of a deliverable: `as_<deliverable>_v<version>`.
   */
  version(deliverable: string, version: number, type: AssetType = 'video') {
    const asset = `as_${deliverable}_v${version}`;
    this.file(asset, type);
    this.log.add('version.add', 'agent', { deliverable, version, asset });
    return this;
  }

  /**
   * Adds a file as a take of a slot.
   */
  take(slot: string, asset: string, type: AssetType) {
    this.file(asset, type);
    this.log.events.pop();
    this.log.add('asset.add', 'studio', { asset, slot });
    return this;
  }

  /**
   * Records a review of a file.
   */
  review(asset: string, verdict: CheckVerdict, value?: number, evidence?: string) {
    this.log.add('check', 'agent', {
      id: `review-${asset}`,
      kind: 'reviewed',
      name: 'reviewer',
      asset,
      verdict,
      ...(value === undefined ? {} : { value }),
      ...(evidence === undefined ? {} : { evidence }),
    });
    return this;
  }

  /**
   * Delivers a copy of a file: `as_<deliverable>_<platform>_out`.
   */
  deliver(deliverable: string, from: string, type: AssetType = 'video', platform = 'reels') {
    const asset = `as_${deliverable}_${platform}_out`;
    this.file(asset, type, {
      parents: [from],
      made: { tool: 'deliver.platform', deterministic: true },
    });
    this.log.events.pop();
    this.log.add('asset.add', 'studio', { asset, deliver: { platform, deliverable } });
    return this;
  }

  /**
   * Picks or rejects a file.
   */
  status(asset: string, status: 'picked' | 'rejected') {
    this.log.add('asset.status', 'agent', { asset, status });
    return this;
  }

  /**
   * Answers the final gate.
   */
  final(answer: string) {
    this.log
      .add('gate.open', 'agent', { gate: 'final', title: 'Ship it?', options: [] })
      .add('gate.resolve', 'user', { gate: 'final', answer });
    return this;
  }

  /**
   * Pins a note of the user: `n_<length of the text>`.
   */
  note(asset: string, text: string) {
    this.log.add('note.add', 'user', { note: `n_${text.length}`, asset, text });
    return this;
  }

  /**
   * Answers the note with this text.
   */
  answer(text: string, addressed_in: number) {
    const answer = { note: `n_${text.length}`, text: 'Done.', addressed_in };
    this.log.add('note.answer', 'agent', answer);
    return this;
  }

  /**
   * Starts a piece of work.
   */
  starts(work: string, data: Omit<EventDataOf<'work.start'>, 'work'>) {
    this.log.add('work.start', 'studio', { work, ...data });
    return this;
  }

  /**
   * Ends a piece of work.
   */
  ends(work: string, outcome: WorkOutcome, reason?: string) {
    const data = { work, outcome, ...(reason === undefined ? {} : { reason }) };
    this.log.add('work.end', 'studio', data);
    return this;
  }

  /**
   * Shows an early result.
   */
  shows(data: EventDataOf<'output.show'>) {
    this.log.add('output.show', 'agent', data);
    return this;
  }

  /**
   * Ends the job.
   */
  end() {
    this.log.add('run.end', 'agent', {});
    return this;
  }

  /**
   * Opens the ended job again for the note with this text.
   */
  reopen(text: string) {
    this.log.add('run.reopen', 'user', { note: `n_${text.length}` });
    return this;
  }

  /**
   * The run state.
   */
  state(): RunState {
    return fold(this.log.events);
  }

  /**
   * The model of the Now view.
   */
  now(): NowModel {
    return buildNow({
      state: this.state(),
      events: this.log.events,
      assets: this.assets,
    });
  }
}

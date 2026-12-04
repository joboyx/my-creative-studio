import { useEffect, useState } from 'react';
import type { CheckResult, OpenGate } from '../../../src/core/pure.js';
import { STAGES, clockText, detailLines, gateAdvice, gateAnswers } from '../model/run-view.js';
import type { CentreProps } from '../shell/centre-slot.js';
import { Model3D } from '../review/Model3D.js';
import { GateAnswers } from '../shell/GateAnswers.js';
import { CheckSummary, DetailLines } from '../shell/parts.js';
import { Block } from './blocks.js';
import {
  type ApprovalChange,
  type MediaFacts,
  approvalChanges,
  blockerText,
  deliverableCards,
  gateSubject,
  mediaFacts,
} from './decisions.js';
import { mediaUrl, videoUrl } from './model.js';

/*
 * The text of a text file, such as subtitles: at the final gate the user reads the exact text
 * that ships. It shows nothing until the file loads, and says so when it cannot load.
 */
function TextFile(props: { url: string }) {
  // The text with the url it was read from, so a new url shows loading until its text comes.
  const [loaded, setLoaded] = useState<{ url: string; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(props.url)
      .then(async (response) =>
        response.ok ? response.text() : `The file did not load (HTTP ${response.status}).`,
      )
      .catch((error: unknown) => `The file did not load (${String(error)}).`)
      .then((text) => {
        if (live) setLoaded({ url: props.url, text });
      });
    return () => {
      live = false;
    };
  }, [props.url]);
  return loaded?.url !== props.url ? (
    <span className="meta">loading</span>
  ) : (
    <pre className="vtext">{loaded.text}</pre>
  );
}

/*
 * Whether the server refuses the file at `url` because it changed on disk after the run
 * recorded it (409 `asset_changed`): the page then never shows other bytes under its name. It
 * asks for one byte only. A request that fails another way leaves the media element to show it.
 */
function useChangedOnDisk(url: string | null): boolean {
  const [known, setKnown] = useState<{ url: string; changed: boolean } | null>(null);
  useEffect(() => {
    if (url === null) return;
    let live = true;
    fetch(url, { headers: { Range: 'bytes=0-0' } })
      .then((response) => response.status === 409)
      .catch(() => false)
      .then((changed) => {
        if (live) setKnown({ url, changed });
      });
    return () => {
      live = false;
    };
  }, [url]);
  return known?.url === url && known.changed;
}

/*
 * One file the gate decides on: the video playing in place (it opens on a frame from the middle
 * of the clip), or the text of a text file, its length, its checks as chips and what blocks it
 * in plain words. A file that changed on disk is not shown: the card says so instead.
 */
function MediaCard(props: {
  testId: string;
  title: string;
  meta: string;
  facts: MediaFacts;
  checks: readonly CheckResult[];
  blockers: readonly CheckResult[];
}) {
  const { facts, checks, blockers } = props;
  const record = facts.record;
  const length = facts.durationS === null ? '' : ` · ${facts.durationS.toFixed(1)} s`;
  let media = <span className="meta">{record?.type ?? 'loading'}</span>;
  if (record?.type === 'video') {
    media = (
      <video src={videoUrl(record, facts.durationS)} preload="metadata" controls playsInline />
    );
  } else if (record?.type === 'image') {
    media = <img src={mediaUrl(record)} alt={props.title} />;
  } else if (record?.type === 'model3d') {
    media = <Model3D src={mediaUrl(record)} alt={props.title} interactive />;
  } else if (record?.type === 'text') {
    media = <TextFile url={mediaUrl(record)} />;
  }
  if (useChangedOnDisk(record === undefined ? null : mediaUrl(record))) {
    media = (
      <p className="vtext" data-testid="file-changed" data-tone="risk">
        This file changed on disk after the run recorded it, so the page cannot show it and it is
        not what would ship. Do not approve: ask the agent to put the recorded file back.
      </p>
    );
  }
  return (
    <article className="vcard" data-testid={props.testId} aria-label={props.title}>
      <div className="vmedia">{media}</div>
      <div className="row">
        <b>{props.title}</b>
        <span className="meta num">
          {props.meta}
          {length}
        </span>
      </div>
      <CheckSummary checks={checks} />
      {blockers.length === 0 ? (
        <p className="vfree" data-tone="ok">
          Nothing blocks it.
        </p>
      ) : (
        <ul className="vblocks" data-tone="risk" aria-label="What blocks it">
          {blockers.map((check) => (
            <li key={check.id}>{blockerText(check)}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

/**
 * The answered gates whose subject the agent changed afterwards, each with a link to the stage
 * that shows what changed.
 */
export function ApprovalNotes(props: {
  changes: readonly ApprovalChange[];
  openStage: CentreProps['openStage'];
}) {
  if (props.changes.length === 0) return null;
  return (
    <div className="chg" data-testid="approval-changes">
      {props.changes.map((change) => {
        const name = STAGES.find((entry) => entry.stage === change.stage)?.name;
        const stage = change.stage;
        return (
          <p key={change.gate}>
            <span className="chip" data-tone="warn">
              changed after you approved
            </span>{' '}
            {change.blocks.map((block) => block.title).join(', ')} changed after your {change.gate}{' '}
            answer at {clockText(change.at)}.{' '}
            {stage !== null && name !== undefined && (
              <button type="button" className="btn sm" onClick={() => props.openStage(stage)}>
                Show changes in {name}
              </button>
            )}
          </p>
        );
      })}
    </div>
  );
}

/**
 * An open gate in the centre: the question, what the gate decides (each deliverable's latest
 * version, the asset it names, or its composed blocks), what changed after earlier approvals, and
 * the same answers as the gate bar. Blocks already in the stage document (`shown`) are not drawn
 * twice.
 */
export function GateDecision(props: {
  centre: CentreProps;
  open: OpenGate;
  shown: ReadonlySet<string>;
}) {
  const { centre, open, shown } = props;
  const [notesOpen, setNotesOpen] = useState(false);
  const subject = gateSubject(open);
  const changes = approvalChanges(centre.events).filter((change) => change.gate !== open.gate);
  let view = null;
  if (subject?.kind === 'versions') {
    const cards = deliverableCards(centre.state, centre.assets);
    view =
      cards.length === 0 ? (
        <p className="meta">No deliverable has a version yet.</p>
      ) : (
        <div className="vcards" data-testid="deliverables">
          {cards.map((card) => (
            <MediaCard
              key={card.deliverable}
              testId={`deliverable-${card.deliverable}`}
              title={card.deliverable}
              meta={`v${card.version}`}
              facts={card}
              checks={card.checks}
              blockers={card.blockers}
            />
          ))}
        </div>
      );
  } else if (subject?.kind === 'asset') {
    const facts = mediaFacts(centre.state, centre.assets, subject.asset);
    const checks = Object.values(centre.state.checks).filter(
      (check) => check.asset === subject.asset,
    );
    view = (
      <div className="vcards">
        <MediaCard
          testId={`deliverable-${subject.asset}`}
          title={facts.record?.path.split('/').at(-1) ?? subject.asset}
          meta={centre.state.assets[subject.asset] ?? 'draft'}
          facts={facts}
          checks={checks}
          blockers={[]}
        />
      </div>
    );
  } else if (subject?.kind === 'blocks') {
    const docs = Object.values(centre.state.docs).filter(
      (doc) => subject.types.includes(doc.block) && !shown.has(doc.id),
    );
    view = docs.map((doc) => (
      <Block
        key={doc.id}
        doc={doc}
        state={centre.state}
        assets={centre.assets}
        selected={centre.selection?.kind === 'block' && centre.selection.block === doc.id}
        onSelect={() => centre.select({ kind: 'block', block: doc.id })}
      />
    ));
  }
  return (
    <section className="gate decide" data-testid="gate-decision" aria-label={`Gate ${open.gate}`}>
      <div className="h">
        <span className="lbl">Gate · {open.gate}</span>
        <span className="chip" data-tone="decide">
          needs you
        </span>
        <span className="meta">asked {clockText(open.at)}</span>
      </div>
      <div className="q">
        <b>{open.title}</b>
        <DetailLines lines={detailLines(open.detail ?? null)} />
      </div>
      {view}
      <ApprovalNotes changes={changes} openStage={centre.openStage} />
      <div className="answers">
        <GateAnswers
          answers={gateAnswers(centre.state, open)}
          advice={gateAdvice(centre.state, open)}
          replaying={centre.replaying}
          offline={centre.offline ?? null}
          pending={centre.answering.pending}
          message={centre.answering.message}
          onRetry={centre.answering.retry}
          notesOpen={notesOpen}
          onNotes={setNotesOpen}
          onAnswer={(answer, note) => centre.answer(open.gate, answer, note)}
        />
      </div>
    </section>
  );
}

import type { ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  type AssetRecord,
  type BlockBodyOf,
  type DocState,
  type PartName,
  type RunState,
  briefBody,
  cardBody,
  checkBlockBody,
  conceptsBody,
  htmlBody,
  rowLength,
  storyboardBody,
  usdText,
} from '../../../src/core/pure.js';
import { Rows } from '../shell/parts.js';
import { frameSrc } from '../data/mode.js';
import { clockText } from '../model/run-view.js';
import { type BlockChange, rowChanges, rowTimes } from './decisions.js';
import { mediaUrl, pickedConcept } from './model.js';

const BRIEF_FIELDS = [
  ['goal', 'Goal'],
  ['audience', 'Audience'],
  ['platform', 'Where'],
  ['length', 'Length'],
  ['deadline', 'Deadline'],
  ['budget', 'Budget'],
  ['must_keep', 'Must keep'],
  ['must_avoid', 'Must avoid'],
  ['rights', 'Rights'],
  ['workflow', 'Workflow'],
] as const;

function Brief({ body }: { body: BlockBodyOf<'brief'> }) {
  const rows = BRIEF_FIELDS.flatMap(([key, term]) => {
    const value = body[key];
    return value === undefined ? [] : [[term, value] as const];
  });
  return (
    <>
      <Rows rows={rows} />
      {body.questions?.map((question) => (
        <div className="qa" key={question.text}>
          <span>{question.text}</span>
          {question.options !== undefined && (
            <span className="meta">{question.options.join(' · ')}</span>
          )}
          <b>{question.answer ?? 'not answered'}</b>
        </div>
      ))}
    </>
  );
}

function Concepts(props: {
  body: BlockBodyOf<'concepts'>;
  state: RunState;
  assets: readonly AssetRecord[];
}) {
  const { body, state, assets } = props;
  const picked = pickedConcept(
    state,
    body.concepts.map((concept) => concept.id),
  );
  return (
    <div className="cards">
      {body.concepts.map((concept) => {
        const frame = assets.find(
          (asset) => asset.id === concept.frames?.[0] && asset.type === 'image',
        );
        const meta = [
          concept.cost_usd === undefined ? null : `est. ${usdText(concept.cost_usd)}`,
          concept.sound ?? null,
        ].filter((part) => part !== null);
        return (
          <div className={concept.id === picked ? 'card on' : 'card'} key={concept.id}>
            {frame !== undefined && (
              <img className="frame" src={mediaUrl(frame)} alt={`${concept.title} frame`} />
            )}
            <div className="row">
              <b>{concept.title}</b>
              {concept.id === picked && (
                <span className="chip" data-tone="ok">
                  picked
                </span>
              )}
            </div>
            <p>{concept.pitch}</p>
            {meta.length > 0 && <span className="meta num">{meta.join(' · ')}</span>}
          </div>
        );
      })}
    </div>
  );
}

function Storyboard({ body, noun }: { body: BlockBodyOf<'storyboard'>; noun: PartName }) {
  const total = body.rows.reduce((sum, row) => sum + (rowLength(row) ?? 0), 0);
  return (
    <div className="shots">
      <span className="meta num">
        {body.rows.length} {body.rows.length === 1 ? noun.one : noun.many}
        {total > 0 && ` · ${total.toFixed(1)} s`}
      </span>
      {body.rows.map((row, index) => (
        <div key={row.id}>
          <b className="num">{index + 1}</b>
          <span>
            <strong>{row.title}</strong>
            {row.hook !== undefined && <span className="hook">{row.hook}</span>}
            {row.why !== undefined && <span className="meta">{row.why}</span>}
          </span>
          <span className="meta num">
            {[body.deliverables?.find((file) => file.id === row.deliverable)?.title, rowTimes(row)]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      ))}
    </div>
  );
}

/*
 * The view of a block whose body fits its schema, or null for a block type with no view of its
 * own or a body that does not fit (the caller shows a plain card).
 */
function typedView(doc: DocState, state: RunState, assets: readonly AssetRecord[]) {
  switch (doc.block) {
    case 'brief': {
      const parsed = briefBody.safeParse(doc.body);
      return parsed.success ? <Brief body={parsed.data} /> : null;
    }
    case 'concepts': {
      const parsed = conceptsBody.safeParse(doc.body);
      return parsed.success ? <Concepts body={parsed.data} state={state} assets={assets} /> : null;
    }
    case 'storyboard': {
      const parsed = storyboardBody.safeParse(doc.body);
      return parsed.success ? (
        <Storyboard body={parsed.data} noun={state.partName ?? { one: 'clip', many: 'clips' }} />
      ) : null;
    }
    case 'card': {
      const parsed = cardBody.safeParse(doc.body);
      // Raw HTML in the Markdown stays text: no rehype-raw.
      return parsed.success ? (
        <div className="md">
          <Markdown remarkPlugins={[remarkGfm]}>{parsed.data}</Markdown>
        </div>
      ) : null;
    }
    case 'html': {
      // Its own origin-less document: no allow-same-origin, so it cannot reach the page or the API.
      return htmlBody.safeParse(doc.body).success ? (
        <iframe
          key={doc.at}
          className="hframe"
          sandbox="allow-scripts"
          src={frameSrc(state.run ?? '', doc.id, doc.at)}
          title={doc.title ?? doc.id}
        />
      ) : null;
    }
    default:
      return null;
  }
}

/**
 * A block changed after the user approved it at a gate, and the gate answer.
 */
export interface ChangedBlock {
  /**
   * What changed.
   */
  change: BlockChange;
  /**
   * The gate the user answered.
   */
  gate: string;
  /**
   * When the user answered.
   */
  answeredAt: string;
}

/*
 * The mark of a block changed after approval: for a plan, the changed rows before and after;
 * for another block, a line that the block shows its latest version.
 */
function ChangeMark({ changed, id }: { changed: ChangedBlock; id: string }) {
  const rows = rowChanges(changed.change.before, changed.change.after);
  return (
    <div className="bchg" data-testid={`change-${id}`}>
      <div className="row">
        <span className="chip" data-tone="warn">
          changed after you approved
        </span>
        <span className="meta num">
          approved at the {changed.gate} gate {clockText(changed.answeredAt)} · changed{' '}
          {clockText(changed.change.at)}
        </span>
      </div>
      {rows === null ? (
        <span className="meta">The block below is the latest version.</span>
      ) : (
        rows.map((row) => (
          <div className="rd" key={row.id}>
            <b>
              {row.id} · {row.title}
            </b>
            {row.fields.map((field) => (
              <div className="rf" key={field.field}>
                <span className="meta">{field.field}</span>
                <s className="num">{field.before}</s>
                <span className="num">→ {field.after}</span>
              </div>
            ))}
          </div>
        ))
      )}
    </div>
  );
}

/**
 * One composed block. A body that does not fit its schema, or a block type with no view of its
 * own, shows as a plain card with the raw JSON folded away. The header selects the block, so the
 * details pane shows its versions. A block changed after the user approved it shows what
 * changed.
 */
export function Block(props: {
  doc: DocState;
  state: RunState;
  assets: readonly AssetRecord[];
  selected: boolean;
  onSelect: () => void;
  changed?: ChangedBlock;
}) {
  const { doc, changed } = props;
  const view: ReactNode = typedView(doc, props.state, props.assets);
  const check = checkBlockBody(doc.block, doc.body);
  const classes = ['block', props.selected ? 'on' : '', changed === undefined ? '' : 'changed'];
  return (
    <section
      className={classes.filter(Boolean).join(' ')}
      data-block={doc.block}
      data-testid={`block-${doc.id}`}
    >
      <button type="button" className="bh" aria-pressed={props.selected} onClick={props.onSelect}>
        {doc.title ?? doc.id}
        {doc.title?.toLowerCase() !== doc.block && <span>{doc.block}</span>}
      </button>
      {changed !== undefined && <ChangeMark changed={changed} id={doc.id} />}
      {view ?? (
        <div className="plain">
          <span className="meta">
            {check.ok
              ? `This page has no view for "${doc.block}" blocks yet.`
              : `The body does not fit a ${doc.block} block: ${check.problems}`}
          </span>
          <details>
            <summary>Raw JSON</summary>
            <pre>{JSON.stringify(doc.body, null, 2)}</pre>
          </details>
        </div>
      )}
    </section>
  );
}

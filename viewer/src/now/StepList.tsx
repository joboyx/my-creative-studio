import { Check } from 'lucide-react';
import type { AssetRecord, RunState } from '../../../src/core/pure.js';
import { Block } from '../centre/blocks.js';
import { mediaUrl } from '../centre/model.js';
import { NOT_IN_SNAPSHOT, inSnapshot } from '../data/mode.js';
import { VideoFrame } from './PartMedia.js';
import { fullName } from './parts.js';
import type { Step } from './steps.js';
import type { NowControl } from './useNow.js';

const NOBODY = () => {};

/**
 * How many pictures, and how many other files, a step lists.
 */
const MOST = 12;

const fileName = (record: AssetRecord) => record.path.split('/').at(-1) ?? record.path;

/**
 * The file of a line of news: a picture or a video shows itself, any other file is a link.
 */
export function NewsFile({ record }: { record: AssetRecord }) {
  if (!inSnapshot(record.id)) return <span className="meta">{NOT_IN_SNAPSHOT}</span>;
  const { type } = record;
  const image = type === 'image';
  const link = (
    <a
      className="nlink"
      href={mediaUrl(record)}
      target="_blank"
      rel="noreferrer"
      aria-label="Open the file"
    >
      {image ? (
        <img src={mediaUrl(record)} alt="" loading="lazy" />
      ) : type === 'video' ? (
        <VideoFrame view={{ record, durationS: null }} onAspect={NOBODY} />
      ) : (
        'Open the file'
      )}
    </a>
  );
  return image || type === 'video' ? <div className="nthumbs">{link}</div> : link;
}

/**
 * The files that came out of a step: pictures as pictures, the rest as links by file name.
 */
export function StepFiles({ assets }: { assets: readonly AssetRecord[] }) {
  const isPicture = (record: AssetRecord) => record.type === 'image' && inSnapshot(record.id);
  const pictures = assets.filter(isPicture).slice(0, MOST);
  const others = assets.filter((record) => !isPicture(record)).slice(0, MOST);
  const more = assets.length - pictures.length - others.length;
  return (
    <>
      {pictures.length > 0 && (
        <ul className="nthumbs">
          {pictures.map((record) => (
            <li key={record.id}>
              <a href={mediaUrl(record)} target="_blank" rel="noreferrer">
                <img src={mediaUrl(record)} alt={fileName(record)} loading="lazy" />
              </a>
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="nfiles">
          {others.map((record) => (
            <li key={record.id}>
              {inSnapshot(record.id) ? (
                <a href={mediaUrl(record)} target="_blank" rel="noreferrer">
                  {fileName(record)}
                </a>
              ) : (
                <span>
                  {fileName(record)} <span className="meta">{NOT_IN_SNAPSHOT}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <span className="meta">
          and {more} more {more === 1 ? 'file' : 'files'}
        </span>
      )}
    </>
  );
}

function StepResult({
  step,
  state,
  assets,
  control,
}: {
  step: Step;
  state: RunState;
  assets: readonly AssetRecord[];
  control: NowControl;
}) {
  return (
    <div className="nresult" id={`now-step-${step.id}`}>
      {step.fixes.length > 0 && (
        <ul className="nfixes">
          {step.fixes.map((part) => (
            <li key={part.id}>
              <button type="button" className="nlink" onClick={() => control.setPart(part.id)}>
                {fullName(part)}
              </button>
              <p>{part.reason}</p>
            </li>
          ))}
        </ul>
      )}
      {step.docs.map((doc) => (
        <Block
          key={doc.id}
          doc={doc}
          state={state}
          assets={assets}
          selected={false}
          onSelect={NOBODY}
        />
      ))}
      {step.texts.map((text, index) => (
        <p key={index}>{text}</p>
      ))}
      <StepFiles assets={step.assets} />
    </div>
  );
}

/**
 * The steps of the job, each with its progress in words and, on request, what came out of it.
 */
export function StepList(props: {
  control: NowControl;
  state: RunState;
  assets: readonly AssetRecord[];
}) {
  const { control } = props;
  return (
    <ol className="nsteps" aria-label="Steps" data-testid="now-steps">
      {control.model.steps.map((step) => {
        const open = control.openSteps.has(step.id);
        const { docs, assets, fixes, texts } = step;
        const results = docs.length + assets.length + fixes.length + texts.length > 0;
        return (
          <li key={step.id} data-status={step.status} data-testid={`now-step-${step.id}`}>
            <div className="nstep">
              <b>
                {step.status === 'done' && <Check size={14} aria-label="Done:" />}
                {step.name}
              </b>
              <span>{step.text}</span>
              {results && (
                <button
                  type="button"
                  className="nlink"
                  aria-expanded={open}
                  aria-controls={`now-step-${step.id}`}
                  aria-label={`${open ? 'Hide' : 'Show'} what came out of: ${step.name}`}
                  onClick={() => control.toggleStep(step.id)}
                >
                  {open ? 'Hide' : 'Show'}
                </button>
              )}
            </div>
            {open && results && <StepResult step={step} {...props} />}
          </li>
        );
      })}
    </ol>
  );
}

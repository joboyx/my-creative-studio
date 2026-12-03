import type { EditSegment } from './edit-track.js';

const KIND_NAME: Record<EditSegment['kind'], string> = {
  title: 'Title card',
  video: 'Video',
  image: 'Still',
};

/**
 * The edit track under the player of an assembled version: one block per clip of its edit list,
 * placed at its start and end, with its kind, label and the transition into it. The clip under
 * the playhead is marked; a click on a clip moves the playhead to its start.
 */
export default function EditTrack(props: {
  segments: readonly EditSegment[];
  durationS: number;
  timeS: number;
  onSeek: (seconds: number) => void;
}) {
  const { segments, timeS } = props;
  const durationS = props.durationS > 0 ? props.durationS : (segments.at(-1)?.end ?? 0);
  const percent = (seconds: number) =>
    durationS > 0 ? Math.min(100, Math.max(0, (seconds / durationS) * 100)) : 0;
  return (
    <ol className="rv-edit" aria-label="Edit track" data-testid="edit-track">
      {segments.map((segment, index) => {
        const left = percent(segment.start);
        const on = timeS >= segment.start && timeS < segment.end;
        const join = segment.transition === 'cut' ? '' : `, ${segment.transition} in`;
        return (
          <li
            key={`${index}-${segment.start}`}
            className={`rv-clip ${segment.kind}${on ? ' on' : ''}`}
            style={{ left: `${left}%`, width: `${percent(segment.end) - left}%` }}
          >
            <button
              type="button"
              title={`${KIND_NAME[segment.kind]}: ${segment.label}`}
              aria-label={`Clip ${index + 1}, ${KIND_NAME[segment.kind]}: ${segment.label}, ${segment.start}–${segment.end} s${join}`}
              aria-current={on ? 'true' : undefined}
              onClick={() => props.onSeek(segment.start)}
            >
              {segment.transition !== 'cut' && (
                <span className={`rv-join ${segment.transition}`} aria-hidden="true" />
              )}
              <span className="rv-clip-label">{segment.label}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

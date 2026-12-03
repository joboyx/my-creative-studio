// Adapted from OpenMontage remotion-composer/src/components/HeroTitle.tsx (AGPL-3.0); modified:
// a 9:16 title card that keeps its text inside the social safe zones, on a background that is
// never black (a black start fails the black_frames check), with the bundled font.
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FONT_FAMILY } from './font';

/**
 * The props of the title card. Pass them as a JSON file: `mycs run motion.preview --props`.
 */
export interface TitleCardProps {
  /**
   * The title, one or two short lines.
   */
  title: string;
  /**
   * A short line under the title; leave it empty for none.
   */
  subtitle: string;
  /**
   * The colour of the underline and the subtitle.
   */
  accent: string;
  /**
   * The colour of the title.
   */
  textColor: string;
  /**
   * The two colours of the background gradient, top to bottom.
   */
  background: [string, string];
}

/**
 * The props the title card shows when no props file is given.
 */
export const titleCardDefaults: TitleCardProps = {
  title: 'Maps that lied',
  subtitle: 'Three famous mistakes',
  accent: '#f5b942',
  textColor: '#f8f6f0',
  background: ['#1d3a5f', '#3c2a55'],
};

/*
 * The 9:16 safe zones as fractions of the frame (the social-9x16 check profile): platform
 * buttons and text cover the top 14%, the bottom 20%, the left 6% and the right 12%.
 */
const SAFE = { top: 0.14, bottom: 0.2, left: 0.06, right: 0.12 };

/**
 * A title card: the title rises in letter by letter on a spring, an underline grows under it,
 * then the subtitle fades in. Every motion comes from the frame number, so the preview and the
 * render show the same frames.
 */
export const TitleCard: React.FC<TitleCardProps> = ({
  title,
  subtitle,
  accent,
  textColor,
  background,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const letters = [...title];
  // Each word with the index of its first letter, so the letters rise one after another.
  const words = title
    .split(' ')
    .filter((word) => word !== '')
    .reduce<{ word: string; first: number }[]>((list, word) => {
      const last = list.at(-1);
      return [
        ...list,
        { word, first: last === undefined ? 0 : last.first + [...last.word].length },
      ];
    }, []);
  const underline = spring({ frame: frame - 12, fps, config: { damping: 15, stiffness: 60 } });
  const subtitleIn = spring({
    frame: frame - letters.length * 1.2 - 6,
    fps,
    config: { damping: 20 },
  });

  return (
    <AbsoluteFill
      style={{ background: `linear-gradient(180deg, ${background[0]}, ${background[1]})` }}
    >
      <div
        style={{
          position: 'absolute',
          top: SAFE.top * height,
          bottom: SAFE.bottom * height,
          left: SAFE.left * width,
          right: SAFE.right * width,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          textAlign: 'center',
          fontFamily: FONT_FAMILY,
        }}
      >
        <div
          style={{
            fontSize: 120,
            fontWeight: 700,
            lineHeight: 1.1,
            color: textColor,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'center',
            columnGap: '0.28em',
          }}
        >
          {words.map(({ word, first }) => (
            // A line breaks only between words, never inside one.
            <span key={first} style={{ display: 'inline-flex', whiteSpace: 'nowrap' }}>
              {[...word].map((letter, offset) => {
                const rise = spring({
                  frame: frame - (first + offset) * 1.2,
                  fps,
                  config: { damping: 12, stiffness: 150 },
                });
                return (
                  <span
                    key={offset}
                    style={{
                      display: 'inline-block',
                      opacity: rise,
                      transform: `translateY(${interpolate(rise, [0, 1], [40, 0])}px)`,
                    }}
                  >
                    {letter}
                  </span>
                );
              })}
            </span>
          ))}
        </div>
        <div
          style={{
            marginTop: 36,
            height: 8,
            borderRadius: 4,
            backgroundColor: accent,
            width: interpolate(underline, [0, 1], [0, 0.5 * width], {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
            }),
          }}
        />
        {subtitle !== '' && (
          <div
            style={{
              marginTop: 40,
              fontSize: 52,
              fontWeight: 700,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: accent,
              opacity: subtitleIn,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

import { continueRender, delayRender } from 'remotion';
import bold from '../fonts/IBMPlexSans-Bold.ttf';

/**
 * The font family of the bundled font (IBM Plex Sans Bold, OFL, in `fonts/`). The preview and the
 * render load the same file, so text sets the same in both.
 */
export const FONT_FAMILY = 'IBM Plex Sans';

/*
 * The render waits for the font (delayRender), so no frame shows a fallback font. The guard skips
 * the load where there is no document: the studio reads the composition list in Node.
 */
if (typeof document !== 'undefined') {
  const handle = delayRender(`Loading ${FONT_FAMILY}`);
  const face = new FontFace(FONT_FAMILY, `url(${bold}) format('truetype')`, { weight: '700' });
  // A font that fails to load fails the render: no catch, so the error reaches Remotion.
  void face.load().then(() => {
    document.fonts.add(face);
    continueRender(handle);
  });
}

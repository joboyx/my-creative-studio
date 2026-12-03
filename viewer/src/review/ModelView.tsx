import '@google/model-viewer';
import { useEffect, useRef, useState } from 'react';

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement> & {
        src: string;
        alt: string;
        'camera-controls'?: '';
        'auto-rotate'?: '';
        'interaction-prompt'?: 'auto' | 'none';
        'touch-action'?: string;
        'shadow-intensity'?: string;
        'environment-image'?: string;
        loading?: 'auto' | 'lazy' | 'eager';
      };
    }
  }
}

/**
 * A GLB asset (a `scene3d.build` model) in Google's `<model-viewer>`: lit with its built-in
 * neutral studio light, no network but the model file. `interactive` lets the user turn and
 * zoom it; otherwise it turns slowly on its own. Loaded on demand, with three.js inside: none of
 * it is in the page's first scripts.
 */
export default function ModelView({
  src,
  alt,
  interactive,
  onError,
}: {
  src: string;
  alt: string;
  interactive: boolean;
  onError?: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const failure = () => {
      setFailed(true);
      onError?.();
    };
    element.addEventListener('error', failure);
    return () => element.removeEventListener('error', failure);
  }, [onError]);

  if (failed) return <span className="meta">The 3D model did not load.</span>;
  return (
    <model-viewer
      ref={ref}
      className="mv3d"
      data-testid="model-view"
      src={src}
      alt={alt}
      environment-image="neutral"
      shadow-intensity="1"
      interaction-prompt="none"
      touch-action="pan-y"
      loading="eager"
      {...(interactive ? { 'camera-controls': '' } : { 'auto-rotate': '' })}
    />
  );
}

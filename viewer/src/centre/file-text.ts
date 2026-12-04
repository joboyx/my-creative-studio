import { useEffect, useState } from 'react';

/**
 * The text of the text file at `url`, or null until it loads. A file that does not load reads
 * as one line that says so, with the HTTP status or the error.
 */
export function useFileText(url: string): string | null {
  // The text with the url it was read from, so a new url shows loading until its text comes.
  const [loaded, setLoaded] = useState<{ url: string; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(url)
      .then(async (response) =>
        response.ok ? response.text() : `The file did not load (HTTP ${response.status}).`,
      )
      .catch((error: unknown) => `The file did not load (${String(error)}).`)
      .then((text) => {
        if (live) setLoaded({ url, text });
      });
    return () => {
      live = false;
    };
  }, [url]);
  return loaded?.url === url ? loaded.text : null;
}

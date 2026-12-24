import { useFileText } from './file-text.js';

/**
 * The whole text of a text file, such as subtitles: at the final gate and in the player the user
 * reads the exact text that ships. It shows nothing until the file loads, and says so when it
 * cannot load.
 */
export function TextFile(props: { url: string }) {
  const text = useFileText(props.url);
  return text === null ? (
    <span className="meta">loading</span>
  ) : (
    <pre className="vtext">{text}</pre>
  );
}

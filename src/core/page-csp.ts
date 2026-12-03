/**
 * The Content-Security-Policy of the studio page: the page loads only its own scripts, styles,
 * fonts and media, and talks only to the origin that serves it. Inline styles are allowed for the
 * style attributes React and the UI kit set; frames come only from the same origin. No other site
 * may frame the page, so a gate button cannot be clicked through a disguised frame.
 *
 * The page server sends it as a header on every response; a snapshot carries the same policy in a
 * `<meta>` tag (`metaCsp`), because a static host does not send it.
 */
export const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'; connect-src 'self'; " +
  "frame-ancestors 'self'";

/**
 * The CSP of an html block frame, without the directives that only a header can carry
 * (`sandbox`, `frame-ancestors`): inline scripts and scripts from the common public CDNs run,
 * images, fonts and styles load, and no request can send data out (no connect-src, no
 * form-action).
 */
export const FRAME_CSP_BODY =
  "default-src 'none'; " +
  "script-src 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com; " +
  "style-src 'unsafe-inline' https:; img-src 'self' data: blob: https:; media-src 'self' blob:; " +
  'font-src https: data:';

/**
 * Returns a policy without the directives a browser ignores in a `<meta>` tag (`frame-ancestors`,
 * `sandbox`, `report-uri`); a browser logs an error for each one it finds there.
 */
export function metaCsp(policy: string): string {
  return policy
    .split(';')
    .map((directive) => directive.trim())
    .filter((directive) => !/^(frame-ancestors|sandbox|report-uri)\b/.test(directive))
    .join('; ');
}

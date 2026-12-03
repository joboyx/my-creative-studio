/**
 * A request the core cannot act on because of its input (an id that is not in the project, a
 * file that changed, a lesson text that is not one line). The message says what is wrong, the
 * hint says what to do; the CLI prints both with exit 1, the page server answers 400.
 */
export class InputError extends Error {
  /**
   * What to do, as one line.
   */
  readonly hint: string;

  /**
   * Makes the error.
   */
  constructor(message: string, hint: string) {
    super(message);
    this.name = 'InputError';
    this.hint = hint;
  }
}

/** A failure with a code, a sentence and, when there is one, the next step. */
export class CliError extends Error {
  constructor(code, message, next = null, details = {}) {
    super(message);
    this.code = code;
    this.next = next;
    this.details = details;
  }
}

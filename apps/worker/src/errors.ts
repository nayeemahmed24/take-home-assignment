/** A failure with a message for the user, and whether trying again could help. */
export class ExtractionError extends Error {
  readonly retryable: boolean;

  constructor(message: string, options: { retryable: boolean }) {
    super(message);
    this.retryable = options.retryable;
  }
}

/** Ends a step of signing in. Thrown inside its transaction, so nothing of the step stays. */
export class Refused extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 410;
  readonly code: string;
  readonly field: string | undefined;

  constructor(status: Refused["status"], code: string, message: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

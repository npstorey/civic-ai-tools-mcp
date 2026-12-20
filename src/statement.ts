// The statement shown at approval for the hosted Socrata server: its operator's published statement of what it keeps,
// carried in the package with the address it was read at and the date it was read. The form shows it only when the
// configured server is the host it was read for; otherwise, and while it is empty, the form names the host and what
// the inventory states, and claims nothing more.

export interface OperatorStatement {
  /** The host the statement is for, as `URL.host` writes it. */
  readonly host: string;
  /** The statement's words on what the server keeps, as published. */
  readonly text: string;
  /** Where it is published. */
  readonly url: string;
  /** The date it was read, `YYYY-MM-DD`. */
  readonly readOn: string;
}

/** The hosted server's statement. Empty until its operator publishes one; a release that carries it fills this. */
export const HOSTED_STATEMENT: OperatorStatement | undefined = undefined;

/** The statement for the server at `host`, when one is carried for that host. */
export function statementFor(host: string, statement: OperatorStatement | undefined): OperatorStatement | undefined {
  return statement !== undefined && statement.host === host ? statement : undefined;
}

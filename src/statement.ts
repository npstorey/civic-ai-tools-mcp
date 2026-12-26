// The statement shown at approval for a hosted server: its operator's published statement of what it keeps,
// carried in the package with the address it was read at and the date it was read. The form shows it only when the
// configured server is the host it was read for; otherwise the form names the host and what the inventory states, and
// claims nothing more.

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

/** The hosted Socrata server's statement: its operator's page (HOSTED.md in the server's repository, at the commit read), and
 *  the opening sentence of its "What it logs" section, copied verbatim. */
export const HOSTED_STATEMENT: OperatorStatement | undefined = {
  host: 'socrata-mcp.civicaitools.org',
  text: "The server writes one log line for each step of a request, and each line records the request's shape, never its text.",
  url: 'https://github.com/npstorey/socrata-mcp-server/blob/393a86dc3f9c7eaeaca567cf675dfa943c3e5eb6/HOSTED.md',
  readOn: '2026-12-21',
};

/** The hosted CKAN server's statement: its operator's page, the same way. The words are from its "What it logs" section:
 *  the list of what is never logged, its last two items left out where the mark stands, and the sentence after the list. */
export const HOSTED_CKAN_STATEMENT: OperatorStatement | undefined = {
  host: 'ckan-mcp.civicaitools.org',
  text:
    "Never logged by the server: your question, query, search phrase or any other argument; which tool or portal you called; a portal's answer or its error text; your client's name, or any request header; your network address […]. " +
    'The hosting provider and its network edge keep their own request logs, under their own policies, and those can include addresses.',
  url: 'https://github.com/npstorey/ckan-mcp-server/blob/9d488e5a4ede2b19a8f8cd6622b4627194647dea/HOSTED.md',
  readOn: '2026-12-26',
};

/** The statement for the server at `host`, when one is carried for that host. */
export function statementFor(host: string, statement: OperatorStatement | undefined): OperatorStatement | undefined {
  return statement !== undefined && statement.host === host ? statement : undefined;
}

// Whether SoQL text names a dataset other than a given one: what a pack fixed to one dataset asks of a `query` call
// before it is sent (pack-filter.ts).
//
// How SoQL names a dataset, read in its published grammar (github.com/socrata-platform/soql-reference at
// ebd0c243, SoQLLexer.flex and RecursiveDescentParser.scala): with an unquoted `@name`, and in no other way. The name
// is a dataset id or a dataset's own resource name, after FROM or JOIN, called as a function, or in param(). An `@name`
// is not a dataset where it stands before a dot (a joined table's column, `@b.camis`) or after AS (an alias). `@this`
// is the dataset the request is addressed to, and `@single_row` is no dataset. The same characters inside a quoted
// value, or in a system column's name (`:@computed_region_x`), name nothing.
//
// The text is read as tokens, not parsed. It is taken to name another dataset when it cannot be read one way: an open
// quote, a comment (SoQL's documentation does not promise that a comment is kept, and a comment's end depends on the
// line break after it), or a backslash in a double-quoted value. The caller asks only about a call that holds an `@`,
// so a call without one is never refused for how it is written.

/** One token, by what this reading needs told apart: white space, a quoted value or name, `::`, a system column,
 *  `@name` (with every character that is not white space or ASCII punctuation), a word, or any other character. */
const TOKEN =
  /[ \t\r\n]+|'[^']*(?:''[^']*)*'|"[^"\\\n]*"|`[^`]*`|::|:@?[\w$]+|@(?:[\w$-]|[^\x20-\x7e\t\r\n])*|[\p{L}\p{N}\p{M}_$]+|[^]/uy;
const COMMENT = /--|\/\/|\/\*/y;

/** Names that are no other dataset: the addressed one, and the table of one empty row. */
const RESERVED: ReadonlySet<string> = new Set(['@this', '@single_row']);

/** The text's tokens without white space; `undefined` when it cannot be read one way. */
function tokensOf(text: string): string[] | undefined {
  const tokens: string[] = [];
  let at = 0;
  while (at < text.length) {
    COMMENT.lastIndex = at;
    if (COMMENT.test(text)) return undefined;
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(text)?.[0];
    if (token === undefined || token === "'" || token === '"' || token === '`') return undefined;
    if (!/^[ \t\r\n]/.test(token)) tokens.push(token);
    at += token.length;
  }
  return tokens;
}

/** True when `text`, a SoQL statement or one clause of one, is read with certainty and names no dataset but
 *  `datasetId`. */
export function namesOnlyDataset(text: string, datasetId: string): boolean {
  const tokens = tokensOf(text);
  if (tokens === undefined) return false;
  return tokens.every(
    (token, i) =>
      !token.startsWith('@') ||
      token.toLowerCase() === `@${datasetId.toLowerCase()}` ||
      RESERVED.has(token) ||
      tokens[i + 1] === '.' ||
      tokens[i - 1]?.toUpperCase() === 'AS',
  );
}

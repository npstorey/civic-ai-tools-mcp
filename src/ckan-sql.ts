// Whether a text is one SELECT or WITH statement in which no word that writes stands outside quotes: what this package
// asks of the `sql` of a `ckan_datastore_search_sql` call before it is sent.
//
// The DataStore is PostgreSQL, so the text is read by PostgreSQL's lexical forms: `--` comments, block comments, which
// nest, `"…"` names, `'…'` and `E'…'` text, both with `U&` before them, and `$tag$…$tag$` text. A backslash in a plain
// `'…'` is read both ways a server may be set to read it (as itself, or as an escape), and the text must pass under both.
// A text that cannot be read one way is refused: a quote or a comment that does not end, or a number with a word, a dot or
// a dollar sign directly after it.
//
// INSERT, UPDATE, DELETE, MERGE and INTO are refused wherever they stand outside quotes, and not by what stands around
// them. Two places are left to them, where PostgreSQL reads any word as a name: directly after `name.` and after the
// keyword AS. So a column with such a name is sent in double quotes, and a statement that has it without them is refused.

/** One token: a word in lower case, a quoted name (`"`), a quoted text (`'`), a number (`0`), or any other character. */
type Token = string;
const NAME = '"';
const TEXT = "'";
const NUMBER = '0';

/** The words that begin a statement that writes, and INTO, with which a SELECT makes a table. */
const WRITING: ReadonlySet<Token> = new Set(['insert', 'update', 'delete', 'merge', 'into']);

/** Why a text is refused: it is not one SELECT or WITH statement, it holds a word that writes, or it cannot be read one way. */
export type SqlProblem = 'not-one' | 'writes' | 'unread';

const SPACE = /[ \t\n\r\f\v]+/y;
const LINE_COMMENT = /--[^\n\r]*/y;
const WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
/** A number or a `$1`; what follows it may not be a word, a digit, a dot or a dollar sign. */
const NUMERAL = /(?:\$\d+|0[xob][\da-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?\d+)?)(?![\w$.\u0080-\uffff])/iy;
const UNICODE = /u&(?=['"])/iy;
const DOLLAR_TAG = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y;

/** The tokens of `sql` under one reading of a backslash in a plain `'…'`; `undefined` when it cannot be read one way. */
function tokensOf(sql: string, backslashEscapes: boolean): Token[] | undefined {
  const tokens: Token[] = [];
  let at = 0;
  const match = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const found = pattern.exec(sql)?.[0];
    if (found !== undefined) at += found.length;
    return found;
  };
  /** Moves past the quoted form that opens at `at`; false when it does not end. */
  const quoted = (quote: string, escapes: boolean): boolean => {
    for (at += 1; at < sql.length; at += 1) {
      if (escapes && sql[at] === '\\') at += 1;
      else if (sql[at] === quote) {
        at += 1;
        if (sql[at] !== quote) return true;
      }
    }
    return false;
  };
  /** Moves to the next part of a quoted text that ended at `at`: a quote after white space and line comments with a line
   *  break in them. False, and no move, when there is none. */
  const continued = (): boolean => {
    const end = at;
    while (match(SPACE) !== undefined || match(LINE_COMMENT) !== undefined);
    if (sql[at] === "'" && /[\n\r]/.test(sql.slice(end, at))) return true;
    at = end;
    return false;
  };
  const blockComment = (): boolean => {
    let depth = 0;
    while (at < sql.length) {
      if (sql.startsWith('/*', at)) {
        depth += 1;
        at += 2;
      } else if (sql.startsWith('*/', at)) {
        depth -= 1;
        at += 2;
        if (depth === 0) return true;
      } else at += 1;
    }
    return false;
  };
  while (at < sql.length) {
    if (match(SPACE) !== undefined || match(LINE_COMMENT) !== undefined) continue;
    if (sql.startsWith('/*', at)) {
      if (!blockComment()) return undefined;
      continue;
    }
    const c = sql.charAt(at);
    if (c === '"') {
      if (!quoted('"', false)) return undefined;
      tokens.push(NAME);
      continue;
    }
    // `U&` directly before a quote belongs to the quoted form; the next turn reads the quote.
    if (match(UNICODE) !== undefined) continue;
    const word = match(WORD);
    const escapeText = word?.toLowerCase() === 'e' && sql[at] === "'";
    if (escapeText || c === "'") {
      do {
        if (!quoted("'", escapeText || backslashEscapes)) return undefined;
      } while (continued());
      tokens.push(TEXT);
      continue;
    }
    if (word !== undefined) {
      tokens.push(word.toLowerCase());
      continue;
    }
    if (/[\d$]/.test(c) || (c === '.' && /\d/.test(sql.charAt(at + 1)))) {
      if (match(NUMERAL) !== undefined) {
        tokens.push(NUMBER);
        continue;
      }
      const tag = match(DOLLAR_TAG);
      const end = tag === undefined ? -1 : sql.indexOf(tag, at);
      if (tag === undefined || end === -1) return undefined;
      at = end + tag.length;
      tokens.push(TEXT);
      continue;
    }
    tokens.push(c);
    at += 1;
  }
  return tokens;
}

/** Whether the token at `i` is read as a name whatever word it is: directly after `name.`, or after the keyword AS. An AS
 *  that itself follows a dot or another AS may be a name, and is not counted as the keyword. */
function isName(tokens: readonly Token[], i: number): boolean {
  const before = tokens[i - 2] ?? '';
  if (tokens[i - 1] === '.') return before === NAME || /^[a-z_\u0080-\uffff]/.test(before);
  return tokens[i - 1] === 'as' && before !== '.' && before !== 'as';
}

function problemOf(tokens: readonly Token[] | undefined): SqlProblem | undefined {
  if (tokens === undefined) return 'unread';
  if (tokens[0] !== 'select' && tokens[0] !== 'with') return 'not-one';
  const semicolon = tokens.indexOf(';');
  if (semicolon !== -1 && semicolon !== tokens.length - 1) return 'not-one';
  return tokens.some((t, i) => WRITING.has(t) && !isName(tokens, i)) ? 'writes' : undefined;
}

/** Why `sql` is refused; `undefined` when it may be sent. A text that passes only when a backslash in a plain `'…'` is
 *  read as itself cannot be read one way. */
export function sqlProblem(sql: unknown): SqlProblem | undefined {
  if (typeof sql !== 'string') return 'not-one';
  return problemOf(tokensOf(sql, false)) ?? (problemOf(tokensOf(sql, true)) === undefined ? undefined : 'unread');
}

/** Whether `sql` may be sent. */
export const isOneReadStatement = (sql: unknown): boolean => sqlProblem(sql) === undefined;

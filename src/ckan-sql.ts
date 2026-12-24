// Whether a text is one SELECT or WITH statement that writes nothing, as far as its words show: what this package asks of
// the `sql` of a `ckan_datastore_search_sql` call before it is sent.
//
// The DataStore is PostgreSQL, so the text is read by PostgreSQL's lexical forms: `--` comments, block comments, which
// nest, `"…"` names, `'…'` and `E'…'` text, and `$tag$…$tag$` text. A backslash in a plain `'…'` is read both ways a
// server may be set to read it (as itself, or as an escape), and the text must pass under both. A text that cannot be
// read one way is refused: a quote or a comment that does not end, or a word directly after a number.
//
// The text is read as tokens, not parsed. A statement that writes is known by its first words, where a statement can
// begin inside another one: after `(` or `)`, or after a WITH's SEARCH or CYCLE clause. INTO is a reserved word, so an unquoted one that is no name (after
// AS or a dot) writes: INSERT INTO, MERGE INTO, or SELECT … INTO, which makes a table. What a function does when a
// statement calls it cannot be seen here.

/** One token: a word in lower case, a quoted name or text (`"`), a number (`0`), or any other character. */
type Token = string;
const QUOTED = '"';
const NUMBER = '0';

const SPACE = /[ \t\n\r\f\v]+/y;
const LINE_COMMENT = /--[^\n\r]*/y;
const WORD = /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y;
/** A number or a `$1`; what follows it may not be a word, a digit or a dollar sign. */
const NUMERAL = /(?:\$\d+|0[xob][\da-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?\d+)?)(?![\w$\u0080-\uffff])/iy;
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
      tokens.push(QUOTED);
      continue;
    }
    const word = match(WORD);
    const escapeText = word?.toLowerCase() === 'e' && sql[at] === "'";
    if (escapeText || c === "'") {
      do {
        if (!quoted("'", escapeText || backslashEscapes)) return undefined;
      } while (continued());
      tokens.push(QUOTED);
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
      tokens.push(QUOTED);
      continue;
    }
    tokens.push(c);
    at += 1;
  }
  return tokens;
}

/** Whether the token at `i` begins, or is part of, a statement that writes. */
function writes(tokens: readonly Token[], i: number): boolean {
  const before = tokens[i - 1];
  if (tokens[i] === 'into') return before !== 'as' && before !== '.';
  // After a name that ends a SEARCH or CYCLE clause (SET name, USING name), too: the statement of a WITH follows it.
  const afterClause = ['set', 'using', 'uescape'].includes(tokens[i - 2] ?? '');
  if (before !== '(' && before !== ')' && !afterClause) return false;
  if (tokens[i] === 'delete') return tokens[i + 1] === 'from';
  if (tokens[i] === 'update') return tokens.includes('set', i + 1);
  return false;
}

/** Whether `sql` is one SELECT or WITH statement that writes nothing, under both readings of a backslash. */
export function isOneReadStatement(sql: unknown): boolean {
  if (typeof sql !== 'string') return false;
  return [false, true].every((backslashEscapes) => {
    const tokens = tokensOf(sql, backslashEscapes);
    if (tokens === undefined) return false;
    if (tokens[0] !== 'select' && tokens[0] !== 'with') return false;
    const semicolon = tokens.indexOf(';');
    if (semicolon !== -1 && semicolon !== tokens.length - 1) return false;
    return !tokens.some((_, i) => writes(tokens, i));
  });
}

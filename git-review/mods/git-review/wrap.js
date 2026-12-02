// Soft wrap for the diff, as VS Code does it: a line too long for its column
// goes on over more rows, broken after a space where there is one, mid-word
// where there isn't, and its later rows start at the line's own indent.
// The line keeps its one number. No herdr imports, so node can test it.

const TAB = 4;
// East Asian wide and fullwidth characters and emoji take two cells of a monospace font.
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;
const cells = (ch) => (WIDE.test(ch) ? 2 : 1);

// Tabs to spaces, to the next stop of four, so a cell count is a width.
export function expandTabs(text) {
  if (!text.includes("\t")) return text;
  const wide = WIDE.test(text);
  let out = "", col = 0;
  for (const [i, part] of text.split("\t").entries()) {
    if (i) { const n = TAB - (col % TAB); out += " ".repeat(n); col += n; }
    out += part;
    col += wide ? Array.from(part).reduce((n, ch) => n + cells(ch), 0) : part.length;
  }
  return out;
}

const indentOf = (s, cols) => { const n = s.length - s.replace(/^ +/, "").length; return n > cols / 2 ? 0 : n; };

// `text` in rows of at most `cols` cells: { rows, indent }. Every row but the
// first is drawn `indent` cells in; an indent of more than half the column is dropped.
// Most lines fit or are plain one-cell text, and those never go character by
// character: the whole diff is wrapped inside one frame.
export function wrapLine(text, cols) {
  cols = Math.max(8, Math.floor(cols) || 8);
  if (text.length * 2 <= cols && !text.includes("\t")) return { rows: [text], indent: 0 };
  const s = expandTabs(text);
  if (WIDE.test(s)) return wrapCells(s, cols);
  if (s.length <= cols) return { rows: [s], indent: 0 };
  const indent = indentOf(s, cols), rows = [];
  let start = 0;
  while (start < s.length) {
    let end = Math.min(s.length, start + (rows.length ? cols - indent : cols));
    if (end < s.length && s[end] !== " ") {
      const space = s.lastIndexOf(" ", end - 1);
      if (space > start && (rows.length || space >= indent)) end = space + 1; // after the last space, keeping the word whole
    }
    while (end < s.length && s[end] === " ") end++; // spaces at a break end this row, as VS Code has it
    rows.push(s.slice(start, end));
    start = end;
  }
  return { rows, indent };
}

// The same, cell by cell, for a line with wide characters in it.
function wrapCells(s, cols) {
  const chars = Array.from(s);
  if (chars.reduce((n, ch) => n + cells(ch), 0) <= cols) return { rows: [s], indent: 0 };
  const indent = indentOf(s, cols), rows = [];
  let start = 0;
  while (start < chars.length) {
    const room = rows.length ? cols - indent : cols;
    let used = 0, end = start, space = -1;
    while (end < chars.length && used + cells(chars[end]) <= room) {
      if (chars[end] === " " && end > start && (rows.length || end >= indent)) space = end; // not inside the indent
      used += cells(chars[end]); end++;
    }
    if (end < chars.length && space > start && chars[end] !== " ") end = space + 1;
    if (end === start) end = start + 1; // a column narrower than one wide character
    while (end < chars.length && chars[end] === " ") end++;
    rows.push(chars.slice(start, end).join(""));
    start = end;
  }
  return { rows, indent };
}

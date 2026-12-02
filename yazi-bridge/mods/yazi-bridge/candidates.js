// Path-shaped words in a terminal's text, newest (lowest, rightmost) first. Pure, so it can be tested
// without the app. Based on path-menu by Lakris2407 (Apache-2.0); see NOTICE. Changed here: Unicode
// letters count as name characters, more prose and markdown punctuation is removed, file:// is read.
const W = "\\p{L}\\p{N}_";
const START = new RegExp(`^(~\\/|\\.{1,2}\\/|\\/[${W}.~-]|[${W}.-]+\\/|[${W}-][${W}.-]*\\.[A-Za-z0-9]{1,8}$)`, "u");
export const BARE = new RegExp(`^[${W}-][${W}.-]*\\.[A-Za-z0-9]{1,8}$`, "u");
const OPEN = /^[`'"(\[<«“*]+/u;
const TAIL = /[`'")\]>,;!?.:»”*]+$/u;
const MAX_WORDS = 8, MAX_BEFORE = 4, MAX_GROUPS = 400;

const clean = (s) => s.replace(TAIL, "").replace(/(:\d+){1,2}$|#L\d+(-L?\d+)?$/, "").replace(TAIL, "");

function unlink(s) {
  if (!s.startsWith("file://")) return s;
  const path = s.replace(/^file:\/\/(localhost)?/, "");
  try { return decodeURIComponent(path); } catch { return path; }
}

// Each group holds one starting word with the words after it, for names with spaces.
export function candidates(text) {
  const lines = text.split("\n"), out = [];
  for (let row = lines.length - 1; row >= 0 && out.length < MAX_GROUPS; row--) {
    const line = lines[row], words = [...line.matchAll(/\S+/g)];
    // A long path can wrap onto the next row; its first word may finish it.
    const wrap = (lines[row + 1] ?? "").trimStart().split(/\s/)[0] ?? "";
    for (let i = words.length - 1; i >= 0; i--) {
      const word = unlink(words[i][0].replace(OPEN, ""));
      if (!START.test(clean(word)) && !START.test(word)) continue;
      const begin = words[i].index + words[i][0].length - words[i][0].replace(OPEN, "").length, group = [];
      for (let j = i; j < Math.min(words.length, i + MAX_WORDS); j++) {
        const raw = unlink(line.slice(begin, words[j].index + words[j][0].length));
        group.push(clean(raw));
        if (j === words.length - 1 && wrap) group.push(clean(raw + wrap));
      }
      // A bare name may have spaces too: "итоговый отчёт.md". Only existing candidates survive later.
      if (BARE.test(clean(word))) {
        const end = words[i].index + words[i][0].length;
        for (let j = i - 1; j >= Math.max(0, i - MAX_BEFORE); j--) group.push(clean(line.slice(words[j].index, end).replace(OPEN, "")));
      }
      out.push([...new Set(group.filter((c) => c.length > 1))]);
    }
  }
  return out;
}

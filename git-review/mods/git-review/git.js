// Git for the review window, with no herdr imports so node can test it:
// status split into Staged and Changes, one file's diff cut into hunks, the
// patch that stages, unstages or reverts one hunk, the history log, and the
// argv behind every button. Commands are argv arrays, never a shell line.
//
// Borrowed from herdr-git-changes by aBER (https://github.com/aBER0724/herdr-git-changes,
// MIT, see LICENSES/MIT-herdr-git-changes.txt): READ, the porcelain v2 reading in
// parseStatus(), parseRefs(), parseLog(), labelsOf(), withUncommitted(), historyArgs(),
// ago() and gitError(). Those in turn follow herdr-git-graph by Rabeeh T A (MIT) and
// Herdr's shipped Changes mod (Apache-2.0).

// Reads write nothing under .git, so the folder watch doesn't wake on our own refreshes.
// The diff settings keep patches in the shape `git apply` takes back, whatever the
// person's config says.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false",
  "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "-c", "core.quotePath=false"];
export const STATUS = ["status", "--porcelain=v2", "--branch", "-z", "--no-renames", "--untracked-files=all"];
const DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];
export const LIMIT = 2000;

const letter = (c) => (c === "T" ? "M" : c === "C" || c === "R" ? "A" : c);

// `git status --porcelain=v2 --branch -z`: the branch, what's staged (X) and what's
// changed in the worktree (Y), untracked files and conflicts going with the changes.
export function parseStatus(text) {
  const branch = { head: null, oid: null, upstream: null, ahead: 0, behind: 0, detached: false };
  const staged = [], changes = [];
  const tokens = text.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    if (entry.startsWith("# ")) {
      const [, field, ...rest] = entry.split(" "), value = rest.join(" ");
      if (field === "branch.oid") branch.oid = value === "(initial)" ? null : value;
      else if (field === "branch.head") { branch.detached = value === "(detached)"; branch.head = branch.detached ? null : value; }
      else if (field === "branch.upstream") branch.upstream = value;
      else if (field === "branch.ab") { const m = /^\+(\d+) -(\d+)$/.exec(value); if (m) { branch.ahead = +m[1]; branch.behind = +m[2]; } }
      continue;
    }
    const kind = entry[0], parts = entry.split(" ");
    if (kind === "?") { changes.push({ path: entry.slice(2), status: "U", untracked: true }); continue; }
    if (kind === "u") { changes.push({ path: parts.slice(10).join(" "), status: "!", conflict: true }); continue; }
    if (kind !== "1" && kind !== "2") continue;
    const path = parts.slice(kind === "1" ? 8 : 9).join(" ");
    if (kind === "2") i++;
    const [x, y] = parts[1];
    const submodule = parts[2][0] === "S";
    if (x !== ".") staged.push({ path, status: letter(x), submodule });
    if (y !== ".") changes.push({ path, status: letter(y), submodule });
  }
  return { branch, staged, changes };
}

// `git diff --numstat -z`: "add\tdel\tpath\0" per file.
export function parseNumstat(text) {
  const stats = {};
  for (const entry of text.split("\0")) {
    const [a, d, ...parts] = entry.split("\t");
    if (!parts.length) continue;
    stats[parts.join("\t")] = { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" };
  }
  return stats;
}

// --- one file's diff --------------------------------------------------------

// What a file in an area shows: the index against HEAD (staged), the worktree
// against the index (changes), or a commit against its first parent.
export function fileDiffArgs(area, path, hash) {
  if (area === "staged") return ["diff", "--cached", ...DIFF, "--", path];
  if (area === "commit") return ["show", "--format=", "-p", "--diff-merges=first-parent", ...DIFF, hash, "--", path];
  return ["diff", ...DIFF, "--", path];
}

// A commit's files: `git show --name-status -z`, then numstat for the counts.
export const commitFilesArgs = (hash) => ["show", "--format=", "--name-status", "-z", "--diff-merges=first-parent", "--no-renames", hash];
export const commitNumstatArgs = (hash) => ["show", "--format=", "--numstat", "-z", "--diff-merges=first-parent", "--no-renames", hash];
export const commitInfoArgs = (hash) => ["show", "-s", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%at%x1f%b", hash];

export function parseNameStatus(text) {
  const out = [], t = text.split("\0").filter((x, i, a) => x || i < a.length - 1);
  for (let i = 0; i + 1 < t.length; i += 2) if (t[i]) out.push({ status: letter(t[i][0]), path: t[i + 1] });
  return out;
}

// One file's unified diff: the header (everything before the first @@, which a
// patch needs back) and its hunks, each with its own lines.
export function parseDiff(text) {
  const lines = text.replace(/\n$/, "").split("\n");
  const header = [], hunks = [];
  let binary = false, hunk = null;
  for (const line of lines) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
    if (m) {
      hunk = { header: line, oldStart: +m[1], oldCount: m[2] === undefined ? 1 : +m[2], newStart: +m[3], newCount: m[4] === undefined ? 1 : +m[4], context: m[5].trim(), lines: [] };
      hunks.push(hunk);
      continue;
    }
    if (!hunk) {
      if (line.startsWith("Binary files") || line === "GIT binary patch") binary = true;
      if (line || header.length) header.push(line);
      continue;
    }
    hunk.lines.push(line);
  }
  // A trailing empty line from the split isn't part of the last hunk.
  if (hunk && hunk.lines.length && hunk.lines[hunk.lines.length - 1] === "") hunk.lines.pop();
  return { header: header.filter((l) => l !== ""), hunks, binary };
}

// A new file nobody has added yet, as a diff of one hunk (shown, never applied).
export function untrackedDiff(text) {
  if (text === null) return { header: [], hunks: [], binary: true, note: "Can't show this file (binary, too large or unreadable)" };
  if (text.includes("\0")) return { header: [], hunks: [], binary: true, note: "Binary file" };
  if (!text) return { header: [], hunks: [], binary: false, note: "Empty new file" };
  const body = text.replace(/\n$/, "").split("\n");
  return { header: [], hunks: [{ header: `@@ -0,0 +1,${body.length} @@`, oldStart: 0, oldCount: 0, newStart: 1, newCount: body.length, context: "", lines: body.map((l) => `+${l}`) }], binary: false };
}

// The patch that carries one hunk: the file's header and that hunk alone.
// `git apply` finds it by its context lines, so the other hunks don't matter.
export function hunkPatch(diff, index) {
  const h = diff.hunks[index];
  return [...diff.header, h.header, ...h.lines].join("\n") + "\n";
}

// What each hunk button runs. The patch goes in through sh's stdin, so the
// same call works here and on another machine.
const APPLY = 'printf "%s" "$1" | git apply --whitespace=nowarn ';
export function hunkAction(action, patch) {
  const flags = action === "stage" ? "--cached" : action === "unstage" ? "--cached -R" : "-R";
  return ["sh", ["-c", `${APPLY}${flags} -`, "sh", patch]];
}

// The lines a hunk changes, as a comment cites them: the new lines it adds,
// else the old lines it removes.
export function hunkLines(hunk) {
  let old = hunk.oldStart, next = hunk.newStart;
  const added = [], removed = [];
  for (const line of hunk.lines) {
    const k = line[0];
    if (k === "+") added.push(next++);
    else if (k === "-") removed.push(old++);
    else if (k === " ") { old++; next++; }
  }
  const span = (a) => (a.length === 0 ? "" : a[0] === a[a.length - 1] ? `${a[0]}` : `${a[0]}-${a[a.length - 1]}`);
  return added.length ? { lines: span(added), removed: false } : { lines: span(removed), removed: true };
}

// A hunk's identity for comments: its file and the lines it changes, not where
// it sits, so a comment stays on it when it moves from Changes to Staged or
// lines above it come and go.
export function hunkSig(path, hunk) {
  const text = path + "\0" + hunk.lines.filter((l) => l[0] === "+" || l[0] === "-").join("\n");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

// The rows of a two-column view: each hunk opens with its own header row, then
// removed and added lines side by side, paired by position inside one run of
// changes and never across a context line.
export function sideRows(diff) {
  const rows = [];
  diff.hunks.forEach((h, hunk) => {
    rows.push({ kind: "@", hunk, text: h.header });
    let old = h.oldStart, next = h.newStart;
    const removed = [], added = [];
    const flush = () => {
      for (let i = 0; i < Math.max(removed.length, added.length); i++) rows.push({ kind: "pair", hunk, left: removed[i] ?? null, right: added[i] ?? null });
      removed.length = 0; added.length = 0;
    };
    for (const line of h.lines) {
      const k = line[0], text = clip(line.slice(1));
      if (k === "-") removed.push({ kind: "-", number: old++, text });
      else if (k === "+") added.push({ kind: "+", number: next++, text });
      else if (k === " ") { flush(); rows.push({ kind: "pair", hunk, left: { kind: " ", number: old++, text }, right: { kind: " ", number: next++, text } }); }
      // "\ No newline at end of file" belongs to the patch, not the view.
    }
    flush();
  });
  return rows;
}
// The rows of a one-column view: each hunk's header, then its lines in diff order,
// a line carrying its old number, its new number or both.
export function unifiedRows(diff) {
  const rows = [];
  diff.hunks.forEach((h, hunk) => {
    rows.push({ kind: "@", hunk, text: h.header });
    let old = h.oldStart, next = h.newStart;
    for (const line of h.lines) {
      const k = line[0], text = clip(line.slice(1));
      if (k === "-") rows.push({ kind: "line", hunk, type: "-", old: old++, new: null, text });
      else if (k === "+") rows.push({ kind: "line", hunk, type: "+", old: null, new: next++, text });
      else if (k === " ") rows.push({ kind: "line", hunk, type: " ", old: old++, new: next++, text });
    }
  });
  return rows;
}
const clip = (s) => (s.length > 2000 ? s.slice(0, 2000) + "… (line cut)" : s || " ");

// --- buttons ----------------------------------------------------------------

export const stageFileArgs = (paths) => ["add", "-A", "--", ...paths];
export const unstageFileArgs = (paths, hasHead) => (hasHead ? ["restore", "--staged", "--", ...paths] : ["rm", "--cached", "-q", "-r", "--", ...paths]);
// Back to what the index holds; with nothing in the index under that path, there's nothing to go back to.
export const revertFileArgs = (paths) => ["restore", "--worktree", "--", ...paths];

export function commitArgs({ message, amend, staged }) {
  const text = message.trim();
  if (!text && !amend) return { error: "Write a commit message" };
  if (!amend && !staged) return { error: "Nothing is staged" };
  return { args: ["commit", ...(amend ? ["--amend"] : []), ...(text ? ["-m", text] : ["--no-edit"])] };
}
// Undoes the last commit and keeps its changes staged; the root commit leaves an unborn branch.
export const uncommitArgs = (hasParent) => (hasParent ? ["reset", "-q", "--soft", "HEAD~1"] : ["update-ref", "-d", "HEAD"]);
export const switchArgs = (name) => ["switch", name];
export const BRANCHES = ["for-each-ref", "--sort=-committerdate", "--count=40", "--format=%(refname:short)", "refs/heads"];

// --- history ----------------------------------------------------------------

export function historyArgs({ all, limit }) {
  const scope = all ? ["--exclude=refs/remotes/*", "--exclude=refs/stash", "--all"] : ["HEAD"];
  return ["log", ...scope, "--date-order", "--decorate=full", `-n${limit}`,
    "--format=%x1e%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%at%x1f%D"];
}

export function parseRefs(text) {
  const refs = [];
  for (let name of text ? text.split(", ") : []) {
    const head = name.startsWith("HEAD -> ");
    if (head) name = name.slice(8);
    if (name === "HEAD") refs.push({ kind: "detached", name: "HEAD" });
    else if (name.startsWith("refs/heads/")) refs.push({ kind: "branch", name: name.slice(11), head });
    else if (name.startsWith("tag: refs/tags/")) refs.push({ kind: "tag", name: name.slice(15) });
    else if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD")) refs.push({ kind: "remote", name: name.slice(13) });
  }
  return refs;
}

export function parseLog(text) {
  return text.split("\x1e").filter((r) => r.trim()).map((record) => {
    const [hash, short, parents, subject, author, time, refs] = record.replace(/\n$/, "").split("\x1f");
    const parsed = parseRefs(refs);
    return { hash, short, parents: parents ? parents.split(" ") : [], subject, author, time: Number(time), when: ago(Number(time)),
      refs: parsed, head: parsed.some((r) => r.head || r.kind === "detached") };
  });
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function ago(seconds) {
  const s = Date.now() / 1000 - seconds;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)}d`;
  const d = new Date(seconds * 1000);
  return d.getFullYear() === new Date().getFullYear() ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

// Branch and tag labels of a row, the checked-out branch first.
export function labelsOf(commit) {
  const out = [];
  for (const r of commit.refs) {
    if (r.kind === "detached") out.push({ kind: "head", text: "HEAD", head: true });
    else if (r.kind === "branch") out.push({ kind: "branch", text: r.name, head: r.head });
    else if (r.kind === "tag") out.push({ kind: "tag", text: r.name });
  }
  return out.sort((a, b) => Number(Boolean(b.head)) - Number(Boolean(a.head)));
}

// The working tree as the newest row, drawn dashed to HEAD.
export const UNCOMMITTED = "*";
export function withUncommitted(commits, changes, head) {
  if (!changes) return commits;
  return [{ hash: UNCOMMITTED, uncommitted: true, dashed: true, parents: head ? [head] : [], refs: [], head: false,
    subject: `Uncommitted changes (${changes})`, author: "", time: null, when: "" }, ...commits];
}

// Git's own words, without its hints.
export function gitError(result) {
  const lines = (result.stderr || result.stdout || "").split("\n").map((l) => l.trimEnd()).filter((l) => l && !l.startsWith("hint:"));
  return lines.slice(-6).join("\n") || `git exited with ${result.code}`;
}

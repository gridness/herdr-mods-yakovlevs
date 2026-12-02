// node --test tests/: the git layer against real repositories in a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as G from "../mods/git-review/git.js";
import { formatReview } from "../mods/git-review/review.js";

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_CONFIG_GLOBAL: "/dev/null" };
const run = (cwd, cmd, args) => execFileSync(cmd, args, { cwd, env: ENV, encoding: "utf8" });
const git = (cwd, ...args) => run(cwd, "git", [...G.READ, ...args]);

function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), "git-review-"));
  run(dir, "git", ["init", "-q", "-b", "main"]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  run(dir, "git", ["add", "-A"]);
  run(dir, "git", ["commit", "-q", "-m", "first"]);
  return dir;
}

const lines = (n, f = (i) => `line ${i}`) => Array.from({ length: n }, (_x, i) => f(i + 1)).join("\n") + "\n";
const apply = (dir, action, patch) => { const [cmd, args] = G.hunkAction(action, patch); return run(dir, cmd, args); };

test("two hunks of one file: stage one, unstage it, revert the other", () => {
  const dir = repo({ "a.txt": lines(30) });
  try {
    writeFileSync(join(dir, "a.txt"), lines(30, (i) => (i === 3 ? "changed 3" : i === 25 ? "changed 25" : `line ${i}`)));
    const diff = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "a.txt")));
    assert.equal(diff.hunks.length, 2);
    assert.deepEqual(G.hunkLines(diff.hunks[0]), { lines: "3", removed: false });

    apply(dir, "stage", G.hunkPatch(diff, 0));
    const staged = G.parseDiff(git(dir, ...G.fileDiffArgs("staged", "a.txt")));
    assert.equal(staged.hunks.length, 1);
    assert.ok(staged.hunks[0].lines.includes("+changed 3"));
    assert.equal(G.hunkSig("a.txt", staged.hunks[0]), G.hunkSig("a.txt", diff.hunks[0]), "a comment follows the hunk into Staged");

    const left = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "a.txt")));
    assert.equal(left.hunks.length, 1);
    assert.ok(left.hunks[0].lines.includes("+changed 25"));

    apply(dir, "unstage", G.hunkPatch(staged, 0));
    assert.equal(git(dir, "diff", "--cached"), "");

    const both = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "a.txt")));
    apply(dir, "revert", G.hunkPatch(both, 1));
    const text = readFileSync(join(dir, "a.txt"), "utf8");
    assert.ok(text.includes("changed 3") && !text.includes("changed 25"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("status splits staged and changed, untracked and Cyrillic paths with spaces", () => {
  const dir = repo({ "a.txt": "a\n", "b.txt": "b\n" });
  try {
    writeFileSync(join(dir, "a.txt"), "a2\n");
    run(dir, "git", ["add", "a.txt"]);
    writeFileSync(join(dir, "a.txt"), "a3\n");
    writeFileSync(join(dir, "новый файл.md"), "привет\n");
    run(dir, "git", ["rm", "-q", "b.txt"]);
    const s = G.parseStatus(git(dir, ...G.STATUS));
    assert.deepEqual(s.staged.map((e) => `${e.status} ${e.path}`), ["M a.txt", "D b.txt"]);
    assert.deepEqual(s.changes.map((e) => `${e.status} ${e.path}`), ["M a.txt", "U новый файл.md"]);
    assert.equal(s.branch.head, "main");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a new file staged as a whole unstages through its one hunk; a deleted file reverts", () => {
  const dir = repo({ "keep.txt": "k\n", "gone.txt": "g1\ng2\n" });
  try {
    writeFileSync(join(dir, "файл с пробелом.txt"), "x\ny\n");
    run(dir, "git", ["add", "файл с пробелом.txt"]);
    const added = G.parseDiff(git(dir, ...G.fileDiffArgs("staged", "файл с пробелом.txt")));
    apply(dir, "unstage", G.hunkPatch(added, 0));
    assert.equal(git(dir, "diff", "--cached", "--name-only"), "");

    rmSync(join(dir, "gone.txt"));
    const deleted = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "gone.txt")));
    assert.deepEqual(G.hunkLines(deleted.hunks[0]), { lines: "1-2", removed: true });
    apply(dir, "revert", G.hunkPatch(deleted, 0));
    assert.ok(existsSync(join(dir, "gone.txt")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a file without a final newline keeps its marker in the patch", () => {
  const dir = repo({ "n.txt": "one\ntwo" });
  try {
    writeFileSync(join(dir, "n.txt"), "one\nTWO");
    const diff = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "n.txt")));
    assert.ok(G.hunkPatch(diff, 0).includes("\\ No newline at end of file"));
    apply(dir, "stage", G.hunkPatch(diff, 0));
    assert.equal(run(dir, "git", ["show", ":n.txt"]), "one\nTWO");
    const rows = G.sideRows(diff);
    assert.ok(rows.every((r) => r.kind === "@" || !String(r.left?.text ?? r.right?.text).startsWith(" No newline")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("side rows pair removed and added lines inside a run only", () => {
  const diff = G.parseDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,4 +1,4 @@ ctx\n-a\n-b\n+A\n same\n-c\n+C\n+D\n");
  const rows = G.sideRows(diff);
  assert.equal(rows[0].kind, "@");
  assert.deepEqual(rows.slice(1).map((r) => [r.left?.text ?? null, r.right?.text ?? null]),
    [["a", "A"], ["b", null], ["same", "same"], ["c", "C"], [null, "D"]]);
  assert.equal(diff.hunks[0].context, "ctx");
});

test("unified rows keep diff order and number each side", () => {
  const diff = G.parseDiff("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -3,3 +3,3 @@\n-a\n+A\n same\n\\ No newline at end of file\n");
  const rows = G.unifiedRows(diff);
  assert.equal(rows[0].kind, "@");
  assert.deepEqual(rows.slice(1).map((r) => [r.type, r.old, r.new, r.text]),
    [["-", 3, null, "a"], ["+", null, 3, "A"], [" ", 4, 4, "same"]]);
});

test("a commit's files and its diff", () => {
  const dir = repo({ "a.txt": "a\n" });
  try {
    writeFileSync(join(dir, "a.txt"), "b\n");
    writeFileSync(join(dir, "c.txt"), "c\n");
    run(dir, "git", ["add", "-A"]); run(dir, "git", ["commit", "-q", "-m", "second"]);
    const files = G.parseNameStatus(git(dir, ...G.commitFilesArgs("HEAD")));
    assert.deepEqual(files, [{ status: "M", path: "a.txt" }, { status: "A", path: "c.txt" }]);
    const d = G.parseDiff(git(dir, ...G.fileDiffArgs("commit", "c.txt", "HEAD")));
    assert.deepEqual(G.hunkLines(d.hunks[0]), { lines: "1", removed: false });
    const log = G.parseLog(git(dir, ...G.historyArgs({ all: true, limit: 10 })));
    assert.deepEqual(log.map((c) => c.subject), ["second", "first"]);
    assert.ok(log[0].head);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the copied review: English, grouped, comments as typed", () => {
  const text = formatReview({ root: "/Users/me/pets/foo", machine: "dev-box" }, [
    { kind: "hunk", path: "src/store.ts", lines: "4-6", text: "Зачем парсить здесь?" },
    { kind: "file", path: "src/app.ts", text: "это зачем?" },
    { kind: "hunk", path: "src/app.ts", lines: "12", removed: true, text: "надо было оставить\nи вот это тоже" },
    { kind: "commit", commit: { hash: "3a3e2321", short: "3a3e232", subject: "Persist notes" }, text: "разбей на два" },
    { kind: "hunk", path: "x.ts", lines: "1", commit: { hash: "3a3e2321", short: "3a3e232", subject: "Persist notes" }, text: "ok?" },
    { kind: "file", path: "empty.ts", text: "   " },
  ]);
  assert.equal(text, [
    "Review comments for the git repository /Users/me/pets/foo on dev-box.",
    "Line numbers are in the new version of each file unless marked as removed lines.",
    "",
    "Uncommitted changes:",
    "- src/app.ts (whole file): это зачем?",
    "- src/app.ts:12 (removed lines): надо было оставить\n  и вот это тоже",
    "- src/store.ts:4-6: Зачем парсить здесь?",
    "",
    'Commit 3a3e232 "Persist notes":',
    "- whole commit: разбей на два",
    "- x.ts:1: ok?",
    "",
  ].join("\n"));
  assert.equal(formatReview({ root: "/r", machine: null }, []), "");
});

test("hunk text with shell and printf specials goes through sh untouched", () => {
  const dir = repo({ "s.sh": "echo one\necho two\n" });
  try {
    const nasty = 'echo "$HOME" `id` %s %d \\n \'quote\' $(rm -rf nothing)';
    writeFileSync(join(dir, "s.sh"), `echo one\n${nasty}\n`);
    const diff = G.parseDiff(git(dir, ...G.fileDiffArgs("changes", "s.sh")));
    apply(dir, "stage", G.hunkPatch(diff, 0));
    assert.equal(run(dir, "git", ["show", ":s.sh"]), `echo one\n${nasty}\n`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("soft wrap: after spaces, mid-word when it must, later rows at the indent", async () => {
  const { wrapLine, expandTabs } = await import("../mods/git-review/wrap.js");
  assert.deepEqual(wrapLine("short", 10), { rows: ["short"], indent: 0 });
  assert.deepEqual(wrapLine("aaa bbb ccc ddd", 8).rows, ["aaa bbb ", "ccc ddd"]);
  assert.deepEqual(wrapLine("abcdefghijklmnopqrst", 8).rows, ["abcdefgh", "ijklmnop", "qrst"]);
  const indented = wrapLine("    one two three four", 12);
  assert.equal(indented.indent, 4);
  assert.deepEqual(indented.rows, ["    one two ", "three ", "four"]);
  assert.ok(indented.rows.slice(1).every((r) => r.length <= 12 - 4));
  assert.equal(expandTabs("\tx\ty"), "    x   y");
  assert.deepEqual(wrapLine("aaaa bbbb cccc", 9).rows, ["aaaa bbbb ", "cccc"]); // the space at the break stays behind
  assert.deepEqual(wrapLine("中文中文中文", 8).rows, ["中文中文", "中文"]);
  assert.equal(wrapLine("строка по-русски длиннее ширины", 12).rows.join(""), "строка по-русски длиннее ширины");
});

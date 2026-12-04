// Git review: a window over the terminals for reviewing what an agent changed,
// in the repository of the terminal that had focus when it opened (on its
// machine, through herdr-core, when that's another computer).
//
// Changes: the files (Staged, then Changes, a message box with Commit and Amend,
// the last commit with Uncommit) | the picked file's diff.
// History: the graph | the picked commit (its hash to copy, its files) | the diff.
// The graph never moves: picking a commit only changes the columns right of it.
// Columns are dragged wider or narrower and keep their width.
// The diff is two columns, or one when it's narrow (u switches). Each hunk's
// header row carries Stage and Revert (Changes), Unstage (Staged) and Comment.
// Comments hang on a hunk, a file or a commit; y copies them all, for an agent,
// to this computer's clipboard and clears them (Restore brings the last set back).
//
// Keys: ↑/↓ (j/k) files, in History commits (J/K files), n/p hunks, s stage or
// unstage the hunk (S the file), r revert the hunk, c comment the hunk (C the
// file), y copy comments, Y copy the commit's hash, u split/unified diff,
// Tab Changes/History, Ctrl+Enter commit, Esc back out or close.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, TextareaState, Textarea, Scrollbar, v_virtual_list, VirtualListScrollHandle, h_resizable, resizable_panel } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, notify, shared, setShared, props, closeOverlay, nextCommand, window as win } from "herdr";
import * as G from "./git.js";
import * as R from "./review.js";
import { History, icon } from "./history.js";
import { wrapLine } from "./wrap.js";

const COMMENTS = "git-review.comments", COPIED = "git-review.copied", LOOK = "git-review.look";
// Up and down walk the files, in History the commits; Shift+J/K the files there.
const KEYS = { up: "prev", k: "prev", down: "next", j: "next", enter: "open-commit", n: "next-hunk", p: "prev-hunk",
  s: "toggle-hunk", r: "revert-hunk", c: "comment-hunk", y: "copy", u: "toggle-view", tab: "switch-tab" };
const SHIFT_KEYS = { s: "toggle-file", c: "comment-file", j: "next-file", k: "prev-file", y: "copy-hash", tab: "switch-tab" };
const PAIR = 20, HUNK = 28, GUTTER = 28, NUM = 40, MARK = 16, BAR = 12; // BAR: room the scrollbar takes over the text
// Below this the diff body shows one column unless split was picked.
const SPLIT_MIN = 720, CACHE = 300;
const mono = () => settings().font_family ?? "monospace";
const plain = (x) => JSON.parse(JSON.stringify(x));
const base = (p) => p.split("/").pop();
const dir = (p) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
// A map that keeps only its newest CACHE entries.
const remember = (map, key, value) => { map.delete(key); map.set(key, value); if (map.size > CACHE) map.delete(map.keys().next().value); };

// The focused terminal's folder and machine, as Herdr's Changes panel finds it,
// or props { folder, on } when opened on one repository (a tab: tab.new {mod, props}).
function location() {
  const fixed = props()?.folder;
  if (fixed) return { cwd: fixed, on: props()?.on ?? null };
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on };
}

export default class GitReview extends View {
  init(_props, cx) {
    const where = location();
    this.cwd = where.cwd; this.on = where.on ?? null;
    this.root = null; this.branch = null; this.hasHead = false; this.staged = []; this.changes = []; this.last = null;
    // commit: History's picked commit, kept while Changes is shown; cursor: the graph's row.
    this.tab = "changes"; this.commit = null; this.cursor = null; this.tabSel = {};
    this.commits = new Map(); this.diffs = new Map(); // read once: a commit doesn't change
    this.sel = null; this.diff = null; this.hunk = 0; this.charW = null; // charW: one cell of the diff's monospace font, measured
    this.size = null; this.bodyW = 800; this.graphW = 320; // size: measured on the first frame, before the columns are laid out
    this.menu = null; this.menuFor = null; this.copiedHash = null; this.copiedSeq = 0; this.look = shared(LOOK) ?? {}; // look: { view, widths }
    this.history = new History(); this.historyScroll = VirtualListScrollHandle.new();
    this.diffScroll = VirtualListScrollHandle.new(); this.listId = `gr-diff-${Math.random().toString(36).slice(2)}`;
    this.handle = cx.focus_handle();
    this.message = ""; this.amend = false; this.typing = null;
    this.editor = TextareaState.new({ placeholder: "Message (Ctrl+Enter to commit)" });
    this.editor.set_auto_grow(2, 8);
    this.editor.on("change", (_e, cx) => { const had = Boolean(this.message.trim()); this.message = this.editor.value(); if (had !== Boolean(this.message.trim())) cx.notify(); });
    this.editor.on("submit", (e, cx) => { if (e.secondary) this.doCommit(cx); });
    this.editor.on("focus", (_e, cx) => { this.typing = "message"; cx.notify(); });
    this.editor.on("blur", (_e, cx) => { if (this.typing === "message") this.typing = null; cx.notify(); });
    this.box = TextareaState.new({ placeholder: "Comment for the agent (Ctrl+Enter to save, Esc to close)" });
    this.box.set_rows(4);
    this.box.on("submit", (e, cx) => { if (e.secondary) this.saveEdit(cx); });
    this.box.on("focus", (_e, cx) => { this.typing = "comment"; cx.notify(); });
    this.box.on("blur", (_e, cx) => { if (this.typing === "comment") this.typing = null; cx.notify(); });
    this.editing = null; this.showComments = false; this.branches = null;
    this.refresh(cx);
    cx.timer.every(this.on ? 4000 : 10000, (cx) => this.refresh(cx));
    cx.timer.after(30, () => this.kb());
    cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); this.command(c, cx); cx.notify(); } });
  }

  async close() { if (this.editing && this.box.value().trim()) this.saveEdit(null); }

  // --- reading ----------------------------------------------------------------

  git(args) { return exec("git", [...G.READ, ...args], { cwd: this.root, on: this.on }); }

  watch(cx) {
    if (this.on || this.watched === this.root) return;
    const root = this.watched = this.root;
    cx.spawn(async (cx) => {
      try { while (this.watched === root) { await watchFolder(root); if (this.watched === root) this.refresh(cx); } }
      catch { if (this.watched === root) this.watched = null; }
    });
  }

  refresh(cx) {
    if (!this.cwd) { this.error = "No folder: focus a terminal in a repository, then open this again"; return; }
    if (this.loading || this.busy) { this.again = true; return; }
    this.loading = true; this.again = false;
    cx.spawn(async (cx) => {
      try {
        if (!this.root) {
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: this.cwd, on: this.on });
          if (top.code !== 0) { this.error = `Not a git repository: ${this.cwd}`; return; }
          this.root = top.stdout.trim();
        }
        const status = await this.git(G.STATUS);
        if (status.code !== 0) throw new Error(G.gitError(status));
        const s = G.parseStatus(status.stdout);
        this.hasHead = Boolean(s.branch.oid);
        const [st, ch, last] = await Promise.all([
          this.hasHead ? this.git(["diff", "--cached", "--numstat", "-z", "--no-renames"]) : null,
          this.git(["diff", "--numstat", "-z", "--no-renames"]),
          this.hasHead ? this.git(["log", "-1", "--format=%x1e%H%x1f%h%x1f%P%x1f%s%x1f%an%x1f%at%x1f"]) : null]);
        const ns = st?.code === 0 ? G.parseNumstat(st.stdout) : {}, nc = ch.code === 0 ? G.parseNumstat(ch.stdout) : {};
        this.branch = s.branch;
        this.staged = s.staged.slice(0, G.LIMIT).map((e) => ({ ...e, area: "staged", ...(ns[e.path] ?? {}) }));
        this.changes = s.changes.slice(0, G.LIMIT).map((e) => ({ ...e, area: "changes", ...(nc[e.path] ?? {}) }));
        this.last = last?.code === 0 ? G.parseLog(last.stdout)[0] ?? null : null;
        if (this.tab === "history") await this.history.read((a) => this.git(a), { changes: s.staged.length + s.changes.length, head: s.branch.oid });
        this.error = null;
        this.watch(cx);
        if (this.tab === "changes") { this.keepSelection(); await this.loadDiff(); }
        else if (!this.commit) {
          // History opens on HEAD, so its three columns are never empty.
          const first = this.history.commits.find((c) => c.head && !c.uncommitted) ?? this.history.commits.find((c) => !c.uncommitted);
          if (first && !this.cursor) this.openCommit(first, cx);
        } else if (this.sel && !this.diff) await this.loadDiff();
      } catch (e) { this.error = String(e?.message ?? e); }
      finally {
        this.loading = false; cx.notify();
        if (this.again) this.refresh(cx);
      }
    });
  }

  // The commit on screen: History's picked one, none while Changes is shown.
  cur() { return this.tab === "history" ? this.commit : null; }
  files() { return this.tab === "history" ? this.commit?.files ?? [] : [...this.staged, ...this.changes]; }

  // The picked file stays picked; when it left its area (all staged, say), the
  // same path in the other area, else its neighbour, else the first file.
  keepSelection() {
    const files = this.files(), sel = this.sel;
    if (sel && files.some((f) => f.area === sel.area && f.path === sel.path)) return;
    const same = sel && files.find((f) => f.path === sel.path);
    const next = same ?? files[Math.min(this.selIndex ?? 0, files.length - 1)] ?? null;
    this.select(next);
  }

  select(file) {
    const prev = this.sel ? `${this.sel.area}:${this.sel.path}` : "";
    this.sel = file ? { area: file.area, path: file.path, untracked: Boolean(file.untracked), conflict: Boolean(file.conflict), binary: Boolean(file.binary), submodule: Boolean(file.submodule), status: file.status } : null;
    this.selIndex = file ? this.files().indexOf(file) : 0;
    if (`${this.sel?.area}:${this.sel?.path}` !== prev) { this.hunk = 0; this.diff = null; this.scrollTo = 0; }
  }

  async loadDiff() {
    const sel = this.sel;
    if (!sel) { this.diff = null; return; }
    const hash = sel.area === "commit" ? this.commit?.hash : null, key = `${sel.area}:${sel.path}:${hash ?? ""}`;
    let parsed, raw;
    if (hash && this.diffs.has(key)) {
      raw = this.diffs.get(key);
      parsed = G.parseDiff(raw);
      if (parsed.binary) parsed.note = "Binary file";
      else if (!parsed.hunks.length) parsed.note = "No text changes (mode or empty file)";
    } else if (sel.untracked) {
      raw = await readTextFile(`${this.root}/${sel.path}`, { on: this.on }).catch(() => null);
      parsed = G.untrackedDiff(raw);
    } else {
      const r = await this.git(G.fileDiffArgs(sel.area, sel.path, hash));
      if (r.code !== 0) throw new Error(G.gitError(r));
      raw = r.stdout;
      if (hash) remember(this.diffs, key, raw);
      parsed = G.parseDiff(raw);
      if (sel.conflict) parsed = { header: [], hunks: [], note: "Merge conflict: resolve it in the file, then stage the file to mark it resolved" };
      else if (parsed.binary) parsed.note = "Binary file";
      else if (!parsed.hunks.length) parsed.note = sel.submodule ? "Submodule changed" : "No text changes (mode or empty file)";
    }
    if (this.sel !== sel) return;
    if (this.diff?.key === key && this.diff.raw === raw) return;
    const sigs = parsed.hunks.map((h) => G.hunkSig(sel.path, h));
    this.diff = { key, raw, parsed, rows: G.sideRows(parsed), unified: G.unifiedRows(parsed), sigs };
    this.hunk = Math.min(this.hunk, Math.max(0, parsed.hunks.length - 1));
  }

  pick(file, cx) {
    this.select(file); this.kb();
    cx.spawn(async (cx) => { try { await this.loadDiff(); } catch (e) { this.error = String(e?.message ?? e); } cx.notify(); });
    cx.notify();
  }

  // --- acting -----------------------------------------------------------------

  // Runs [cmd, args] steps in the repository, stopping at the first failure, then reads everything again.
  act(cx, what, steps, after) {
    if (!this.root || this.busy) return;
    this.busy = what; this.note = null;
    cx.spawn(async (cx) => {
      try {
        for (const [cmd, args] of steps) {
          const r = await exec(cmd, args, { cwd: this.root, on: this.on });
          if (r.code !== 0) throw new Error(G.gitError(r));
        }
        after?.();
      } catch (e) { this.note = `${what} failed: ${String(e?.message ?? e)}`; }
      finally { this.busy = null; this.diff = null; this.refresh(cx); cx.notify(); }
    });
    cx.notify();
  }

  hunkAct(action, index, cx) {
    const sel = this.sel, diff = this.diff;
    if (!sel || !diff || this.cur() || !diff.parsed.hunks[index]) return;
    if (action === "revert" && (sel.area !== "changes" || sel.untracked)) return;
    if (action === "stage" && sel.area !== "changes") return;
    if (action === "unstage" && sel.area !== "staged") return;
    this.hunk = index;
    if (sel.untracked) return this.act(cx, "Stage", [["git", G.stageFileArgs([sel.path])]]);
    const label = action === "stage" ? "Stage hunk" : action === "unstage" ? "Unstage hunk" : "Revert hunk";
    this.act(cx, label, [G.hunkAction(action, G.hunkPatch(diff.parsed, index))]);
  }

  // s: the hunk goes the other way (Changes → Staged → Changes).
  toggleHunk(cx) { if (this.sel) this.hunkAct(this.sel.area === "staged" ? "unstage" : "stage", this.hunk, cx); }

  fileAct(action, file, cx) {
    if (!file || this.cur()) return;
    if (action === "stage") return this.act(cx, "Stage", [["git", G.stageFileArgs([file.path])]]);
    if (action === "unstage") return this.act(cx, "Unstage", [["git", G.unstageFileArgs([file.path], this.hasHead)]]);
    if (action === "revert" && !file.untracked) return this.act(cx, "Revert", [["git", G.revertFileArgs([file.path])]]);
  }

  allAct(action, cx) {
    if (action === "stage" && this.changes.length) this.act(cx, "Stage all", [["git", G.stageFileArgs(this.changes.map((f) => f.path))]]);
    if (action === "unstage" && this.staged.length) this.act(cx, "Unstage all", [["git", G.unstageFileArgs(this.staged.map((f) => f.path), this.hasHead)]]);
  }

  doCommit(cx) {
    if (this.busy) return;
    const c = G.commitArgs({ message: this.message, amend: this.amend, staged: this.staged.length > 0 });
    if (c.error) { this.note = c.error; cx.notify(); return; }
    this.act(cx, this.amend ? "Amend" : "Commit", [["git", c.args]], () => { this.message = ""; this.editor.set_value(""); this.amend = false; this.kb(); });
  }

  toggleAmend(cx) {
    this.amend = !this.amend;
    if (this.amend && !this.message.trim() && this.last) {
      cx.spawn(async (cx) => {
        const r = await this.git(["log", "-1", "--format=%B"]);
        if (r.code === 0 && this.amend && !this.message.trim()) { this.message = r.stdout.trim(); this.editor.set_value(this.message); }
        cx.notify();
      });
    }
    cx.notify();
  }

  uncommit(cx) {
    if (!this.last) return;
    const subject = this.last.subject;
    this.act(cx, "Uncommit", [["git", G.uncommitArgs(this.last.parents.length > 0)]],
      () => { if (!this.message.trim()) { this.message = subject; this.editor.set_value(subject); } });
  }

  openBranches(cx) {
    if (this.branches) { this.branches = null; cx.notify(); return; }
    cx.spawn(async (cx) => {
      const r = await this.git(G.BRANCHES);
      this.branches = r.code === 0 ? r.stdout.split("\n").filter(Boolean) : [];
      cx.notify();
    });
  }

  switchTo(name, cx) { this.branches = null; this.act(cx, "Switch branch", [["git", G.switchArgs(name)]]); }

  // Each tab keeps its picked file; History keeps its commit.
  setTab(tab, cx) {
    if (this.tab === tab) return;
    if (this.editing && this.box.value().trim()) this.saveEdit(null);
    this.tabSel[this.tab] = this.sel;
    this.history.drawn = false; // its list is laid out afresh when History shows again
    this.tab = tab; this.sel = this.tabSel[tab] ?? null; this.diff = null; this.editing = null; this.menu = null;
    if (tab === "changes" || this.commit) this.keepSelection();
    this.refresh(cx); cx.notify();
  }

  // Shows commit `c` right of the graph; the graph stays as it is. Read once, then
  // from memory, so walking the graph is quick. `scroll` brings its row into view,
  // `then(cx)` runs once it's shown.
  openCommit(c, cx, { scroll, then } = {}) {
    if (c.uncommitted) return this.setTab("changes", cx);
    this.cursor = c.hash; this.menu = null;
    if (scroll) this.scrollGraph = c.hash;
    const known = this.commits.get(c.hash);
    if (known) { this.showCommit(known); this.loadShown(cx, then); return cx.notify(); }
    cx.spawn(async (cx) => {
      try {
        const [info, names, nums] = await Promise.all([this.git(G.commitInfoArgs(c.hash)), this.git(G.commitFilesArgs(c.hash)), this.git(G.commitNumstatArgs(c.hash))]);
        if (info.code !== 0) throw new Error(G.gitError(info));
        const [hash, short, subject, author, time, body] = info.stdout.replace(/\n$/, "").split("\x1f");
        const stats = nums.code === 0 ? G.parseNumstat(nums.stdout) : {};
        const files = (names.code === 0 ? G.parseNameStatus(names.stdout) : []).map((f) => ({ ...f, area: "commit", ...(stats[f.path] ?? {}) }));
        const add = files.reduce((n, f) => n + (f.add ?? 0), 0), del = files.reduce((n, f) => n + (f.del ?? 0), 0);
        const commit = { hash, short, subject, author, when: G.ago(Number(time)), body: (body ?? "").trim(), files, add, del };
        remember(this.commits, c.hash, commit);
        if (this.cursor !== c.hash) return; // the graph moved on while this was read
        this.showCommit(commit);
        this.loadShown(cx, then);
      } catch (e) { this.note = String(e?.message ?? e); }
      cx.notify();
    });
  }

  // The same file stays picked from commit to commit while it's there, to follow it through the history.
  showCommit(commit) {
    if (this.editing && this.box.value().trim()) this.saveEdit(null);
    const path = this.sel?.path;
    this.commit = commit; this.sel = null; this.diff = null; this.editing = null;
    if (this.tab === "history") this.select(commit.files.find((f) => f.path === path) ?? commit.files[0] ?? null);
    else this.tabSel.history = null;
  }

  loadShown(cx, then) {
    cx.spawn(async (cx) => { try { await this.loadDiff(); } catch (e) { this.error = String(e?.message ?? e); } then?.(cx); cx.notify(); });
  }

  // Up and down on the graph: the row moves at once, its commit opens when the key rests.
  moveCommit(step, cx) {
    const list = this.history.commits.filter((c) => !c.uncommitted);
    if (!list.length) return;
    const i = list.findIndex((c) => c.hash === this.cursor);
    const next = list[i < 0 ? 0 : Math.max(0, Math.min(list.length - 1, i + step))];
    this.cursor = next.hash; this.menu = null;
    this.scrollGraph = next.hash;
    cx.notify();
    if (this.commits.has(next.hash)) return this.openCommit(next, cx);
    cx.timer.after(120, (cx) => { if (this.cursor === next.hash && this.commit?.hash !== next.hash) this.openCommit(next, cx); });
  }

  // The hash for a message: the short one (what people quote), the full one, or with the subject.
  copyHash(c, what, cx) {
    if (!c) return;
    this.menu = null;
    const text = what === "full" ? c.hash : what === "subject" ? `${c.short} "${c.subject}"` : c.short;
    this.copyText(text, cx, (ok, cx) => {
      if (ok) {
        this.copiedHash = c.hash;
        const seq = ++this.copiedSeq;
        cx.timer.after(1500, (cx) => { if (this.copiedSeq === seq) { this.copiedHash = null; cx.notify(); } });
        notify({ title: `Copied ${what === "full" ? "full hash" : c.short}`, body: text.length > 60 ? text.slice(0, 60) + "…" : text, level: "success", timeout: 1800 });
        cx.notify();
      } else { this.note = "Couldn't write the clipboard: click the window and copy again"; cx.notify(); }
    });
    cx.notify();
  }

  commentCommit(c, cx) {
    this.menu = null;
    if (this.tab !== "history") this.setTab("history", cx);
    const go = () => this.edit(this.target("commit"), null, cx);
    if (this.commit?.hash === c.hash) return go();
    this.openCommit(c, cx, { scroll: true, then: (cx) => this.edit(this.target("commit"), null, cx) });
  }

  // --- comments ---------------------------------------------------------------

  repoKey() { return `${this.on ?? ""}:${this.root}`; }
  comments() { return (shared(COMMENTS) ?? {})[this.repoKey()] ?? []; }
  saveComments(list) { setShared(COMMENTS, { ...(shared(COMMENTS) ?? {}), [this.repoKey()]: plain(list) }); }
  scope() { const c = this.cur(); return c ? { commit: { hash: c.hash, short: c.short, subject: c.subject } } : {}; }
  inScope(c) { return R.inScope(c, this.cur()?.hash); }
  hunkComments(sig) { return this.comments().filter((c) => c.kind === "hunk" && c.sig === sig && c.path === this.sel?.path && this.inScope(c)); }
  fileComments() { return this.comments().filter((c) => c.kind === "file" && c.path === this.sel?.path && this.inScope(c)); }
  commitComments() { const cur = this.cur(); return cur ? this.comments().filter((c) => c.kind === "commit" && c.commit?.hash === cur.hash) : []; }

  // What a new comment hangs on: a hunk of the shown file, the file, or the open commit.
  target(kind, index) {
    if (kind === "commit") return this.cur() ? { kind, ...this.scope() } : null;
    if (!this.sel) return null;
    if (kind === "file") return { kind, path: this.sel.path, ...this.scope() };
    const h = this.diff?.parsed.hunks[index];
    if (!h) return null;
    return { kind, path: this.sel.path, sig: this.diff.sigs[index], ...G.hunkLines(h), ...this.scope() };
  }

  edit(target, existing, cx) {
    if (!target && !existing) return;
    if (this.editing && this.box.value().trim()) this.saveEdit(null);
    this.editing = existing ? { id: existing.id, target: existing } : { id: null, target };
    this.box.set_value(existing?.text ?? "");
    this.showComments = false;
    cx?.notify();
    // The box is drawn on the next frame; give it the keyboard once it's there.
    cx?.timer.after(30, () => { try { this.box.focus(); } catch {} });
  }

  saveEdit(cx) {
    const e = this.editing;
    if (!e) return;
    const text = this.box.value(), list = this.comments().filter((c) => c.id !== e.id);
    if (text.trim()) {
      const old = this.comments().find((c) => c.id === e.id);
      list.push({ ...(old ?? e.target), id: e.id ?? R.newId(), text, at: Date.now() });
    }
    this.saveComments(list);
    this.editing = null; this.box.set_value(""); this.kb();
    cx?.notify();
  }

  cancelEdit(cx) {
    // Esc keeps what was typed: a thought half written is worth more than a clean cancel.
    if (this.box.value().trim()) return this.saveEdit(cx);
    this.editing = null; this.kb(); cx.notify();
  }

  removeComment(id, cx) { this.saveComments(this.comments().filter((c) => c.id !== id)); if (this.editing?.id === id) this.editing = null; cx.notify(); }

  // To this computer's clipboard (never the repository's machine). Wayland lets only the
  // focused window write it, so on Linux wl-copy writes it too, focus or not; the
  // comments are cleared only once one of the two is known to have worked.
  copyComments(cx) {
    if (this.editing && this.box.value().trim()) this.saveEdit(null);
    const list = this.comments();
    const text = R.formatReview({ root: this.root, machine: this.on }, list);
    if (!text) { this.note = "No comments to copy"; cx.notify(); return; }
    const key = this.repoKey();
    this.copyText(text, cx, (ok, cx) => {
      if (!ok) { this.note = "Couldn't write the clipboard: click the window and copy again"; cx.notify(); return; }
      setShared(COPIED, { ...(shared(COPIED) ?? {}), [key]: plain(list) });
      const sent = new Set(list.map((c) => c.id));
      setShared(COMMENTS, { ...(shared(COMMENTS) ?? {}), [key]: ((shared(COMMENTS) ?? {})[key] ?? []).filter((c) => !sent.has(c.id)) });
      this.note = null;
      notify({ title: `Copied ${list.length} comment${list.length === 1 ? "" : "s"}`, body: "Paste them to the agent", level: "success", timeout: 2500 });
      cx.notify();
    });
  }

  // `text` to this computer's clipboard, then `done(ok, cx)`.
  copyText(text, cx, done) {
    cx.write_to_clipboard(text);
    cx.spawn(async (cx) => {
      let ok = win().active;
      if (win().platform === "linux") {
        const r = await exec("sh", ["-c", 'command -v wl-copy >/dev/null 2>&1 || exit 127; printf "%s" "$1" | wl-copy', "sh", text]).catch(() => ({ code: 1 }));
        ok = ok || r.code === 0;
      }
      done(ok, cx);
    });
  }

  restoreComments(cx) {
    const copied = (shared(COPIED) ?? {})[this.repoKey()];
    if (!copied?.length) return;
    const ids = new Set(this.comments().map((c) => c.id));
    this.saveComments([...this.comments(), ...copied.filter((c) => !ids.has(c.id))]);
    const rest = { ...(shared(COPIED) ?? {}) }; delete rest[this.repoKey()];
    setShared(COPIED, rest);
    cx.notify();
  }

  // Jump to where a comment hangs, from the list of all of them.
  goTo(c, cx) {
    this.showComments = false;
    if (c.commit) {
      this.setTab("history", cx);
      this.openCommit(this.history.find(c.commit.hash) ?? { hash: c.commit.hash }, cx, { scroll: true, then: (cx) => this.goToHunk(c, cx) });
      return;
    }
    this.setTab("changes", cx);
    const file = this.files().find((f) => f.path === c.path && f.area === "changes") ?? this.files().find((f) => f.path === c.path);
    if (file) {
      this.select(file);
      this.loadShown(cx, (cx) => this.goToHunk(c, cx));
    }
    cx.notify();
  }

  // From a commit's comment: its file, then its hunk.
  goToHunk(c, cx) {
    if (!c.path) return;
    if (this.sel?.path !== c.path) {
      const file = this.files().find((f) => f.path === c.path);
      if (!file) return;
      this.select(file);
      return this.loadShown(cx, (cx) => this.goToHunk(c, cx));
    }
    const i = this.diff?.sigs.indexOf(c.sig) ?? -1;
    if (i >= 0) { this.hunk = i; this.scrollHunk = i; }
  }

  closeSelf() { if (props()?.overlay) closeOverlay(props().overlay); }

  // --- keyboard ---------------------------------------------------------------

  // The keyboard back on the window (out of a text box), so single keys work. Event handlers and tasks only.
  kb() { try { this.handle.focus(); } catch {} }

  moveFile(step, cx) {
    const files = this.files(), i = files.findIndex((f) => f.area === this.sel?.area && f.path === this.sel?.path);
    const next = files[Math.max(0, Math.min(files.length - 1, i + step))];
    if (next) this.pick(next, cx);
  }

  // n/p: the next hunk, on into the next file at the end of this one.
  moveHunk(step, cx) {
    const count = this.diff?.parsed.hunks.length ?? 0, next = this.hunk + step;
    if (next >= 0 && next < count) { this.hunk = next; this.scrollHunk = next; cx.notify(); return; }
    const files = this.files(), i = files.findIndex((f) => f.area === this.sel?.area && f.path === this.sel?.path);
    const file = files[i + step];
    if (!file) return;
    this.select(file);
    cx.spawn(async (cx) => {
      try { await this.loadDiff(); } catch (e) { this.error = String(e?.message ?? e); }
      if (step < 0 && this.diff) { this.hunk = Math.max(0, this.diff.parsed.hunks.length - 1); this.scrollHunk = this.hunk; }
      cx.notify();
    });
  }

  onKey(e, cx) {
    const k = e.key, m = e.modifiers ?? {}, plainKey = !m.control && !m.alt && !m.platform;
    if (k === "escape") {
      cx.stop_propagation();
      if (this.editing) return this.cancelEdit(cx);
      if (this.menu) { this.menu = null; return cx.notify(); }
      if (this.branches) { this.branches = null; return cx.notify(); }
      if (this.typing) { this.kb(); return cx.notify(); }
      if (this.showComments) { this.showComments = false; return cx.notify(); }
      return this.closeSelf();
    }
    if (k === "enter" && (m.control || m.platform)) {
      cx.stop_propagation();
      if (this.typing === "comment") return this.saveEdit(cx);
      if (this.tab === "changes") return this.doCommit(cx);
      return;
    }
    if (this.typing || !plainKey) return;
    const name = (m.shift ? SHIFT_KEYS : KEYS)[k];
    if (name) { cx.stop_propagation(); this.command(name, cx); }
  }

  // Every key's action by name, also reachable as "git-review.<name>" (keys.json, herdr-app do).
  command(name, cx) {
    const run = {
      prev: () => (this.tab === "history" ? this.moveCommit(-1, cx) : this.moveFile(-1, cx)),
      next: () => (this.tab === "history" ? this.moveCommit(1, cx) : this.moveFile(1, cx)),
      "prev-file": () => this.moveFile(-1, cx), "next-file": () => this.moveFile(1, cx),
      "prev-commit": () => this.moveCommit(-1, cx), "next-commit": () => this.moveCommit(1, cx),
      "open-commit": () => { if (this.tab === "history" && this.cursor && this.commit?.hash !== this.cursor) this.openCommit(this.history.find(this.cursor) ?? { hash: this.cursor }, cx); },
      "copy-hash": () => this.copyHash(this.cur() ?? (this.tab === "changes" ? this.last : null), "short", cx),
      "toggle-view": () => this.toggleView(),
      "next-hunk": () => this.moveHunk(1, cx), "prev-hunk": () => this.moveHunk(-1, cx),
      "toggle-hunk": () => this.toggleHunk(cx),
      "toggle-file": () => this.fileAct(this.sel?.area === "staged" ? "unstage" : "stage", this.sel, cx),
      "revert-hunk": () => this.hunkAct("revert", this.hunk, cx),
      "comment-hunk": () => this.edit(this.target("hunk", this.hunk), null, cx),
      "comment-file": () => this.edit(this.target("file"), null, cx),
      "comment-commit": () => this.edit(this.target("commit"), null, cx),
      copy: () => this.copyComments(cx), restore: () => this.restoreComments(cx),
      "show-comments": () => { this.showComments = !this.showComments; cx.notify(); },
      "switch-tab": () => this.setTab(this.tab === "changes" ? "history" : "changes", cx),
      commit: () => this.doCommit(cx),
    }[name];
    run?.();
  }

  // --- drawing: pieces ---------------------------------------------------------

  button(id, name, tip, onClick, t, { label, danger, accent, size = 22 } = {}) {
    return h_flex().id(id).h(size).min_w(size).px(label ? 7 : 0).gap(5).flex_none().items_center().justify_center().rounded(5).cursor_pointer()
      .text_color(accent ? t.accent : t.muted).tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(danger ? t.ansi1 : t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(icon(name)).size(13).flex_none())
      .when(Boolean(label), (e) => e.child(div().text_size(12).child(label)));
  }

  primary(id, label, tip, onClick, t, disabled) {
    return h_flex().id(id).h(26).px(12).flex_none().items_center().justify_center().rounded(6).tooltip(tip)
      .bg(disabled ? t.raised : t.solid).text_color(disabled ? t.dim : t.solid_foreground).text_size(12.5).font_semibold()
      .when(!disabled, (e) => e.cursor_pointer().hover((s) => s.opacity(0.9)))
      .on_click((_e, cx) => { if (!disabled) onClick(cx); })
      .child(label);
  }

  statusColor(s, t) { return s === "A" || s === "U" ? t.ansi2 : s === "D" ? t.ansi1 : s === "!" ? t.ansi3 : t.ansi4; }

  fileRow(f, t, i) {
    const picked = this.sel && this.sel.area === f.area && this.sel.path === f.path;
    const notes = this.comments().filter((c) => c.path === f.path && c.kind !== "commit" && R.inScope(c, f.area === "commit" ? this.commit?.hash : null)).length;
    const buttons = f.area === "changes"
      ? [!f.untracked && this.button(`rv-${i}`, "undo", "Revert the file's changes", (cx) => this.fileAct("revert", f, cx), t, { danger: true }),
        this.button(`st-${i}`, "plus", f.conflict ? "Mark resolved" : "Stage the file (S)", (cx) => this.fileAct("stage", f, cx), t)]
      : f.area === "staged" ? [this.button(`us-${i}`, "minus", "Unstage the file (S)", (cx) => this.fileAct("unstage", f, cx), t)] : [];
    return h_flex().id(`f-${f.area}-${i}`).h(24).flex_none().pl(10).pr(4).gap(6).items_center().rounded(5).cursor_pointer()
      .on_hover((on, cx) => { const id = `${f.area}:${f.path}`; if (on) this.hover = id; else if (this.hover === id) this.hover = null; cx.notify(); })
      .when(picked, (e) => e.bg(t.selected)).hover((s) => s.bg(picked ? t.selected : t.hover))
      .on_click((_e, cx) => this.pick(f, cx))
      .child(div().w(12).flex_none().text_size(11).font_semibold().text_color(this.statusColor(f.status, t)).child(f.status))
      .child(div().flex_none().max_w(220).truncate().text_color(f.status === "D" ? t.muted : t.foreground).child(base(f.path)))
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(dir(f.path)))
      .when(notes > 0, (e) => e.child(h_flex().gap(2).items_center().text_size(10.5).text_color(t.accent).child(svg(icon("comment")).size(10)).child(String(notes))))
      .when(Boolean(f.add || f.del), (e) => e.child(h_flex().gap(4).text_size(10.5).flex_none()
        .when(f.add > 0, (x) => x.child(div().text_color(t.ansi2).child(`+${f.add}`)))
        .when(f.del > 0, (x) => x.child(div().text_color(t.ansi1).child(`−${f.del}`)))))
      .when(picked || this.hover === `${f.area}:${f.path}`, (e) => e.child(h_flex().flex_none().gap(1).children(buttons.filter(Boolean))));
  }

  // A group of files. With a tone it's a card of its own (Staged green, Changes yellow),
  // so the two never read as one list; the diff's label on the right uses the same tone.
  section(title, list, t, tools, tone) {
    const head = h_flex().h(28).flex_none().pl(tone ? 0 : 8).pr(4).gap(6).items_center()
      .when(Boolean(tone), (e) => e.child(div().w(3).h(14).ml(5).flex_none().rounded(2).bg(tone)))
      .child(div().flex_1().text_size(11).font_semibold().text_color(tone ?? t.muted).child(`${title.toUpperCase()}  ${list.length}`))
      .children(tools);
    const box = v_flex().flex_none().child(head).children(list.map((f, i) => this.fileRow(f, t, i)));
    return tone ? box.p(3).rounded(8).border_1().border_color(tone + "4d").bg(tone + "0f") : box;
  }
  tone(area, t) { return area === "staged" ? t.ansi2 : area === "changes" ? t.ansi3 : null; }

  // A comment. With an id it's clickable (edit) and has a delete button; in the
  // diff's list (id null) the list's own click does both, by where it lands.
  commentCard(c, t, id) {
    const card = h_flex().w_full().gap(8).px(10).py(6).items_start().rounded(6).bg(t.raised).border_l(2).border_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover))
      .child(svg(icon("comment")).size(12).mt(2).flex_none().text_color(t.accent))
      .child(div().flex_1().min_w(0).whitespace_normal().font_family(this.uiFont()).text_size(12.5).text_color(t.foreground).child(c.text));
    if (!id) return card.child(h_flex().size(18).flex_none().items_center().justify_center().rounded(4).text_color(t.muted).tooltip("Delete the comment")
      .hover((s) => s.bg(t.hover).text_color(t.ansi1)).child(svg(icon("x")).size(12)));
    return card.id(id).on_click((_e, cx) => this.edit(null, c, cx))
      .child(this.button(`${id}-x`, "x", "Delete the comment", (cx) => this.removeComment(c.id, cx), t, { danger: true, size: 18 }));
  }
  uiFont() { return settings().ui_font_family ?? settings().ui_font ?? "Geist"; }

  editorCard(t, title) {
    return v_flex().w_full().gap(6).p(8).rounded(6).bg(t.raised).border_1().border_color(t.accent)
      .child(div().text_size(11).text_color(t.muted).child(title))
      .child(Textarea.new(this.box).w_full().h(64).text_size(12.5))
      .child(h_flex().gap(6).justify_end()
        .child(this.button("ed-cancel", "x", "Close (Esc keeps the text)", (cx) => { this.box.set_value(""); this.cancelEdit(cx); }, t, { label: "Cancel" }))
        .child(this.primary("ed-save", "Save", "Ctrl+Enter", (cx) => this.saveEdit(cx), t, false)));
  }

  editingHere(kind, sig) {
    const e = this.editing?.target;
    if (!e || e.kind !== kind) return false;
    if (kind === "commit") return Boolean(this.cur()) && e.commit?.hash === this.cur().hash;
    if (e.path !== this.sel?.path || !R.inScope(e, this.cur()?.hash)) return false;
    return kind === "file" || e.sig === sig;
  }

  // --- drawing: columns ---------------------------------------------------------

  // Changes | History, in the window's header.
  tabs(t) {
    const tab = (id, label) => div().id(`tab-${id}`).px(10).h(24).flex().items_center().rounded(5).cursor_pointer().text_size(12.5)
      .text_color(this.tab === id ? t.foreground : t.muted).when(this.tab === id, (e) => e.bg(t.raised).font_semibold())
      .hover((s) => s.text_color(t.foreground))
      .tooltip("Tab switches")
      .on_click((_e, cx) => { this.setTab(id, cx); this.kb(); })
      .child(label);
    const count = this.staged.length + this.changes.length;
    return h_flex().flex_none().p(2).gap(2).rounded(7).border_1().border_color(t.border)
      .child(tab("changes", count ? `Changes ${count}` : "Changes")).child(tab("history", "History"));
  }

  changesPane(t) {
    const nothingStaged = this.staged.length === 0 && !this.amend;
    const commitBox = v_flex().flex_none().gap(6).p(8).border_b(1).border_color(t.border)
      .child(div().w_full().rounded(6).border_1().border_color(this.typing === "message" ? t.accent : t.border).bg(t.input ?? t.surface).px(6).py(4)
          .child(Textarea.new(this.editor).w_full().text_size(12.5)))
      .child(h_flex().gap(6).items_center()
        .child(h_flex().id("amend").gap(5).items_center().cursor_pointer().text_size(12).text_color(this.amend ? t.foreground : t.muted)
              .on_click((_e, cx) => this.toggleAmend(cx))
          .child(div().size(13).rounded(3).border_1().border_color(this.amend ? t.accent : t.input ?? t.border).when(this.amend, (e) => e.bg(t.accent))
            .flex().items_center().justify_center().child(this.amend ? svg(icon("check")).size(10).text_color(t.accent_foreground) : ""))
          .child("Amend"))
        .child(div().flex_1())
        .child(this.primary("commit", this.amend ? "Amend" : "Commit", nothingStaged ? "Stage something first" : "Ctrl+Enter", (cx) => this.doCommit(cx), t, nothingStaged || !this.message.trim() && !this.amend)));
    const list = v_flex().id("files").flex_1().min_h(0).overflow_y_scrollbar().px(6).py(6).gap(10)
      .when(this.staged.length > 0, (e) => e.child(this.section("Staged", this.staged, t,
        [this.button("unstage-all", "minus", "Unstage all", (cx) => this.allAct("unstage", cx), t)], t.ansi2)))
      .child(this.section("Changes", this.changes, t,
        [this.button("stage-all", "plus", "Stage all", (cx) => this.allAct("stage", cx), t)], t.ansi3))
      .when(!this.staged.length && !this.changes.length && !this.loading, (e) => e.child(div().p(12).text_color(t.dim).child("Nothing to commit")));
    const last = this.last && h_flex().h(30).flex_none().px(10).gap(6).items_center().border_t(1).border_color(t.border).text_size(11.5)
      .child(svg(icon("commit")).size(12).flex_none().text_color(t.dim))
      .child(div().flex_none().font_family(mono()).text_color(t.dim).child(this.last.short))
      .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(this.last.subject))
      .child(this.button("uncommit", "undo", "Uncommit: undo the last commit, keep its changes staged", (cx) => this.uncommit(cx), t, { label: "Uncommit" }));
    return v_flex().flex_1().min_h(0).child(commitBox).child(list).when(Boolean(last), (e) => e.child(last));
  }

  // History's first column: the graph. It stays put whatever is picked.
  graphPane(t) {
    const seg = (id, label, on) => div().id(`h-${id}`).px(8).h(22).flex().items_center().rounded(5).cursor_pointer().text_size(11.5)
      .text_color(on ? t.foreground : t.muted).when(on, (e) => e.bg(t.raised))
      .on_click((_e, cx) => { this.history.setAll(id === "all"); this.refresh(cx); cx.notify(); })
      .child(label);
    const commented = (hash) => this.comments().filter((c) => c.commit?.hash === hash).length;
    // A scroll asked before the list was ever laid out would be lost or worse; it waits for that.
    if (this.scrollGraph && this.history.drawn && this.history.index.has(this.scrollGraph)) {
      this.historyScroll.scroll_to_item(this.history.index.get(this.scrollGraph), "center");
      this.scrollGraph = null;
    }
    return v_flex().size_full().min_h(0).bg(t.surface)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.graphW) > 1) { this.graphW = size.width; cx.notify(); } })
      .child(h_flex().h(32).flex_none().px(8).gap(4).items_center().border_b(1).border_color(t.border)
        .child(seg("all", "All branches", this.history.all)).child(seg("current", "Current", !this.history.all))
        .child(div().flex_1())
        .child(div().text_size(11).text_color(t.dim).child(`${this.history.commits.length}${this.history.hasMore ? "+" : ""}`)))
      .child(this.history.view(t, { selected: this.cursor, copied: this.copiedHash, panelWidth: this.graphW, loading: this.loading, scroll: this.historyScroll, commented,
        onPick: (c, cx) => { this.kb(); this.openCommit(c, cx); },
        onCopy: (c, cx) => { this.kb(); this.copyHash(c, "short", cx); },
        onMenu: (c) => { this.menuFor = c; },
        onMore: (cx) => { this.history.more(); this.refresh(cx); } }));
  }

  // The hash, the way it's quoted to a person or an agent: click copies it.
  hashChip(c, t) {
    const copied = this.copiedHash === c.hash;
    return h_flex().id("hash").flex_none().h(22).px(6).gap(5).items_center().rounded(5).border_1()
      .border_color(copied ? t.ansi2 : t.border).when(copied, (e) => e.bg(t.ansi2 + "1c")).cursor_pointer()
      .tooltip("Copy the hash (Y). Right-click a commit in the graph for the full hash")
      .hover((s) => s.bg(t.hover).border_color(copied ? t.ansi2 : t.accent))
      .on_click((_e, cx) => { cx.stop_propagation(); this.copyHash(c, "short", cx); })
      .child(div().font_family(mono()).text_size(12).text_color(copied ? t.ansi2 : t.accent).child(c.short))
      .child(svg(icon(copied ? "check" : "copy")).size(12).flex_none().text_color(copied ? t.ansi2 : t.muted));
  }

  // History's second column: the picked commit and its files.
  commitPane(t) {
    const c = this.commit;
    const pane = v_flex().size_full().min_h(0).bg(t.surface);
    if (!c) return pane.child(div().p(12).text_color(t.dim).child(this.cursor ? "Reading the commit…" : "Pick a commit"));
    const notes = this.commitComments();
    return pane
      .child(v_flex().flex_none().gap(6).p(10).border_b(1).border_color(t.border)
        .child(div().whitespace_normal().font_semibold().text_size(13).child(c.subject))
        .child(h_flex().gap(6).items_center()
          .child(this.hashChip(c, t))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(`${c.author} · ${c.when}`))
          .child(this.button("c-commit", "comment", "Comment on the whole commit", (cx) => this.edit(this.target("commit"), null, cx), t)))
        .when(Boolean(c.body), (e) => e.child(div().id("body").max_h(96).overflow_y_scrollbar().whitespace_normal().text_size(12).text_color(t.muted).child(c.body)))
        .children(notes.map((n, i) => this.commentCard(n, t, `cc-${i}`)))
        .when(this.editingHere("commit"), (e) => e.child(this.editorCard(t, "Comment on the whole commit"))))
      .child(h_flex().h(28).flex_none().px(10).gap(6).items_center().text_size(11)
        .child(div().flex_1().font_semibold().text_color(t.muted).child(`FILES  ${c.files.length}`))
        .when(c.add > 0, (e) => e.child(div().text_color(t.ansi2).child(`+${c.add}`)))
        .when(c.del > 0, (e) => e.child(div().text_color(t.ansi1).child(`−${c.del}`))))
      .child(v_flex().id("commit-files").flex_1().min_h(0).overflow_y_scrollbar().px(4).pb(6)
        .children(c.files.map((f, i) => this.fileRow(f, t, i)))
        .when(!c.files.length, (e) => e.child(div().p(8).text_color(t.dim).child("No file changes (an empty or merge commit)"))));
  }

  // Right-click on a graph row.
  commitMenu(t) {
    const m = this.menu, c = m.commit, w = 250;
    const item = (id, label, hint, run) => h_flex().id(`m-${id}`).h(26).px(8).gap(8).items_center().rounded(5).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); run(cx); })
      .child(div().flex_1().min_w(0).truncate().child(label))
      .child(div().flex_none().font_family(mono()).text_size(11).text_color(t.dim).child(hint));
    const W = this.size?.width ?? 1200, H = this.size?.height ?? 800;
    return v_flex().id("commit-menu").absolute().left(Math.max(4, Math.min(m.x, W - w - 8))).top(Math.max(4, Math.min(m.y, H - 130)))
      .w(w).p(4).rounded(8).bg(t.popover ?? t.surface).border_1().border_color(t.border).shadow_lg().text_size(12.5)
      .on_mouse_down_out((_e, cx) => { this.menu = null; cx.notify(); })
      .child(item("short", "Copy hash", c.short, (cx) => this.copyHash(c, "short", cx)))
      .child(item("full", "Copy full hash", "", (cx) => this.copyHash(c, "full", cx)))
      .child(item("subject", "Copy hash and subject", "", (cx) => this.copyHash(c, "subject", cx)))
      .child(item("comment", "Comment on the commit", "", (cx) => this.commentCommit(c, cx)));
  }

  // --- drawing: right -------------------------------------------------------------

  // The rows of the list: the diff's own, with each hunk's comments after it.
  items() {
    const out = [], rows = this.wrapped(), endOf = new Map();
    rows.forEach((r, i) => endOf.set(r.hunk, i));
    rows.forEach((r, i) => {
      out.push({ ...r, key: r.kind === "@" ? `@${r.hunk}` : `${r.kind === "line" ? "u" : "p"}:${r.hunk}:${i}` });
      if (endOf.get(r.hunk) !== i) return;
      for (const c of this.hunkComments(this.diff.sigs[r.hunk])) out.push({ kind: "comment", hunk: r.hunk, comment: c, key: `c:${c.id}` });
    });
    return out;
  }

  // How many cells of text a side holds (the whole width in one column).
  textCols() {
    const room = this.unified() ? this.bodyW - 2 * NUM - MARK - BAR : (this.bodyW - GUTTER) / 2 - NUM - BAR / 2;
    return Math.max(8, Math.floor(room / (this.charW ?? 7.2)));
  }

  // The diff's rows with each line soft-wrapped to its column (wrap.js) and
  // the row as tall as its longer side. Kept until the width or the view changes.
  wrapped() {
    const one = this.unified(), cols = this.textCols(), sig = `${one}:${cols}`;
    if (this.diff.wrap?.sig === sig) return this.diff.wrap.rows;
    const rows = (one ? this.diff.unified : this.diff.rows).map((r) => {
      if (r.kind === "@") return r;
      if (r.kind === "line") { const w = wrapLine(r.text, cols); return { ...r, w, lines: w.rows.length }; }
      const lw = r.left && wrapLine(r.left.text, cols), rw = r.right && wrapLine(r.right.text, cols);
      return { ...r, lw, rw, lines: Math.max(lw?.rows.length ?? 1, rw?.rows.length ?? 1) };
    });
    this.diff.wrap = { sig, rows };
    return rows;
  }

  // Rows of a virtual list can't hold handlers: the list reports which row was
  // clicked, the press before it says where, and that picks the button.
  hunkButtons(i) {
    const sel = this.sel, out = [];
    if (!this.cur() && sel.area === "changes") {
      out.push({ id: "stage", icon: "plus", tip: sel.untracked ? "Stage the file (s)" : "Stage this hunk (s)" });
      if (!sel.untracked) out.push({ id: "revert", icon: "undo", tip: "Revert this hunk (r)", danger: true });
    }
    if (!this.cur() && sel.area === "staged") out.push({ id: "unstage", icon: "minus", tip: "Unstage this hunk (s)" });
    out.push({ id: "comment", icon: "comment", tip: "Comment on this hunk (c)" });
    return out;
  }
  // Between the two columns, or at the right end of a one-column diff.
  clusterLeft(count) { return this.unified() ? this.bodyW - count * 24 - 14 : (this.bodyW - count * 24) / 2; }

  // One column when picked, or by default when the diff is too narrow for two.
  unified() { return this.look?.view ? this.look.view === "unified" : this.bodyW < SPLIT_MIN; }
  // Switching back to what the width would pick goes back to picking by width.
  toggleView() {
    const view = this.unified() ? "split" : "unified", auto = this.bodyW < SPLIT_MIN ? "unified" : "split";
    this.look = { ...this.look, view: view === auto ? null : view };
    setShared(LOOK, plain(this.look));
  }

  onRowClick(key, cx) {
    const x = this.pressX ?? -1;
    if (key.startsWith("@")) {
      const i = Number(key.slice(1)), buttons = this.hunkButtons(i), k = Math.floor((x - this.clusterLeft(buttons.length)) / 24);
      this.hunk = i;
      const b = x >= this.clusterLeft(buttons.length) ? buttons[k] : null;
      if (b?.id === "comment") return this.edit(this.target("hunk", i), null, cx);
      if (b) return this.hunkAct(b.id, i, cx);
      this.kb(); return cx.notify();
    }
    if (key.startsWith("c:")) {
      const c = this.comments().find((c) => c.id === key.slice(2));
      if (!c) return;
      if (x > this.bodyW - 48) return this.removeComment(c.id, cx);
      return this.edit(null, c, cx);
    }
    if (key.startsWith("p:") || key.startsWith("u:")) { this.hunk = Number(key.split(":")[1]); this.kb(); cx.notify(); }
  }

  hunkRow(index) { return Math.max(0, (this.lastItems ?? []).findIndex((r) => r.kind === "@" && r.hunk === index)); }

  commentHeight(c) {
    const perLine = Math.max(20, Math.floor((this.bodyW - 120) / 7.2));
    const lines = c.text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0);
    return 16 + 18 * lines + 6;
  }

  hunkHeader(r, t) {
    const i = r.hunk, h = this.diff.parsed.hunks[i], current = i === this.hunk;
    const buttons = this.hunkButtons(i), left = this.clusterLeft(buttons.length);
    const lines = G.hunkLines(h);
    return div().relative().w_full().h(HUNK).flex_none().bg(current ? t.selected : t.raised).border_t(1).border_color(t.border).cursor_pointer()
      .child(h_flex().absolute().left(0).top(0).h_full().w(Math.max(40, left - 8)).px(10).items_center().gap(8).overflow_hidden()
        .when(current, (e) => e.border_l(2).border_color(t.accent))
        .child(div().flex_none().text_size(11.5).text_color(t.dim).child(`${lines.removed ? "removed" : "lines"} ${lines.lines || "–"}`))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.muted).child(h.context)))
      .child(h_flex().absolute().top(3).left(left).gap(2).children(buttons.map((b) =>
        h_flex().size(22).items_center().justify_center().rounded(5).tooltip(b.tip)
          .text_color(current && b.id !== "comment" && !b.danger ? t.accent : t.muted)
          .hover((s) => s.bg(t.hover).text_color(b.danger ? t.ansi1 : t.foreground))
          .child(svg(icon(b.icon)).size(13)))));
  }

  // A wrapped line's rows: the first at the left edge, the rest at the line's indent.
  textRows(w, color) {
    const indent = w.indent * (this.charW ?? 7.2);
    return v_flex().flex_1().min_w(0).overflow_hidden().text_color(color)
      .children(w.rows.map((text, i) => div().h(PAIR).flex_none().flex().items_center().whitespace_nowrap().overflow_hidden()
        .when(i > 0 && indent > 0, (e) => e.pl(indent)).child(text)));
  }

  // A line number, on the first row of its line only.
  num(n, t, pr = 8) { return h_flex().w(NUM).h(PAIR).flex_none().pr(pr).items_center().justify_end().text_color(t.dim).child(n === null || n === undefined ? "" : String(n)); }

  side(entry, w, t) {
    const kind = entry?.kind, color = kind === "+" ? t.ansi2 : kind === "-" ? t.ansi1 : t.foreground;
    return h_flex().flex_1().min_w(0).h_full().items_start().overflow_hidden()
      .when(kind === "+" || kind === "-", (e) => e.bg(color + "1c")).when(!entry, (e) => e.bg(t.raised + "66"))
      .child(this.num(entry?.number, t))
      .when(Boolean(entry), (e) => e.child(this.textRows(w, kind === " " ? t.foreground : color)));
  }

  // A line of the one-column diff: old number, new number, then the text.
  line(r, t) {
    const color = r.type === "+" ? t.ansi2 : r.type === "-" ? t.ansi1 : t.foreground, changed = r.type !== " ";
    return h_flex().w_full().h(PAIR * r.lines).flex_none().items_start().overflow_hidden()
      .when(changed, (e) => e.bg(color + "1c"))
      .when(r.hunk === this.hunk, (e) => e.border_l(2).border_color(t.accent + "88"))
      .child(this.num(r.old, t, 6)).child(this.num(r.new, t, 6))
      .child(h_flex().w(MARK).h(PAIR).flex_none().items_center().text_color(color).child(changed ? r.type : ""))
      .child(this.textRows(r.w, changed ? color : t.foreground));
  }

  item(r, t) {
    if (r.kind === "@") return this.hunkHeader(r, t);
    if (r.kind === "line") return this.line(r, t);
    if (r.kind === "comment") return div().w_full().h(this.commentHeight(r.comment)).flex_none().px(16).py(3)
      .child(this.commentCard(r.comment, t, null));
    const current = r.hunk === this.hunk;
    return h_flex().w_full().h(PAIR * r.lines).flex_none()
      .child(this.side(r.left, r.lw, t))
      .child(div().w(GUTTER).flex_none().h_full().border_l(1).border_r(1).border_color(t.border).when(current, (e) => e.bg(t.accent + "22")))
      .child(this.side(r.right, r.rw, t));
  }

  diffPane(t) {
    const sel = this.sel;
    if (!sel) return div().size_full().p(20).text_color(t.dim).child(this.tab === "history" ? (this.commit ? "" : "Pick a commit to see its files") : this.loading ? "" : "No changes");
    const commit = this.cur(), area = sel.area === "staged" ? "Staged" : sel.untracked ? "Untracked" : "Changes";
    const parsed = this.diff?.parsed, notes = this.fileComments();
    const file = this.files().find((f) => f.area === sel.area && f.path === sel.path);
    const tools = [];
    if (!commit && sel.area === "changes") {
      if (!sel.untracked) tools.push(this.button("f-revert", "undo", "Revert the whole file", (cx) => this.fileAct("revert", file, cx), t, { danger: true, label: "Revert file" }));
      tools.push(this.button("f-stage", "plus", sel.conflict ? "Mark resolved" : "Stage the whole file (S)", (cx) => this.fileAct("stage", file, cx), t, { label: "Stage file" }));
    }
    if (!commit && sel.area === "staged") tools.push(this.button("f-unstage", "minus", "Unstage the whole file (S)", (cx) => this.fileAct("unstage", file, cx), t, { label: "Unstage file" }));
    tools.push(this.button("f-comment", "comment", "Comment on the whole file (C)", (cx) => this.edit(this.target("file"), null, cx), t));
    const one = this.unified();
    tools.push(this.button("f-view", one ? "columns" : "rows", one ? "Two columns (u)" : "One column (u)", () => this.toggleView(), t));
    const header = v_flex().flex_none().gap(6).px(12).py(8).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .when(!commit, (e) => e.child(((tone) => div().flex_none().px(6).h(18).flex().items_center().rounded(4).text_size(11).font_semibold()
          .bg(tone + "26").text_color(tone).child(area))(this.tone(sel.area, t))))
        .child(h_flex().flex_1().min_w(0).gap(6).items_baseline().overflow_hidden()
          .child(div().flex_none().max_w(320).truncate().font_semibold().child(base(sel.path)))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(dir(sel.path))))
        .when(Boolean(file?.add), (e) => e.child(div().text_size(11.5).text_color(t.ansi2).child(`+${file.add}`)))
        .when(Boolean(file?.del), (e) => e.child(div().text_size(11.5).text_color(t.ansi1).child(`−${file.del}`)))
        .children(tools))
      .children(notes.map((n, i) => this.commentCard(n, t, `fc-${i}`)))
      .when(this.editingHere("file"), (e) => e.child(this.editorCard(t, `Comment on the whole file ${sel.path}`)));
    const pane = v_flex().size_full().min_w(0).min_h(0).child(header);
    if (!this.diff) return pane.child(div().p(16).text_color(t.dim).child(this.loading ? "Loading…" : ""));
    if (parsed.note && !parsed.hunks.length) return pane.child(div().p(16).text_color(t.muted).child(parsed.note));
    const items = this.items();
    this.lastItems = items;
    if (this.scrollHunk !== undefined && this.scrollHunk !== null) { this.scrollTo = this.hunkRow(this.scrollHunk); this.scrollHunk = null; }
    if (this.scrollTo !== undefined && this.scrollTo !== null) { this.diffScroll.scroll_to_item(this.scrollTo, "top"); this.scrollTo = null; }
    const heights = items.map((r) => r.kind === "@" ? HUNK : r.kind === "comment" ? this.commentHeight(r.comment) : PAIR * r.lines);
    const list = v_virtual_list(this.listId, items.length, heights, (i) => items[i].key,
      (range) => items.slice(range.start, range.end).map((r) => this.item(r, t)))
      .track_scroll(this.diffScroll).on_item_click((key, cx) => this.onRowClick(key, cx)).size_full();
    const hunkEdit = this.editing?.target.kind === "hunk" && this.editingHere("hunk", this.editing.target.sig) ? this.editing.target : null;
    const before = commit ? "Before" : sel.area === "staged" ? "HEAD" : "Index", after = commit ? "After" : sel.area === "staged" ? "Staged" : "Working tree";
    return pane
      .child(h_flex().h(22).flex_none().border_b(1).border_color(t.border).text_size(11).text_color(t.muted)
        .when(!one, (e) => e.child(div().flex_1().px(12).child(before)).child(div().w(GUTTER).flex_none()).child(div().flex_1().px(12).child(after)))
        .when(one, (e) => e.child(div().px(12).child(`${before} → ${after}`))))
      .child(div().id("diff-body").flex_1().min_h(0).relative().font_family(mono()).text_size(12)
        .on_size_change((size, cx) => { if (size.width !== this.bodyW) { this.bodyW = size.width; cx.notify(); } })
        .on_mouse_down("left", (e) => { this.pressX = e.local_position?.x ?? -1; })
        // The font's cell, measured on twenty of them: wrapping counts in cells.
        .child(div().absolute().top(0).left(0).opacity(0).flex_none().whitespace_nowrap()
          .on_size_change((size, cx) => { const w = size.width / 20; if (w > 0 && Math.abs(w - (this.charW ?? 0)) > 0.01) { this.charW = w; cx.notify(); } })
          .child("0".repeat(20)))
        .child(list)
        .child(Scrollbar.vertical(this.listId).viewport_from_layout().absolute().inset_0()))
      .when(Boolean(hunkEdit), (e) => e.child(div().flex_none().p(8).border_t(1).border_color(t.border)
        .child(this.editorCard(t, `Comment on ${hunkEdit.path}:${hunkEdit.lines}${hunkEdit.removed ? " (removed lines)" : ""}`))));
  }

  commentsPane(t) {
    const list = this.comments(), copied = (shared(COPIED) ?? {})[this.repoKey()] ?? [];
    const where = (c) => c.kind === "commit" ? `Commit ${c.commit.short}` : `${c.commit ? `${c.commit.short} · ` : ""}${c.path}${c.kind === "hunk" ? `:${c.lines}` : ""}`;
    return v_flex().size_full().min_w(0).min_h(0)
      .child(h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border)
        .child(div().flex_1().font_semibold().child(`Comments ${list.length}`))
        .when(copied.length > 0, (e) => e.child(this.button("restore", "undo", "Bring back the comments copied last", (cx) => this.restoreComments(cx), t, { label: `Restore ${copied.length}` })))
        .when(list.length > 0, (e) => e.child(this.button("clear", "x", "Delete every comment", (cx) => { this.saveComments([]); cx.notify(); }, t, { label: "Clear", danger: true })))
        .child(this.button("close-comments", "x", "Back to the diff (Esc)", (cx) => { this.showComments = false; cx.notify(); }, t)))
      .child(v_flex().id("all-comments").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(10)
        .when(!list.length, (e) => e.child(div().text_color(t.dim).child("No comments yet. c comments the hunk, C the file; a commit has a Comment button.")))
        .children(list.map((c, i) => v_flex().gap(4)
          .child(div().id(`go-${i}`).text_size(11.5).text_color(t.accent).cursor_pointer().hover((s) => s.underline())
            .on_click((_e, cx) => this.goTo(c, cx)).child(where(c)))
          .child(this.commentCard(c, t, `ac-${i}`)))));
  }

  header(t) {
    const count = this.comments().length, copied = ((shared(COPIED) ?? {})[this.repoKey()] ?? []).length;
    const b = this.branch;
    const status = this.busy ? `${this.busy}…` : this.note ?? this.error ?? "";
    return h_flex().h(40).flex_none().px(12).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome ?? t.surface)
      .child(svg(icon("branch")).size(14).flex_none().text_color(t.muted))
      .child(div().flex_none().font_semibold().child(this.root ? base(this.root) : "git review"))
      .when(Boolean(b), (e) => e.child(h_flex().id("branch").gap(4).px(6).h(24).items_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.openBranches(cx))
        .child(div().text_color(t.muted).child(b.head ?? `detached ${b.oid?.slice(0, 7) ?? ""}`))
        .when(b.ahead > 0 || b.behind > 0, (e) => e.child(div().text_size(11).text_color(t.dim).child(`${b.ahead ? `↑${b.ahead}` : ""}${b.behind ? ` ↓${b.behind}` : ""}`)))
        .child(svg(icon("chevron-down")).size(12).text_color(t.dim))))
      .when(Boolean(this.on), (e) => e.child(div().px(6).h(18).flex().items_center().rounded(4).bg(t.raised).text_size(11).text_color(t.muted).child(this.on)))
      .when(Boolean(this.root), (e) => e.child(div().w(4)).child(this.tabs(t)))
      .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(this.note || this.error ? t.ansi1 : t.dim).child(status))
      .when(copied > 0 && count === 0, (e) => e.child(this.button("restore-top", "undo", "Bring back the comments copied last", (cx) => this.restoreComments(cx), t, { label: "Restore" })))
      .child(this.button("comments", "comment", "All comments", (cx) => { this.showComments = !this.showComments; cx.notify(); }, t, { label: String(count), accent: count > 0 }))
      .child(this.primary("copy", "Copy for agent", "y: copy every comment to the clipboard, then clear them", (cx) => this.copyComments(cx), t, count === 0))
      .child(this.button("refresh", "refresh", "Refresh", (cx) => this.refresh(cx), t))
      .child(this.button("close", "x", "Close (Esc)", () => this.closeSelf(), t));
  }

  branchMenu(t) {
    return v_flex().id("branches").absolute().top(36).left(40).w(280).max_h(360).overflow_y_scrollbar().p(4).rounded(8)
      .bg(t.popover ?? t.surface).border_1().border_color(t.border).shadow_lg()
      .children((this.branches ?? []).map((name, i) => h_flex().id(`br-${i}`).h(26).px(8).gap(6).items_center().rounded(5).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.switchTo(name, cx))
        .child(svg(icon(name === this.branch?.head ? "check" : "branch")).size(12).text_color(name === this.branch?.head ? t.accent : t.dim))
        .child(div().truncate().child(name))))
      .when(!(this.branches ?? []).length, (e) => e.child(div().p(8).text_color(t.dim).child("No local branches")));
  }

  // A column the person can drag wider or narrower; its width is kept for next time.
  panel(id, i, width, min, child) {
    const saved = this.look?.widths?.[id]?.[i];
    return resizable_panel().size(saved ?? width).size_range(min).child(child);
  }

  saveWidths(id, sizes) {
    this.look = { ...this.look, widths: { ...this.look?.widths, [id]: sizes.slice(0, -1).map(Math.round) } };
    setShared(LOOK, plain(this.look));
  }

  render(cx) {
    const t = theme();
    const root = v_flex().id("git-review").track_focus(this.handle).size_full().relative().bg(t.background).text_color(t.foreground).text_size(13)
      .on_size_change((size, cx) => { if (size.width !== this.size?.width || size.height !== this.size?.height) { this.size = size; cx.notify(); } })
      .on_key_down((e, cx) => this.onKey(e, cx))
      // Presses on the window are the mod's: it isn't dragged around by them.
      .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); if (!this.typing) this.handle.focus(); })
      // After a graph row's own right press: the menu opens where the pointer is.
      .on_mouse_down("right", (e, cx) => {
        cx.stop_propagation();
        const c = this.menuFor; this.menuFor = null;
        if (c && e.local_position) { this.menu = { commit: c, x: e.local_position.x, y: e.local_position.y }; cx.notify(); }
      });
    const right = div().size_full().min_w(0).child(this.showComments ? this.commentsPane(t) : this.diffPane(t));
    const column = (child) => v_flex().size_full().min_h(0).border_r(1).border_color(t.border).child(child);
    const W = this.size?.width ?? 0, share = (f, min, max) => Math.round(Math.max(min, Math.min(max, W * f)));
    let body;
    if (!this.size) body = div();
    else if (!this.root) body = div().p(12).text_color(t.dim).child(this.error ? "" : "Reading the repository…");
    else if (this.tab === "changes") body = h_resizable("gr-changes").size_full()
      .on_resize((sizes) => this.saveWidths("changes", sizes))
      .child(this.panel("changes", 0, share(0.3, 280, 460), 240, column(v_flex().size_full().min_h(0).bg(t.surface).child(this.changesPane(t)))))
      .child(resizable_panel().child(right));
    else body = h_resizable("gr-history").size_full()
      .on_resize((sizes) => this.saveWidths("history", sizes))
      .child(this.panel("history", 0, share(0.32, 260, 480), 200, column(this.graphPane(t))))
      .child(this.panel("history", 1, share(0.2, 200, 320), 180, column(this.commitPane(t))))
      .child(resizable_panel().child(right));
    return root.child(this.header(t)).child(div().flex_1().min_h(0).child(body))
      .when(Boolean(this.branches), (e) => e.child(this.branchMenu(t)))
      .when(Boolean(this.menu), (e) => e.child(this.commitMenu(t)));
  }
}

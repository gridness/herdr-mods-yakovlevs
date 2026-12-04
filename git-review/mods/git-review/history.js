// The History tab: the commit graph, newest first, with branch and tag labels
// and the uncommitted changes as a dashed top row. Only the rows on screen are
// drawn; scrolling to the end reads the next page.
//
// Adapted from herdr-git-changes by aBER (MIT, LICENSES/MIT-herdr-git-changes.txt),
// whose graph follows herdr-git-graph by Rabeeh T A (MIT, LICENSES/MIT-herdr-git-graph.txt):
// graphCell() (one stroked path per color, the curve between lanes, the HEAD
// ring), the lane squeezing, the label look and the paging. lanes.js is theirs, unchanged.
import { div, svg, PathBuilder } from "gpui-kit";
import { h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { settings } from "herdr";
import { layoutLanes } from "./lanes.js";
import * as G from "./git.js";

export const icon = (name) => `mods/git-review/icons/${name}.svg`;
export const PAGE = 300;
const ROW = 24, LANE = 12, MIN_LANE = 6, PAD = 5, ROW_GAP = 4, DATE = 40, DATE_MIN_W = 260;
const GRAPH_SHARE = 0.24, GRAPH_MAX = 100, GRAPH_MIN = 28;
const laneColors = (t) => [t.ansi4, t.ansi2, t.ansi5, t.ansi3, t.ansi6, t.ansi1, t.ansi12, t.ansi10, t.ansi13, t.ansi11, t.ansi14, t.ansi9];

export class History {
  constructor() {
    this.listId = `gr-history-${Math.random().toString(36).slice(2)}`;
    this.all = true; this.limit = PAGE; this.pressX = -1; this.clear();
  }

  clear() { this.commits = []; this.rows = []; this.lanes = 1; this.hashChars = 7; this.index = new Map(); this.labels = new Map(); this.hasMore = false; this.signature = null; }

  // One read of the log; `changes` adds the uncommitted row. Returns false when nothing moved.
  async read(git, { changes, head }) {
    const r = await git(G.historyArgs({ all: this.all, limit: this.limit + 1 }));
    if (r.code !== 0) { if (head) throw new Error(G.gitError(r)); this.clear(); return true; }
    const signature = `${this.all}\0${this.limit}\0${changes}\0${r.stdout}`;
    if (signature === this.signature) return false;
    const base = G.parseLog(r.stdout);
    this.hasMore = base.length > this.limit;
    this.commits = G.withUncommitted(base.slice(0, this.limit), changes, head);
    const { rows, width } = layoutLanes(this.commits);
    this.rows = rows; this.lanes = width; this.signature = signature;
    this.hashChars = this.commits.reduce((n, c) => (c.uncommitted || !c.short ? n : Math.max(n, c.short.length)), 7);
    this.index = new Map(this.commits.map((c, i) => [c.hash, i]));
    this.labels = new Map(this.commits.map((c) => [c.hash, G.labelsOf(c)]));
    return true;
  }

  setAll(all) { this.all = all; this.limit = PAGE; this.signature = null; }
  more() { this.limit += PAGE; this.signature = null; }
  find(hash) { return this.commits[this.index.get(hash)]; }

  // Whole screen pixels per row, so zoom leaves no hairlines between rows.
  zoom() { return settings().zoom ?? 1; }
  rowPx() { return Math.max(1, Math.round(ROW * this.zoom())); }
  rowH() { return this.rowPx() / this.zoom(); }
  geometry(panelWidth) {
    const max = Math.max(GRAPH_MIN, Math.min(GRAPH_MAX, Math.round(panelWidth * GRAPH_SHARE)));
    const lane = Math.max(MIN_LANE, Math.min(LANE, (max - PAD * 2) / Math.max(1, this.lanes)));
    const width = Math.min(Math.ceil(PAD * 2 + this.lanes * lane), max);
    const hashWidth = Math.ceil(Math.min(12, Math.max(7, this.hashChars ?? 7)) * 7.4) + 24;
    const hashLeft = width + ROW_GAP;
    return { lane, width, hashLeft, hashWidth, hashRight: hashLeft + hashWidth, showDate: panelWidth >= DATE_MIN_W };
  }

  graphCell(row, commit, colors, t, { width, lane: step }) {
    const x = (lane) => PAD + lane * step + step / 2, h = this.rowH(), stroke = step < 9 ? 1.25 : 1.5, d = step < 9 ? 6 : 8;
    const z = this.zoom(), px = (lane) => x(lane) * z, py = (v) => v * h * z, paths = new Map();
    for (const [a, ya, b, yb, c, dashed] of row.segments) {
      const color = dashed ? t.dim : colors[c % colors.length], key = `${color}${dashed ? "-" : ""}`;
      let p = paths.get(key)?.p ?? (dashed ? PathBuilder.stroke(stroke * z).dash_array([3 * z, 3 * z]) : PathBuilder.stroke(stroke * z));
      p = p.move_to(px(a), py(ya));
      if (a === b) p = p.line_to(px(b), py(yb));
      else { const mid = (py(ya) + py(yb)) / 2; p = p.cubic_bezier_to(px(b), py(yb), px(a), mid, px(b), mid); }
      paths.set(key, { p, color });
    }
    const color = commit.uncommitted ? t.dim : colors[row.lane % colors.length];
    const dot = div().absolute().left(x(row.lane) - d / 2).top(h / 2 - d / 2).size(d).rounded(d / 2);
    return div().relative().flex_none().w(width).h(h).overflow_hidden()
      .children([...paths.values()].map(({ p, color }) => window.paint_path(p.build(), color).absolute().top(0).left(0).size_full()))
      .child(commit.head || commit.uncommitted ? dot.bg(t.background).border(d > 6 ? 2 : 1.5).border_color(color) : dot.bg(color));
  }

  label(l, color, t, mono, maxW) {
    const current = l.kind === "branch" && l.head;
    const edge = l.kind === "tag" ? t.ansi3 : l.kind === "head" ? t.accent : color;
    const fg = current || l.kind === "head" ? t.background : l.kind === "tag" ? t.ansi3 : t.foreground;
    const glyph = l.kind === "branch" ? (l.head ? "check" : "branch") : l.kind === "tag" ? "tag" : null;
    return h_flex().flex_none().max_w(maxW).h(18).px(4).gap(3).items_center().rounded(5).border_1().border_color(edge).overflow_hidden()
      .when(current, (e) => e.bg(color)).when(l.kind === "head", (e) => e.bg(t.accent))
      .when(Boolean(glyph), (e) => e.child(svg(icon(glyph)).size(10).flex_none().text_color(fg)))
      .child(div().min_w(0).truncate().font_family(mono).text_size(11).when(current, (e) => e.font_semibold()).text_color(fg).child(l.text));
  }

  labelChips(commit, color, t, mono, textWidth) {
    const all = this.labels.get(commit.hash) ?? [], maxW = Math.max(56, Math.min(150, Math.round(textWidth * 0.36)));
    if (!all.length) return [];
    const out = [this.label(all[0], color, t, mono, maxW)];
    if (all.length > 1) out.push(div().flex_none().px(4).h(18).flex().items_center().rounded(5).bg(t.raised).text_size(10.5).text_color(t.muted)
      .tooltip(all.slice(1).map((l) => l.text).join(", ")).child(`+${all.length - 1}`));
    return out;
  }

  hashChip(commit, t, mono, width, selected, copied) {
    return h_flex().flex_none().w(width).h(18).px(4).gap(3).items_center().justify_between().rounded(5)
      .border_1().border_color(copied ? t.ansi2 + "99" : selected ? t.accent + "66" : t.border + "55")
      .bg(copied ? t.ansi2 + "1c" : t.raised + "55")
      .text_color(copied ? t.ansi2 : selected ? t.accent : t.muted)
      .tooltip(copied ? `Copied ${commit.short}` : `Copy ${commit.short} (right-click row for full hash)`)
      .hover((s) => s.bg(copied ? t.ansi2 + "26" : t.accent + "22").border_color(copied ? t.ansi2 : t.accent).text_color(copied ? t.ansi2 : t.accent))
      .child(div().min_w(0).truncate().font_family(mono).text_size(11).child(commit.short))
      .child(svg(icon(copied ? "check" : "copy")).size(10).flex_none());
  }

  row(i, t, colors, mono, geo, textWidth, selected, copied, commented) {
    const commit = this.commits[i], row = this.rows[i], color = colors[row.lane % colors.length];
    const fg = commit.uncommitted ? t.muted : commit.parents.length > 1 ? t.dim : t.foreground;
    return h_flex().id(`h-${commit.hash}`).w_full().h(this.rowH()).flex_none().pr(8).gap(ROW_GAP).items_center().overflow_hidden().cursor_pointer()
      .when(selected === commit.hash, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
      .child(this.graphCell(row, commit, colors, t, geo))
      .when(!commit.uncommitted, (e) => e.child(this.hashChip(commit, t, mono, geo.hashWidth, selected === commit.hash, copied === commit.hash)))
      .child(h_flex().flex_1().min_w(0).h_full().gap(4).items_center().overflow_hidden()
        .children(this.labelChips(commit, color, t, mono, textWidth))
        .child(div().flex_1().min_w(0).truncate().text_color(fg).when(commit.head, (e) => e.font_semibold()).child(commit.subject)))
      .when(commented(commit.hash) > 0, (e) => e.child(svg(icon("comment")).size(11).flex_none().text_color(t.accent)))
      .when(geo.showDate, (e) => e.child(div().w(DATE).flex_none().text_right().truncate().text_size(11).text_color(t.dim).child(commit.uncommitted ? "" : commit.when)));
  }

  // The list. `onPick(commit, cx)`, `onCopy(commit, cx)`, `onMenu(commit, event, cx)` (right button) and `onMore(cx)` are the window's.
  view(t, { selected, copied, panelWidth, loading, scroll, commented, onPick, onCopy, onMenu, onMore }) {
    const colors = laneColors(t), mono = settings().font_family ?? "monospace", geo = this.geometry(panelWidth);
    const textWidth = Math.max(80, panelWidth - geo.width - geo.hashWidth - (geo.showDate ? DATE : 0) - 24);
    const count = this.commits.length + (this.hasMore ? 1 : 0);
    return div().id(`${this.listId}-body`).flex_1().min_h(0).relative().text_size(12.5)
      .on_mouse_down("left", (e) => { this.pressX = e.local_position?.x ?? -1; })
      .child(v_virtual_list(this.listId, count, this.rowPx(), (i) => this.commits[i]?.hash ?? "more",
        (range, cx) => {
          if (range.end > range.start) this.drawn = true; // laid out once: scroll_to_item is safe from now on
          if (range.end > this.commits.length && this.hasMore && !loading && this.asked !== this.limit) {
            this.asked = this.limit;
            cx.spawn(async (cx) => onMore(cx));
          }
          return Array.from({ length: range.end - range.start }, (_x, k) => range.start + k).map((i) => i < this.commits.length
            ? this.row(i, t, colors, mono, geo, textWidth, selected, copied, commented)
            : div().id("history-more").h(this.rowH()).flex_none().px(12).flex().items_center().text_color(t.accent).hover((s) => s.bg(t.hover))
              .child(loading ? "Loading more commits…" : `Load ${PAGE} more commits`));
        })
        .track_scroll(scroll)
        .on_item_click((key, cx) => {
          const x = this.pressX;
          this.pressX = -1;
          if (key === "more") return onMore(cx);
          const c = this.find(key);
          if (!c) return;
          if (!c.uncommitted && onCopy && x >= geo.hashLeft && x <= geo.hashRight) return onCopy(c, cx);
          onPick(c, cx);
        })
        .on_item_secondary_click((key, event, cx) => {
          const c = this.find(key);
          if (c && !c.uncommitted) onMenu?.(c, event, cx);
        })
        .size_full())
      .child(Scrollbar.vertical(this.listId).viewport_from_layout().absolute().inset_0());
  }
}

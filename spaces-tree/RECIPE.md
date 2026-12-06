# Spaces tree

Draws the Spaces part of Herdr's sidebar as a tree: one rounded card per machine, space rows hanging off vertical guide lines dropped from each machine's icon, and linked git worktrees nested one level deeper under their main checkout. Ships as `sheet-side-tree`, a clone of Herdr 0.1.20's `sheet-side` sidebar mod, so it fits the new Herdr layout (0.1.19+) and keeps its rail, colors and space menu.

![Spaces tree sidebar showing rounded machine cards, guide lines, active space highlight, branch/ahead-behind metadata, and nested worktree rows](preview.png)

## What you see

- **Header:** the stock `Spaces` heading with its `+` button (from `sheet-side`).
- **Machine cards (`surface` background, `10px` radius, `1px` `border`, `8px` gap between cards):** every machine gets one, including `This Mac` (on macOS) / `This computer` (elsewhere).
  - Machine header (`30px`): `13px` OS icon (macOS, Linux, Windows, or BSD, monochrome theme-tinted; or the stock monitor/server icon when `os_icons` is off or OS is unknown), machine name, connection state, **Connect** repair button if a remote core was rebuilt, login hint (`hc machine login …` with Copy) when a machine needs one, `+` to create a space there, `6px` status dot (`ansi2` when connected, `dim` otherwise), and collapse chevron.
  - Tree lines (`1px`, `dim` at 60% alpha): drop from `x = 14px` under the machine icon, with `9px` stubs (`├` / rounded `└`) to space pills at `x = 26px` (`30px` rows).
  - Worktrees: a second line at `x = 38px`, pills at `x = 50px` (`28px` rows); the machine's line continues past them while more spaces follow.
- **Space pills (`7px` radius):** optional mark, name (`foreground` medium when active on `selected`, `muted` with `hover` otherwise), then git metadata only when unusual: repo name if it differs from the space's, non-`main`/`master` branch, `↑N` ahead, `↓N` behind.
- **Machine icons:** follows the layout option `os_icons` (switch, defaults to on when undeclared) and a right-click menu on any machine header/icon. Right-clicking lets you pick `Auto`, override a single machine to `macOS`, `Linux`, `Windows`, `BSD`, `Monitor`, or `Server`, or toggle **Use OS icons** globally without editing layout JSON (stored in `shared("sheet-side-tree.icons")`).
- **Space marks:** follows the layout option `space_marks`: `color` (dot), `letter` (colored square with the first letter or emoji), or `none` (no mark; added by this mod, the companion layout's default).
- **Rail (`sidebar` narrower than `160px`):** the stock `sheet-side` rail, with each space's number instead of a mark when `space_marks` is `none`.

## How it behaves

- Click a machine header to fold or unfold its card (`localStorage` `machines.folded`); right-click a machine header or icon to change its icon or toggle **Use OS icons**.
- Click a space to select it, right-click for the stock `sheet-side` space menu (rename, color, close), drag within the same machine to reorder (`space.move`, `accent` drop line).
- Speaks the `tab-drag` Drag Protocol (`shared("tab-drag.active")` / `shared("tab-drag.target")`), so dragging live tabs from `gridness/herdr-mods`'s `tab-drag` tab bar highlights valid same-machine space drop targets, auto-unfolds matching folded machines after `400 ms`, and supports `+ New space` drops.
- When OS icons are on, local OS comes from `window().platform` synchronously; connected remote machines are probed once per session via `uname -s` (with a `cmd /c ver` fallback for Windows), cached in `localStorage` (`machines.os`), and re-probed if a remote core is rebuilt. Turning OS icons off skips remote OS probes.
- Git, ordering, drag, colors, reconnect and active-space scrolling are `sheet-side`'s code unchanged; the wide tree drawing (`cards`, `branches`, `leaf`, `treeRow` in `spaces.js`), OS icon detection and picker (`os.js`, `icons/`, `menus.js`), and `tab-drag` support (`drag.js`) are new.

## Built from

- Copy `mods/sheet-side-tree/` to `~/.config/herdr-app/mods/`.
- In your own copy of the `main` layout (`herdr-app do layout.clone --name main --as my-layout`), change the `spaces` block's `content` to `{"mod": "sheet-side-tree", "props": {"part": "spaces"}}`. The other sidebar blocks stay on the shipped `sheet-side`. To get the `none` mark, add `{"value": "none", "label": "None"}` to the layout's `options.space_marks.choices`. To toggle OS icons from Settings > Look, add this switch to the layout's root `options`:

```json
"os_icons": {
  "kind": "switch",
  "label": "Machine OS icons",
  "description": "Show each machine's operating system icon instead of monitor/server.",
  "default": true
}
```

  Or install the companion [herdr-tree layout](https://github.com/yakovlevs01/herdr-layouts/tree/main/herdr-tree).
- Cloned from Herdr `0.1.20`'s `sheet-side` (`mod.json` keeps `cloned_from`); bundles monochrome OS SVGs under `mods/sheet-side-tree/icons/` (`NOTICE` lists attributions) and reuses the remaining icons from the shipped `mods/workspace-chrome/`.

## Watch out

- Herdr updates its shipped `sheet-side`, not this clone. After a Herdr update, compare the clone with the new `sheet-side` and carry the changes over.
- Built-in layouts are overwritten on startup: reference `sheet-side-tree` only from your own layout file.
- Worktree nesting needs the main checkout's space on the same machine.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/sheet-side-tree` passes.
- `node --test spaces-tree/tests/` passes.
- A layout whose `spaces` block uses `sheet-side-tree` shows a card per machine with OS icons (toggleable back to monitor/server via `options.os_icons` in Settings > Look), tree lines, folds on header click, reorders on drag, and nests linked worktrees under their checkout.

# Spaces tree

Draws the Spaces part of Herdr's sidebar as a tree: one rounded card per machine, space rows hanging off vertical guide lines dropped from each machine's icon, and linked git worktrees nested one level deeper under their main checkout. Ships as `sheet-side-tree`, a clone of Herdr 0.1.20's `sheet-side` sidebar mod, so it fits the new Herdr layout (0.1.19+) and keeps its rail, colors and space menu.

![Spaces tree sidebar showing rounded machine cards, guide lines, active space highlight, branch/ahead-behind metadata, and nested worktree rows](preview.png)

## What you see

- **Header:** the stock `Spaces` heading with its `+` button (from `sheet-side`).
- **Machine cards (`surface` background, `10px` radius, `1px` `border`, `8px` gap between cards):** every machine gets one, `This computer` included.
  - Machine header (`30px`): `13px` monitor or server icon, machine name, connection state, **Connect** repair button if a remote core was rebuilt, login hint (`hc machine login …` with Copy) when a machine needs one, `+` to create a space there, `6px` status dot (`ansi2` when connected, `dim` otherwise), and collapse chevron.
  - Tree lines (`1px`, `dim` at 60% alpha): drop from `x = 14px` under the machine icon, with `9px` stubs (`├` / rounded `└`) to space pills at `x = 26px` (`30px` rows).
  - Worktrees: a second line at `x = 38px`, pills at `x = 50px` (`28px` rows); the machine's line continues past them while more spaces follow.
- **Space pills (`7px` radius):** optional mark, name (`foreground` medium when active on `selected`, `muted` with `hover` otherwise), then git metadata only when unusual: repo name if it differs from the space's, non-`main`/`master` branch, `↑N` ahead, `↓N` behind.
- **Space marks:** follows the layout option `space_marks`: `color` (dot), `letter` (colored square with the first letter or emoji), or `none` (no mark; added by this mod, the companion layout's default).
- **Rail (`sidebar` narrower than `160px`):** the stock `sheet-side` rail, with each space's number instead of a mark when `space_marks` is `none`.

## How it behaves

- Click a machine header to fold or unfold its card (`localStorage` `machines.folded`).
- Click a space to select it, right-click for the stock `sheet-side` space menu (rename, color, close), drag within the same machine to reorder (`space.move`, `accent` drop line).
- Git, ordering, drag, colors, reconnect and active-space scrolling are `sheet-side`'s code unchanged; only the wide drawing (`cards`, `branches`, `leaf`, `treeRow` in `spaces.js`) is new.

## Built from

- Copy `mods/sheet-side-tree/` to `~/.config/herdr-app/mods/`.
- In your own copy of the `main` layout (`herdr-app do layout.clone --name main --as my-layout`), change the `spaces` block's `content` to `{"mod": "sheet-side-tree", "props": {"part": "spaces"}}`. The other sidebar blocks stay on the shipped `sheet-side`. To get the `none` mark, add `{"value": "none", "label": "None"}` to the layout's `options.space_marks.choices`. Or install the companion [herdr-tree layout](https://github.com/yakovlevs01/herdr-layouts/tree/main/herdr-tree), which does both.
- Cloned from Herdr `0.1.20`'s `sheet-side` (`mod.json` keeps `cloned_from`); reuses icons from the shipped `mods/workspace-chrome/`.

## Watch out

- Herdr updates its shipped `sheet-side`, not this clone. After a Herdr update, compare the clone with the new `sheet-side` and carry the changes over.
- Built-in layouts are overwritten on startup: reference `sheet-side-tree` only from your own layout file.
- Worktree nesting needs the main checkout's space on the same machine.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/sheet-side-tree` passes.
- A layout whose `spaces` block uses `sheet-side-tree` shows a card per machine with tree lines, folds on header click, reorders on drag, and nests linked worktrees under their checkout.

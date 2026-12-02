# Spaces tree

Replaces Herdr's stock Spaces sidebar block with a clean tree view: one rounded card per machine, avatar-free space rows hanging off vertical guide lines dropped from each machine's icon, and linked git worktrees automatically nested one level deeper under their main checkout.

![Spaces tree sidebar showing rounded machine cards, guide lines, active space highlight, branch/ahead-behind metadata, and nested worktree rows](preview.png)

## What you see

- **Header (`31px`, `chrome` background):** dimmed `Spaces` label (`11.5px`) on the left and a `26px × 26px` `+` button on the right to create a new space.
- **Machine cards (`surface` background, `10px` radius, `1px` `border`, `8px` gap between cards):**
  - Machine header (`30px`): `13px` monitor (`This computer`) or server icon (remote machine), machine name, connection state or **Connect** repair button if a remote core was rebuilt, `+` button to create a space on that machine, `6px` status dot (`ansi2` green when connected, `dim` otherwise), and collapse chevron.
  - Tree lines (`1px`, `dim` at 60% alpha): drop from `x = 14px` directly under the machine icon with `9px` horizontal stubs (`├` / rounded `6px` elbow `└`) to space pills starting at `x = 26px` (`30px` row height).
  - Nested git worktrees: indented under a second guide line at `x = 38px`, pills starting at `x = 50px` (`28px` row height), while the machine's outer line continues past them if more top-level spaces follow.
- **Space pills (`7px` radius):** space name on the left (`foreground` medium when active with `selected` fill; `muted` with `hover` fill otherwise) and compact right-aligned git metadata only when unusual (repo name if different from space name, non-`main`/`master` branch, green `↑N` ahead and red `↓N` behind).
- **Collapsed rail mode (`sidebar` width `< 160px`):** switches automatically to `32px` compact numbered cells (`26px` tall) with machine icons, green/dim connection badges, and status dots (`●` for `blocked` or `done`, `·` otherwise).

## How it behaves

- Click a machine header to fold or unfold its card (persisted in `localStorage` under `machines.folded`).
- Click a space pill to select it (`space.select`), right-click to open the stock `menu` popup for that space, or drag-and-drop a space within the same machine to reorder (`space.move`, with an `accent` `2px` drop indicator).
- Git status (`git status --porcelain=v2 --branch`, `rev-parse --show-toplevel`, `--git-common-dir`) runs lazily when spaces appear, move directories, finish a command/agent turn, reconnect, or change via `watchFolder` (plus a 60 s fallback while the window is active).
- Linked worktrees sharing a repository's `--git-common-dir` are grouped directly below their main checkout space.
- If a remote machine reports a rebuilt core (`a different core answers there`), the card header offers an inline **Connect** button that removes and re-adds the machine via `hc`.

## Built from

- Copy `mods/spaces-tree/` to `~/.config/herdr-app/mods/`.
- In a custom layout (duplicate a built-in layout first, or install the companion [herdr-tree layout](https://github.com/yakovlevs01/herdr-layouts/tree/main/herdr-tree)), change the `spaces` block's `content.mod` from `"spaces"` to `"spaces-tree"`.
- Cloned and adapted from Herdr `0.1.14`'s shipped `spaces` mod (`mod.json` has `"place": "none"`, `"title": "Spaces"`).
- Uses `herdr` APIs: `spaces`, `machines`, `panes`, `run`, `openOverlay`, `exec`, `hc`, `theme`, `watchFolder`, `window`, and `layout`.
- Reuses SVG icons from Herdr's shipped `mods/workspace-chrome/` (`monitor.svg`, `server.svg`, `plus.svg`, `chevron-right.svg`, `chevron-down.svg`).
- Runs `git` (`--no-optional-locks -c core.fsmonitor=false`) on local and remote machines and `hc machine ls/rm/add --json`.

## Watch out

- Built-in layouts (`main`, `terminals`, `win98`) are overwritten by Herdr on startup; always reference `spaces-tree` from your own custom layout file.
- Relies on SVG icons shipped in `mods/workspace-chrome/` and the shipped `menu` overlay mod for right-click menus.
- Worktree nesting requires the main checkout's space to be present on the same machine so its `--git-common-dir` matches the worktree's.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/spaces-tree` passes.
- Switching to a layout that sets the `spaces` block to `"spaces-tree"` renders rounded machine cards with tree guide lines, folds machines on header click, reorders spaces on drag, and nests linked worktrees under their main checkout.

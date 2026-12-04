# Git review

A full-screen review overlay (`94% × 90%`) over your Herdr terminals for inspecting what an agent changed in the focused terminal's repository—whether local or on a remote `herdr-core` machine. Stage or revert individual hunks, inspect commit history on a fixed lane graph, attach comments to hunks, files, or commits, and copy all comments into one prompt for your agent.

![Git review overlay showing Staged and Changes cards alongside a wrapped side-by-side diff with hunk actions](preview.png)

## What you see

- **Top bar (`40px`, `chrome` background):** repository name, clickable branch selector with ahead/behind counts (`↑`/`↓`), remote machine badge when reviewing a remote repo, **Changes / History** tab switcher, status line, comment counter button, primary **Copy for agent** button (`y`), **Restore** button (when a previously copied set can be restored), refresh, and close.
- **Changes view (2 resizable columns):**
  - Left column (`30%`, `280px–460px`, min `240px`, `surface` background): auto-growing commit message box (`2–8` rows), **Commit** and **Amend** controls, **Staged** card (tinted with `ansi2` green accent bar) and **Changes** card (tinted with `ansi3` yellow accent bar) with per-file `+add`/`−del` counts, comment badges, and hover/selection stage/unstage/revert buttons, plus the latest commit card with **Uncommit**.
  - Right column: diff header (`Before` / `After` or `HEAD` / `Staged` / `Index` / `Working tree`), split/unified toggle (`u`), file comment button (`C`), and a virtualized monospace diff (`12px`) with soft word-wrapping (`wrap.js`, no horizontal scroll, continuation lines indented to match the source line without repeating the line number) and per-hunk action rows (`28px`) with Stage/Unstage, Revert, and Comment controls.
- **History view (3 resizable columns):**
  - Left (`32%`, `260px–480px`, min `200px`): colored commit graph (`lanes.js`) with an aligned clickable short-hash copy pill right next to the graph on every commit row (flashes a green checkmark on copy without changing the selected commit) that stays fixed in place as you select commits.
  - Middle (`20%`, `200px–320px`, min `180px`): picked commit metadata, clickable short-hash chip to copy, commit comment button, and changed files with `+`/`−` stats.
  - Right: diff of the selected file in that commit (keeping the same file selected across commits when present) or the **Comments** pane listing every comment with click-to-jump links.

## How it behaves

- Press `Ctrl+Shift+D` to open or close the overlay on the focused terminal's repository.
- **Navigation & actions:** `↑`/`↓` or `k`/`j` move between files in Changes and commits in History; `K`/`J` move between files in History; `n`/`p` jump hunks (advancing into the next/previous file at boundaries); `s`/`S` stage or unstage the current hunk or file; `r` reverts the current hunk immediately; `c`/`C` open a comment editor on the current hunk or file; `u` toggles side-by-side vs unified diff (defaults to unified when the diff pane is narrower than `720px`); `Y` copies the short commit hash (or right-click a graph row for short hash, full hash, hash + subject, or comment on commit); `Tab` switches Changes/History; `Ctrl+Enter` commits (or saves an active comment); `Esc` backs out of editors, menus, branch picker, or comments view before closing the overlay.
- While focus is in a text input, single-key shortcuts type normally; pressing `Esc` in a comment editor saves non-empty text.
- **Comments:** anchored by file path and changed line text (not raw line numbers), so they survive hunks moving between Changes and Staged or lines shifting above. Pressing `y` (**Copy for agent**) formats all repository comments into one English review message without raw code snippets, writes it to the local clipboard, and clears them; **Restore** brings back the last copied batch.
- Drag any column divider to resize; widths and diff layout preference persist across sessions.

## Built from

- Copy `mods/git-review/` to `~/.config/herdr-app/mods/` and merge `keys.json` (`"ctrl-shift-d": "mod.open:git-review"`) into the `"global"` section of `~/.config/herdr-app/keys.json`.
- `mod.json`: `{ "place": "none", "title": "Git review", "overlay": { "kind": "window", "key": "git-review", "width": 0.94, "height": 0.9 } }`.
- Modules inside `mods/git-review/`: `main.js` (view, keyboard/command dispatch, resizable panels, virtualized diff and comments), `git.js` (git status/numstat/diff/apply/commit/branch parsing and hunk patch builder), `history.js` (commit graph loader and row rendering), `lanes.js` (lane layout engine), `review.js` (comment anchoring, scoping, and prompt formatting), `wrap.js` (cell-width line wrapping), and Lucide SVG icons under `icons/`.
- Uses `herdr` APIs: `spaces`, `panes`, `focused`, `exec`, `readTextFile`, `watchFolder`, `theme`, `settings`, `notify`, `shared`, `setShared`, `props`, `closeOverlay`, `nextCommand`, and `window`. Also accepts `props` `{ folder, on }` when opened as a tab.
- Exposes commands `git-review.<name>`: `prev`, `next`, `prev-file`, `next-file`, `prev-commit`, `next-commit`, `open-commit`, `copy-hash`, `toggle-view`, `next-hunk`, `prev-hunk`, `toggle-hunk`, `toggle-file`, `revert-hunk`, `comment-hunk`, `comment-file`, `comment-commit`, `copy`, `restore`, `show-comments`, `switch-tab`, `commit`.
- Stores comments in `shared("git-review.comments")`, last copied batch in `shared("git-review.copied")`, and column widths / diff mode in `shared("git-review.look")`.
- Runs `git` on the repository's machine via `exec(..., { cwd, on })`, piping single-hunk patches into `git apply` (`--cached`, `--cached -R`, or `-R`) through `sh` stdin so local and remote machines behave identically. On Linux Wayland, also pipes clipboard text through `wl-copy` so clipboard writes succeed reliably.
- Third-party attributions (`lanes.js`, `history.js`, `git.js` parts, Lucide icons) are documented in `NOTICE` and `LICENSES/`.

## Watch out

- **Revert hunk (`r`) has no confirmation dialog** and discards unstaged working-tree edits immediately.
- Requires `git` on the repository's machine and `wl-copy` on Linux Wayland for reliable clipboard writes (comments are cleared only after a successful clipboard write).
- Virtual list rows in `gpui-base` do not forward nested `on_click` / `on_mouse_down` handlers; button hits inside diff and history rows are resolved from `on_item_click` and the recorded pointer `local_position.x`.
- Cell width (`charW`) is measured dynamically from a hidden 20-character monospace string so virtual list row heights are exact before rendering; switching fonts triggers a re-measure.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/git-review` passes.
- `node --test git-review/tests/` passes against temporary real git repositories.
- Pressing `Ctrl+Shift+D` on a terminal inside a git repository opens the overlay, shows Staged/Changes and History, stages/unstages a single hunk, and copies formatted review comments with `y`.

# Herdr mods

Mods for the [Herdr](https://herdr.dev) desktop app.

- [Git review](git-review/RECIPE.md) opens an overlay (`Ctrl+Shift+D`) to review agent changes with VS Code-style Staged/Changes lists, wrapped side-by-side or unified diffs, per-hunk stage/unstage/revert, a commit graph, and inline comments that copy as one prompt for your agent. Works on local and remote `herdr-core` machines.
- [Yazi bridge](yazi-bridge/RECIPE.md) opens Yazi (`Ctrl+Shift+R`) beside the focused terminal on that terminal's machine, landing on the last file path mentioned on screen, and lets you pull files from remote machines via `scp` into `ripdrag`.
- [Spaces tree](spaces-tree/RECIPE.md) draws the Spaces part of Herdr's sidebar (0.1.19+ layout) as rounded cards per machine with tree lines from each machine icon and git worktrees nested one level deeper under their checkout. Mod name: `sheet-side-tree`.
- [Space walls](space-walls/RECIPE.md) gives each Herdr space its own random background image behind terminal panes, kept across app restarts until reboot.

Each folder includes a `RECIPE.md` and the ready-to-install mod files. For the companion layout that bundles `sheet-side-tree` and the `2026-dark` theme, see [herdr-layouts](https://github.com/yakovlevs01/herdr-layouts).

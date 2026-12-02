# Yazi bridge

Open [Yazi](https://yazi-rs.github.io/) beside the focused terminal (`Ctrl+Shift+R`) on that terminal's machine—local or remote via `herdr-core`—automatically hovering the most recent file path mentioned on the terminal screen. When paired with the `herdr-drag.yazi` plugin, pressing `Ctrl+G` in a remote Yazi downloads the selected files over `scp` and launches `ripdrag` locally so you can drag them into desktop apps.

![Yazi opened in a right-hand split beside a terminal, landing directly on the last file path referenced on screen](preview.png)

## What you see

- The resident listener runs in a `2px × 2px` frameless kept overlay at `(0, 0)` and takes no visible layout space.
- Pressing `Ctrl+Shift+R` splits a Yazi terminal pane to the right of the focused pane, with the cursor positioned on the newest existing file path found on the focused terminal's screen (or the pane's working directory if none is found).
- On error (no focused terminal, missing SSH target, failed `scp` or `ripdrag`), Herdr displays a warning or error toast notification.

## How it behaves

- **`Ctrl+Shift+R` (`yazi-bridge.open`):**
  - Reads the focused terminal's visible buffer via `hc read <terminal> --lines 0`, extracts candidate paths (handling Unicode names, spaces, punctuation, `file://` links, and bare filenames via `git ls-files` or a bounded `find`), and verifies them on the terminal's own machine. Existing files win over directories, and the current working directory and its ancestors are ignored.
  - Opens a right split running Yazi via the target machine's login shell (`$SHELL -lic 'exec yazi "$1"'`) so Yazi has the user's shell `PATH` for previewers, openers, and `hc`.
  - Pressing `Ctrl+Shift+R` while focused inside a bridge-launched Yazi closes that pane. Pressing it from a different pane closes the previous bridge Yazi in the same tab and opens a fresh one next to the new pane.
- **Remote drag-and-drop (`Ctrl+G` in Yazi):**
  - Watches `terminals()` for the terminal label `yazi.drag` containing `{"id": "...", "paths": ["/abs", ...]}`.
  - Only the currently active Herdr window (`window().active`) handles the request, preventing duplicate downloads when multiple desktops are attached.
  - Clears `yazi.drag`, acknowledges via `yazi.drag.state` (`<id> accepted`), downloads remote files via `scp -rpq -o BatchMode=yes` into `~/.cache/yazi-bridge/<id>/<index>/` (skipping `scp` for local terminals), launches `ripdrag -x -a -n -b`, and writes `<id> done` or `<id> error <reason>`.
  - Cleans cached downloads older than 7 days (`CACHE_DAYS = 7`) on each download.

## Built from

- Copy `mods/yazi-bridge/` to `~/.config/herdr-app/mods/` and merge `keys.json` (`"ctrl-shift-r": "yazi-bridge.open"`) into the `"global"` section of `~/.config/herdr-app/keys.json`.
- `mod.json`: `{ "place": "none", "title": "Yazi bridge", "overlay": { "kind": "window", "key": "yazi-bridge", "keep": true, "frame": "none", "width": 2, "height": 2, "at": { "x": 0, "y": 0 } } }`.
- Enable the resident overlay once per layout while Herdr is open: `herdr-app do mod.open --name yazi-bridge` (verify `yazi-bridge` appears under `overlays` in `herdr-app status`).
- Modules inside `mods/yazi-bridge/`: `main.js` (command loop, terminal label scanner, `scp` + `ripdrag` delivery), `paths.js` (remote/local existence checks and bare filename lookup), `candidates.js` (screen text path tokenizer), and `NOTICE`.
- Uses `herdr` APIs: `exec`, `focused`, `hc`, `home`, `nextCommand`, `notify`, `panes`, `run`, `terminals`, and `window`.
- Runs `yazi` through the target machine's login shell, `sh` / `git` / `find` for path verification, `scp` for remote downloads, `hc` for terminal reading, machine lookup, and labels, and `ripdrag` on the local machine.
- For the `Ctrl+G` drag flow, install the companion `herdr-drag.yazi` plugin from [herdr-yazi-links](https://github.com/yakovlevs01/herdr-yazi-links) on each machine where Yazi runs.

## Watch out

- Herdr stores kept overlays per layout: after switching to a new layout, run `herdr-app do mod.open --name yazi-bridge` once in that layout. Running it a second time toggles the kept overlay off.
- Overlay `width` and `height` values `<= 1` are treated by Herdr as fractions of the window, not pixels; keep them at `2` (pixels), never `1`.
- Remote downloads require direct SSH/SCP access configured in `hc machine ls` (machines connected with `--via` are rejected) and `ripdrag` installed on the local Linux desktop.
- Path escaping escapes glob metacharacters (`\`, `*`, `?`, `[`, `]`) before calling `scp` so filenames containing brackets download reliably.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/yazi-bridge` passes.
- `python3 -m unittest discover -s yazi-bridge/tests` passes (requires `node`).
- `herdr-app status` lists `"yazi-bridge"` in `overlays`, and pressing `Ctrl+Shift+R` in a terminal mentioning a file opens Yazi in a right split with that file highlighted; pressing `Ctrl+Shift+R` again inside Yazi closes the split.

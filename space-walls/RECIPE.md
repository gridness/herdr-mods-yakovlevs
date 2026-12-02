# Space walls

Gives every Herdr space its own random background image behind its terminal panes, visible through translucent terminals across every tab in that space while keeping the sidebar solid. Assignments persist across Herdr restarts and re-roll cleanly after each system reboot.

![Herdr workspace with a blurred wallpaper visible behind translucent terminal panes while the sidebar remains solid](preview.png)

## What you see

- Terminal panes in the active space display a full-bleed (`cover`) background image behind translucent terminal text (`terminal_opacity: 0.5`).
- Switching spaces swaps the pane background to that space's assigned wallpaper; the sidebar, tab bar, and status bar keep their theme colors.
- The mod itself lives in an invisible `2px × 2px` kept overlay at `(0, 0)` and adds no UI chrome.

## How it behaves

- On startup, reads `/proc/sys/kernel/random/boot_id` and compares it with `~/.config/herdr-app/backgrounds/space-walls/state.json`. If the system rebooted (or no state exists), it clears old symlinks and starts a fresh mapping.
- Whenever the active layout or focused space changes:
  - Checks if `shared("layout")` is listed in `LAYOUTS` (default: `["herdr-tree"]`). On other layouts the mod does nothing.
  - Reuses the space's previously assigned wallpaper symlink if it still exists; otherwise scans the newest subdirectory inside `~/.cache/term-walls/` for `.jpg` files, picks an unused image (falling back to any image once all are used), symlinks it into `~/.config/herdr-app/backgrounds/space-walls/`, and records the mapping in `state.json`.
  - Updates the active layout tree in memory (`terminal_opacity = OPACITY` on the root and `pane.background = { image, fit: "cover" }` on every block with `content.tab`) and applies it via `run("layout.set", { layout })` only when the tree actually changed.

## Built from

- Copy `mods/space-walls/` to `~/.config/herdr-app/mods/`.
- Edit the constants at the top of `mods/space-walls/main.js` if needed:
  - `LAYOUTS = ["herdr-tree"]` — custom layout names where the mod should apply wallpapers.
  - `OPACITY = 0.5` — root `terminal_opacity` value (`1` is opaque, lower values show more background image).
  - `DIR = "backgrounds/space-walls"` — symlink directory under `~/.config/herdr-app/`.
- Place `.jpg` wallpaper files (pre-blurred images work best for terminal readability) inside a subdirectory of `~/.cache/term-walls/`, e.g. `~/.cache/term-walls/default/`.
- `mod.json`: `{ "place": "none", "title": "Space walls", "overlay": { "kind": "window", "key": "space-walls", "keep": true, "frame": "none", "width": 2, "height": 2, "at": { "x": 0, "y": 0 } } }`.
- Switch to your custom layout and enable the resident overlay once: `herdr-app do mod.open --name space-walls`.
- Uses `herdr` APIs: `appHome`, `exec`, `focused`, `home`, `layout`, `readTextFile`, `run`, `shared`, plus `fs/promises`. Runs `sh`, `test`, `ls`, `find`, and `ln`.

## Watch out

- **Linux-specific boot persistence:** reads `/proc/sys/kernel/random/boot_id`. On macOS, replace that read with a boot-time command (such as `sysctl -n kern.boottime`) or a fixed string if you want assignments to persist across reboots.
- Only modifies layouts listed in `LAYOUTS` (duplicate a built-in layout first; Herdr overwrites built-in layouts on startup).
- Herdr resolves relative `pane.background.image` paths strictly under `~/.config/herdr-app/`, which is why the mod creates symlinks in `~/.config/herdr-app/backgrounds/space-walls/`.
- Full-screen TUIs that paint opaque cell backgrounds can cover the wallpaper in those cells.
- Herdr saves kept overlays per layout; calling `herdr-app do mod.open --name space-walls` a second time closes the resident overlay.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/space-walls` passes.
- `herdr-app status` lists `"space-walls"` in `overlays` while on a layout included in `LAYOUTS`.
- Switching between two spaces with `.jpg` files present under `~/.cache/term-walls/<subdir>/` displays a distinct wallpaper behind each space's terminal panes and persists the mapping in `~/.config/herdr-app/backgrounds/space-walls/state.json`.

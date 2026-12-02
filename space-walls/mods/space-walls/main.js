// Assigns each Herdr space its own random background image behind terminal panes.
// Images are pulled from the newest subdirectory of ~/.cache/term-walls (pre-blurred
// JPEG wallpapers). Assignments persist across Herdr restarts until the next reboot:
// state.json stores the Linux boot_id and resets symlinks after a reboot.
// Runs inside an invisible 2x2 kept overlay window so it works without embedding a
// resident block into the layout.
import { View, div } from "gpui-kit";
import { appHome, exec, focused, home, layout, readTextFile, run, shared } from "herdr";
import * as fs from "fs/promises";

const LAYOUTS = ["herdr-tree"]; // layout names where wallpapers are applied
const OPACITY = 0.5; // terminal_opacity: share of terminal background color; the rest shows the image
const DIR = "backgrounds/space-walls"; // relative to ~/.config/herdr-app (Herdr resolves images from appHome)

export default class SpaceWalls extends View {
  init(_props, cx) {
    this.state = null;
    this.shown = null;
    this.busy = false;
    cx.spawn(async (cx) => { await this.load(); this.sync(cx); });
  }

  render(cx) {
    if (this.state && !this.busy && focused()?.space && this.key() !== this.shown) this.sync(cx);
    return div();
  }

  key() { return `${shared("layout")}|${focused()?.space}`; }

  async load() {
    const dir = `${appHome()}/${DIR}`;
    const boot = ((await readTextFile("/proc/sys/kernel/random/boot_id")) || "").trim();
    let state = null;
    try { state = JSON.parse(await fs.readFile(`${dir}/state.json`, "utf8")); } catch {}
    if (!state || state.boot !== boot) {
      await exec("sh", ["-c", 'mkdir -p "$1" && find "$1" -mindepth 1 -maxdepth 1 ! -name state.json -delete', "sh", dir]);
      state = { boot, walls: {} };
      await this.save(state);
    }
    this.state = state;
  }

  async save(state) {
    await fs.writeFile(`${appHome()}/${DIR}/state.json`, JSON.stringify(state, null, 1));
  }

  sync(cx) {
    this.busy = true;
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          const key = this.key();
          if (LAYOUTS.includes(shared("layout"))) {
            const file = await this.wallFor(focused().space);
            if (file) this.apply(file);
          }
          this.shown = key;
          if (this.key() === key) break;
        }
      } catch (e) {
        console.log(`space-walls: ${e}`);
        this.shown = this.key();
      } finally {
        this.busy = false;
      }
    });
  }

  async wallFor(space) {
    const dir = `${appHome()}/${DIR}`, walls = this.state.walls;
    if (walls[space]) {
      const r = await exec("test", ["-e", `${dir}/${walls[space]}`]);
      if (r.code === 0) return walls[space];
    }
    // Newest cache subdirectory (e.g., keyed by blur settings).
    const r = await exec("sh", ["-c", 'd=$(ls -1dt "$1"/*/ 2>/dev/null | head -1) && [ -n "$d" ] && find "$d" -maxdepth 1 -type f -name "*.jpg"', "sh", `${home()}/.cache/term-walls`]);
    const all = r.stdout.split("\n").filter(Boolean);
    if (!all.length) return null;
    const used = new Set(Object.values(walls));
    const free = all.filter((p) => !used.has(p.split("/").pop()));
    const pick = (free.length ? free : all)[Math.floor(Math.random() * (free.length || all.length))];
    const name = pick.split("/").pop();
    await exec("ln", ["-sfn", pick, `${dir}/${name}`]);
    walls[space] = name;
    await this.save(this.state);
    return name;
  }

  apply(file) {
    const tree = JSON.parse(JSON.stringify(layout()));
    const image = { image: `${DIR}/${file}`, fit: "cover" };
    const before = JSON.stringify(tree);
    tree.terminal_opacity = OPACITY;
    const walk = (n) => {
      if (n?.content?.tab) n.content.pane = { ...(n.content.pane || {}), background: image };
      (n?.children || []).forEach(walk);
    };
    walk(tree);
    if (JSON.stringify(tree) !== before) run("layout.set", { layout: tree });
  }
}

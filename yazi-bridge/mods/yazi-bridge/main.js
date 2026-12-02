// Yazi beside the focused terminal, on that terminal's machine, and Ctrl+G from any Yazi to ripdrag
// on this computer. Lives in a 2 px kept window: Herdr's shipped layouts can't host a resident mod.
//
// Yazi asks by setting the label yazi.drag on its own terminal: {"id": "...", "paths": ["/abs", ...]}.
// This mod answers in yazi.drag.state with "<id> accepted", "<id> done" or "<id> error <why>".
import { View, div } from "gpui-kit";
import { exec, focused, hc, home, nextCommand, notify, panes, run, terminals, window } from "herdr";
import { lastPath } from "./paths.js";

const ASK = "yazi.drag", ANSWER = "yazi.drag.state";
const CACHE_DAYS = 7;
const cacheDir = () => `${home()}/.cache/yazi-bridge`;
const machineOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

// Starts Yazi through the machine's login shell: Herdr's core has no shell PATH, and Yazi's
// previewers, opener and hc need one. exec keeps q closing the pane.
const LAUNCH = `exec "\${SHELL:-/bin/sh}" -lic 'exec yazi "$1"' yazi "$1"`;
const yaziArgv = (target) => ["/bin/sh", "-c", LAUNCH, "sh", target];

// scp's SFTP mode expands these on the far side, so a file named "[draft].md" would not match itself.
const noGlob = (path) => path.replace(/[\\*?[\]]/g, "\\$&");

function parse(value) {
  try {
    const ask = JSON.parse(value);
    const good = /^[\w.-]{1,64}$/.test(ask?.id) && Array.isArray(ask.paths) && ask.paths.length > 0 &&
      ask.paths.every((p) => typeof p === "string" && p.startsWith("/"));
    return good ? ask : null;
  } catch { return null; }
}

async function sshTarget(machine) {
  const r = await hc(["machine", "ls", "--json"]);
  const found = JSON.parse(r.stdout).machines.find((m) => m.name === machine);
  if (!found?.target || found.via) throw new Error(`${machine}: no direct SSH target available for download`);
  return found.target;
}

async function download(machine, ask) {
  const target = await sshTarget(machine), batch = `${cacheDir()}/${ask.id}`;
  await exec("sh", ["-c", 'mkdir -p "$1" && find "$1" -mindepth 1 -maxdepth 1 -mtime +"$2" -exec rm -rf {} +', "cache", cacheDir(), String(CACHE_DAYS)]);
  const files = [];
  for (const [i, path] of ask.paths.entries()) {
    const name = path.replace(/\/+$/, "").split("/").pop();
    if (!name || name === "..") throw new Error(`Invalid path: ${path}`);
    const dir = `${batch}/${i}`; // Numbered folders keep equal names from different folders apart.
    await exec("mkdir", ["-p", dir]);
    const r = await exec("scp", ["-rpq", "-o", "BatchMode=yes", "--", `${target}:${noGlob(path)}`, dir]);
    if (r.code !== 0) throw new Error((r.stderr || `scp exited with code ${r.code}`).trim());
    files.push(`${dir}/${name}`);
  }
  return files;
}

export default class YaziBridge extends View {
  init(_props, cx) {
    this.handled = new Set();
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "open") await this.open().catch((e) => notify({ title: "Could not open Yazi", body: String(e?.message ?? e), level: "error" }));
        cx.notify();
      }
    });
  }

  async deliver(address, ask) {
    const answer = (text) => hc(["label", address, `${ASK}=`, `${ANSWER}=${ask.id} ${text}`]);
    await answer("accepted");
    try {
      const machine = machineOf(address);
      const files = machine ? await download(machine, ask) : ask.paths;
      exec("ripdrag", ["-x", "-a", "-n", "-b", ...files]).catch((e) => notify({ title: "Could not start ripdrag", body: String(e?.message ?? e), level: "error" }));
      await answer("done");
    } catch (e) {
      const why = String(e?.message ?? e);
      await answer(`error ${why.replace(/\s+/g, " ").slice(0, 200)}`);
      notify({ title: "File download failed", body: why, level: "error" });
    }
  }

  // A request seen while this window is in the background belongs to another screen. It is never
  // served later: it would pop up a ripdrag nobody asked for.
  scan(cx) {
    for (const t of terminals()) {
      const value = t.labels?.[ASK];
      if (!value) continue;
      const ask = parse(value), key = ask?.id ?? value;
      if (this.handled.has(key)) continue;
      this.handled.add(key);
      if (ask && window().active) cx.spawn(async () => { await this.deliver(t.address, ask); });
    }
  }

  async open() {
    const f = focused();
    if (!f?.terminal || !f.pane) return notify({ title: "Focus a terminal first", level: "warning" });
    // Panels this mod started, known by their launch line: what runs in them changes its name.
    const started = new Set(terminals().filter((t) => t.argv?.includes(LAUNCH)).map((t) => t.address));
    const mine = panes().filter((p) => p.tab === f.tab && started.has(p.terminal));
    if (mine.some((p) => p.pane === f.pane)) return run("pane.close", { pane: f.pane });
    const source = panes().find((p) => p.pane === f.pane), cwd = source?.cwd ?? f.cwd;
    const path = await lastPath(f.terminal, cwd, machineOf(f.terminal)).catch(() => null);
    for (const p of mine) run("pane.close", { pane: p.pane }); // One panel: it moves to the new file.
    run("pane.split", { direction: "right", pane: f.pane, argv: yaziArgv(path ?? cwd ?? ".") });
  }

  render(cx) {
    this.scan(cx);
    return div().size(2);
  }
}

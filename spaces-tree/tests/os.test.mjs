// node --test tests/: OS parsing, probing, caching, overrides, and toggle resolution.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  ICON_CHOICES,
  OS_ICONS,
  OS_STORAGE_KEY,
  detectMachineOs,
  getMachineOverride,
  iconPathForChoice,
  machineIconPath,
  normalizeIconPrefs,
  osIconsEnabled,
  parseOs,
  readCachedOs,
  reconcileIconPrefs,
  withAutoOsPref,
  withMachineOverride,
} from "../mods/sheet-side-tree/os.js";

const here = dirname(fileURLToPath(import.meta.url));
const iconsDir = join(here, "..", "mods", "sheet-side-tree", "icons");

test("every supported OS family has a valid monochrome SVG icon", () => {
  for (const os of OS_ICONS) {
    const path = join(iconsDir, `${os}.svg`);
    assert.ok(existsSync(path), `missing icon: ${path}`);
    const content = readFileSync(path, "utf8");
    assert.match(content, /^<svg\b[^>]*viewBox="0 0 24 24"/, `${os}.svg should use a 24x24 viewBox`);
    assert.match(content, /fill="currentColor"/, `${os}.svg should be monochrome currentColor`);
  }
});

test("parseOs recognizes macOS, Linux, Windows, and BSD strings", () => {
  assert.equal(parseOs("macos"), "macos");
  assert.equal(parseOs("Darwin\n"), "macos");
  assert.equal(parseOs("linux"), "linux");
  assert.equal(parseOs("Linux\n"), "linux");
  assert.equal(parseOs("GNU/Linux"), "linux");
  assert.equal(parseOs("windows"), "windows");
  assert.equal(parseOs("win32"), "windows");
  assert.equal(parseOs("MINGW64_NT-10.0-19045\n"), "windows");
  assert.equal(parseOs("MSYS_NT-10.0\n"), "windows");
  assert.equal(parseOs("CYGWIN_NT-10.0\n"), "windows");
  assert.equal(parseOs("\r\nMicrosoft Windows [Version 10.0.22631.4317]\r\n"), "windows");
  assert.equal(parseOs("FreeBSD\n"), "bsd");
  assert.equal(parseOs("OpenBSD\n"), "bsd");
  assert.equal(parseOs("NetBSD\n"), "bsd");
  assert.equal(parseOs("DragonFly\n"), "bsd");
  assert.equal(parseOs("GNU/kFreeBSD\n"), "bsd");
  assert.equal(parseOs("SunOS\n"), null);
  assert.equal(parseOs(""), null);
  assert.equal(parseOs(null), null);
});

test("osIconsEnabled and reconcileIconPrefs coordinate Settings > Look switch and right-click menu toggle", () => {
  assert.equal(osIconsEnabled(undefined), true);
  assert.equal(osIconsEnabled({}), true);
  assert.equal(osIconsEnabled({ os_icons: true }), true);
  assert.equal(osIconsEnabled({ os_icons: false }), false);

  // Menu toggle works when layout option is undeclared.
  let prefs = withAutoOsPref(null, false, {});
  assert.equal(osIconsEnabled({}, prefs), false);
  assert.equal(reconcileIconPrefs({}, prefs), null);
  prefs = withAutoOsPref(prefs, true, {});
  assert.equal(osIconsEnabled({}, prefs), true);

  // Menu toggle overrides current layout option, preserving per-machine overrides.
  prefs = withMachineOverride(null, "vps", "bsd");
  prefs = withAutoOsPref(prefs, false, { os_icons: true });
  assert.equal(osIconsEnabled({ os_icons: true }, prefs), false);
  assert.equal(reconcileIconPrefs({ os_icons: true }, prefs), null);

  // Settings > Look flips from true to false: reconcile clears the stale menu override.
  const reconciled = reconcileIconPrefs({ os_icons: false }, prefs);
  assert.deepEqual(reconciled, { overrides: { vps: "bsd" } });
  prefs = reconciled;
  assert.equal(osIconsEnabled({ os_icons: false }, prefs), false);

  // Flipping Settings > Look back to true turns OS icons back on (not stuck off).
  assert.equal(reconcileIconPrefs({ os_icons: true }, prefs), null);
  assert.equal(osIconsEnabled({ os_icons: true }, prefs), true);

  // Symmetric case: layout is false, menu turns on, Settings > Look flips true then back false.
  prefs = withAutoOsPref(prefs, true, { os_icons: false });
  assert.equal(osIconsEnabled({ os_icons: false }, prefs), true);
  prefs = reconcileIconPrefs({ os_icons: true }, prefs);
  assert.deepEqual(prefs, { overrides: { vps: "bsd" } });
  assert.equal(osIconsEnabled({ os_icons: true }, prefs), true);
  assert.equal(osIconsEnabled({ os_icons: false }, prefs), false);

  // Toggling the menu back to match the layout option drops the override cleanly.
  prefs = withAutoOsPref(prefs, false, { os_icons: true });
  prefs = withAutoOsPref(prefs, true, { os_icons: true });
  assert.deepEqual(prefs, { overrides: { vps: "bsd" } });
  assert.equal(osIconsEnabled({ os_icons: true }, prefs), true);

  // Switching from a layout without os_icons to one that declares os_icons reconciles cleanly.
  prefs = withAutoOsPref({ overrides: { vps: "bsd" } }, false, {});
  assert.deepEqual(reconcileIconPrefs({ os_icons: true }, prefs), { overrides: { vps: "bsd" } });
});

test("per-machine icon overrides persist cleanly and beat auto detection", () => {
  let prefs = withMachineOverride(null, null, "linux");
  assert.equal(getMachineOverride(prefs, null), "linux");
  assert.equal(getMachineOverride(prefs, "vps"), null);

  prefs = withMachineOverride(prefs, "vps", "monitor");
  assert.equal(getMachineOverride(prefs, "vps"), "monitor");
  assert.equal(
    machineIconPath("vps", { enabled: true, remoteOs: "linux", override: getMachineOverride(prefs, "vps") }),
    "mods/workspace-chrome/monitor.svg",
  );
  assert.equal(
    machineIconPath(null, { enabled: false, localPlatform: "macos", override: getMachineOverride(prefs, null) }),
    "mods/sheet-side-tree/icons/linux.svg",
  );

  // Clearing override returns machine to auto.
  prefs = withMachineOverride(prefs, null, null);
  assert.equal(getMachineOverride(prefs, null), null);
  assert.equal(getMachineOverride(prefs, "vps"), "monitor");

  // Unknown icon choices are rejected on read and write.
  assert.deepEqual(normalizeIconPrefs({ overrides: { a: "bogus", b: "bsd" } }).overrides, { b: "bsd" });
  for (const choice of ICON_CHOICES) assert.ok(iconPathForChoice(choice));
});

test("machineIconPath switches between OS icons and monitor/server defaults", () => {
  assert.equal(
    machineIconPath(null, { enabled: true, localPlatform: "macos" }),
    "mods/sheet-side-tree/icons/macos.svg",
  );
  assert.equal(
    machineIconPath(null, { enabled: false, localPlatform: "macos" }),
    "mods/workspace-chrome/monitor.svg",
  );
  assert.equal(
    machineIconPath(null, { enabled: true, localPlatform: null }),
    "mods/workspace-chrome/monitor.svg",
  );
  assert.equal(
    machineIconPath("vps", { enabled: true, remoteOs: "linux" }),
    "mods/sheet-side-tree/icons/linux.svg",
  );
  assert.equal(
    machineIconPath("winbox", { enabled: true, remoteOs: "windows" }),
    "mods/sheet-side-tree/icons/windows.svg",
  );
  assert.equal(
    machineIconPath("fbsd", { enabled: true, remoteOs: "bsd" }),
    "mods/sheet-side-tree/icons/bsd.svg",
  );
  assert.equal(
    machineIconPath("vps", { enabled: false, remoteOs: "linux" }),
    "mods/workspace-chrome/server.svg",
  );
  assert.equal(
    machineIconPath("vps", { enabled: true, remoteOs: null }),
    "mods/workspace-chrome/server.svg",
  );
});

test("detectMachineOs probes uname first and falls back to cmd /c ver for Windows", async () => {
  const calls = [];
  const resLinux = await detectMachineOs(async (cmd, args, opts) => {
    calls.push([cmd, args, opts.on]);
    return { code: 0, stdout: "Linux\n", stderr: "" };
  }, "box");
  assert.deepEqual(resLinux, { ok: true, os: "linux" });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ["uname", ["-s"], "box"]);

  const winCalls = [];
  const resWin = await detectMachineOs(async (cmd, args) => {
    winCalls.push([cmd, args]);
    if (cmd === "uname") throw new Error("spawn uname ENOENT");
    return { code: 0, stdout: "\r\nMicrosoft Windows [Version 10.0.22631]\r\n", stderr: "" };
  }, "winbox");
  assert.deepEqual(resWin, { ok: true, os: "windows" });
  assert.equal(winCalls.length, 2);

  const offlineCalls = [];
  const resOffline = await detectMachineOs(async (cmd) => {
    offlineCalls.push(cmd);
    throw new Error("machine is unreachable");
  }, "dead");
  assert.deepEqual(resOffline, { ok: false, os: null });
  assert.equal(offlineCalls.length, 1, "does not run a second exec when machine is unreachable");

  const resUnknown = await detectMachineOs(async () => ({ code: 0, stdout: "SunOS\n", stderr: "" }), "solaris");
  assert.deepEqual(resUnknown, { ok: true, os: null });
});

test("readCachedOs validates stored entries and ignores malformed data", () => {
  const mk = (raw) => ({ getItem: (k) => (k === OS_STORAGE_KEY ? raw : null) });
  assert.deepEqual(readCachedOs(null), {});
  assert.deepEqual(readCachedOs(mk("not-json")), {});
  assert.deepEqual(readCachedOs(mk("[]")), {});
  assert.deepEqual(
    readCachedOs(mk(JSON.stringify({
      a: { os: "linux", id: "id-1" },
      b: "Darwin",
      c: { os: "unknown" },
      d: { os: "bsd" },
    }))),
    {
      a: { os: "linux", id: "id-1" },
      b: { os: "macos", id: null },
      d: { os: "bsd", id: null },
    },
  );
});

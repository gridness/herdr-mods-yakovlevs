// The file a terminal's screen mentioned last, checked on the machine the terminal runs on.
import { exec, hc } from "herdr";
import { BARE, candidates } from "./candidates.js";

// First record: this folder and its real path, so a footer showing it is never taken for a result.
// Then "kind\0candidate\0absolute\0" for each candidate that exists.
const CHECK = 'printf "c\\0%s\\0%s\\0" "$PWD" "$(pwd -P)"; ' +
  'for p in "$@"; do case "$p" in "~/"*) a="$HOME/${p#"~/"}";; /*) a="$p";; *) a="$PWD/$p";; esac; ' +
  'if [ -d "$a" ]; then printf "d\\0%s\\0%s\\0" "$p" "$a"; elif [ -f "$a" ]; then printf "f\\0%s\\0%s\\0" "$p" "$a"; fi; done';

// Where bare file names live below this folder: the repo's files, else a bounded find.
const LOOKUP = 'pick() { awk -F/ \'BEGIN { for (i = 1; i < ARGC; i++) want[ARGV[i]] = 1; ARGC = 1 } want[$NF] && n[$NF]++ < 1\' "$@"; }; ' +
  'if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then git -c core.quotepath=off ls-files --cached --others --exclude-standard | pick "$@"; ' +
  'else find . -maxdepth 6 -type f -not -path "*/.git/*" -not -path "*/node_modules/*" 2>/dev/null | head -100000 | sed "s#^\\./##" | pick "$@"; fi';
const MAX_NAMES = 12;

async function findByName(names, cwd, on) {
  if (!names.length || !cwd) return new Map();
  const r = await exec("sh", ["-c", LOOKUP, "lookup", ...names], { cwd, on }).catch(() => null);
  const found = new Map();
  for (const rel of (r?.stdout ?? "").split("\n").filter(Boolean)) found.set(rel.split("/").pop(), `${cwd}/${rel}`);
  return found;
}

// Files win over folders: agents' footers and prompts show folders on every screen.
export async function lastPath(terminal, cwd, on) {
  const read = await hc(["read", terminal, "--lines", "0"]);
  if (read.code !== 0) return null;
  const groups = candidates(read.stdout);
  const all = [...new Set(groups.flat())];
  if (!all.length) return null;
  const r = await exec("sh", ["-c", CHECK, "paths", ...all], { cwd: cwd || undefined, on });
  if (r.code !== 0) return null;
  const f = r.stdout.split("\0"), here = new Set([f[1], f[2]]), found = new Map();
  for (let i = 3; i + 2 < f.length; i += 3) found.set(f[i + 1], { dir: f[i] === "d", path: f[i + 2].replace(/\/+$/, "") });
  const bare = (group) => (!group.some((c) => found.has(c)) && BARE.test(group[0]) ? group[0] : null);
  const byName = await findByName([...new Set(groups.map(bare).filter(Boolean))].slice(0, MAX_NAMES), cwd, on);
  let folder = null;
  for (const group of groups) {
    // The longest candidate that exists: "Screenshot at 16.36.png" over "Screenshot".
    const hit = group.filter((c) => found.has(c)).sort((a, b) => b.length - a.length)[0];
    const item = hit ? found.get(hit) : byName.has(bare(group)) ? { dir: false, path: byName.get(bare(group)) } : null;
    if (!item || item.path === "" || here.has(item.path) || [...here].some((h) => h.startsWith(`${item.path}/`))) continue;
    if (!item.dir) return item.path;
    folder ??= item.path;
  }
  return folder;
}

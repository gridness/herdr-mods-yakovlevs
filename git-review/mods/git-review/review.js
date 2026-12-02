// Review comments: what they hang on and the message they're copied as.
// No herdr imports, so node can test it.
//
// A comment is { id, kind, text, at } plus where it belongs:
//   kind "hunk":   path, sig (git.js hunkSig), lines ("4-6"), removed (cites old lines)
//   kind "file":   path
//   kind "commit": no path
// and its scope: { commit: { hash, short, subject } } for a commit, nothing for
// the uncommitted changes (staged or not: the agent sees one working tree).

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const where = (c) => c.kind === "commit" ? "whole commit"
  : c.kind === "file" ? `${c.path} (whole file)`
  : `${c.path}:${c.lines}${c.removed ? " (removed lines)" : ""}`;

const indent = (text) => text.trim().split("\n").map((l, i) => (i ? `  ${l}` : l)).join("\n");

// Whole commit first, then by path and line, as a reader goes through a diff.
function order(a, b) {
  if (a.kind === "commit" || b.kind === "commit") return Number(b.kind === "commit") - Number(a.kind === "commit");
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  if (a.kind !== b.kind) return a.kind === "file" ? -1 : 1;
  return (parseInt(a.lines) || 0) - (parseInt(b.lines) || 0);
}

// The message for the agent, in English. `repo`: { root, machine } (machine null: this computer).
export function formatReview(repo, comments) {
  const live = comments.filter((c) => c.text.trim());
  if (!live.length) return "";
  const out = [`Review comments for the git repository ${repo.root}${repo.machine ? ` on ${repo.machine}` : ""}.`,
    "Line numbers are in the new version of each file unless marked as removed lines."];
  const worktree = live.filter((c) => !c.commit).sort(order);
  if (worktree.length) out.push("", "Uncommitted changes:", ...worktree.map((c) => `- ${where(c)}: ${indent(c.text)}`));
  const commits = [];
  for (const c of live) if (c.commit && !commits.some((x) => x.hash === c.commit.hash)) commits.push(c.commit);
  for (const commit of commits) {
    out.push("", `Commit ${commit.short} "${commit.subject}":`,
      ...live.filter((c) => c.commit?.hash === commit.hash).sort(order).map((c) => `- ${where(c)}: ${indent(c.text)}`));
  }
  return out.join("\n") + "\n";
}

// Does comment `c` belong to what's shown: the uncommitted changes (commit null) or that commit?
export const inScope = (c, commitHash) => (commitHash ? c.commit?.hash === commitHash : !c.commit);

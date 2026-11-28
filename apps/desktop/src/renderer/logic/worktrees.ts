import type { WorktreeList, WorktreeRow } from "../../shared/ipc";
import type { PrLook } from "./outputs";

/** the glyph of a PR github merged. the colour is the quiet one: a merged PR is done with */
export const MERGED_LOOK: PrLook = { glyph: "merged", tone: "faint", done: true };

const byName = (a: WorktreeRow, b: WorktreeRow) => a.name.localeCompare(b.name);

/** the ones that go first, then the ones that stay, each by name. what could not be checked leads */
export function groupWorktrees(list: WorktreeList): {
  notes: string[];
  merged: WorktreeRow[];
  kept: WorktreeRow[];
} {
  return {
    notes: list.unchecked.map((repo) => `could not check ${repo}`),
    merged: list.rows.filter((r) => r.pr).sort(byName),
    kept: list.rows.filter((r) => !r.pr).sort(byName),
  };
}

export const removeLabel = (n: number): string => `Remove ${n} merged`;

export const removedTitle = (n: number): string =>
  n === 0 ? "Nothing was removed" : `Removed ${n} ${n === 1 ? "worktree" : "worktrees"}`;

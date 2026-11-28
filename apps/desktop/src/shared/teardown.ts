import type { TeardownAction } from "@grove/core/pure";

/** what happened to a worktree git was asked to remove, in the words the delete dialog and the worktrees panel use */
export const TEARDOWN_WORD: Record<TeardownAction, string> = {
  removed: "Removed",
  "skipped-dirty": "Kept - it has uncommitted changes",
  "skipped-locked": "Kept - the worktree is locked",
  untouched: "Left alone",
  failed: "Could not be removed",
};

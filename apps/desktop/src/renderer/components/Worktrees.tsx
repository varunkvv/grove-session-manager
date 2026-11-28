import { useEffect, useState } from "react";
import type { ProjectView, WorktreeList } from "../../shared/ipc.ts";
import { groupWorktrees, MERGED_LOOK, removedTitle, removeLabel } from "../logic/worktrees.ts";
import { useStore } from "../state/store.ts";
import { Button, EscButton, Loading, Mono, PrGlyph } from "./ui.tsx";

const open = (url: string) => void window.grove.openExternal(url);

/**
 * the worktrees Claude made in a project, in the panel beside its sessions: the ones github has
 * merged first, with the one button that removes them, then the ones that stay and why. asked
 * for when the panel opens and never polled. main decides what goes, again, when the button is
 * pressed: nothing here names a worktree
 */
export function Worktrees({ project, onClose }: { project: ProjectView; onClose: () => void }) {
  const toast = useStore((s) => s.toast);
  const [list, setList] = useState<WorktreeList | null>(null);
  const [error, setError] = useState<string>();
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    let stale = false;
    setList(null);
    setError(undefined);
    void window.grove.projectWorktrees(project.id).then((res) => {
      if (stale) return;
      if (res.ok) setList(res.value);
      else setError(res.error.message);
    });
    return () => {
      stale = true;
    };
  }, [project.id]);

  async function remove() {
    setRemoving(true);
    const res = await window.grove.removeMergedWorktrees(project.id);
    setRemoving(false);
    if (!res.ok) return setError(res.error.message);
    setError(undefined);
    setList(res.value);
    toast({ level: "info", title: removedTitle(res.value.removed) });
  }

  const { notes, merged, kept } = list ? groupWorktrees(list) : { notes: [], merged: [], kept: [] };

  return (
    <div className="@container flex h-full flex-col" data-testid="worktrees-panel">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <EscButton onClick={onClose} />
        <h2 className="min-w-0 flex-1 truncate font-semibold">
          Worktrees
          {list && (
            <span className="ml-2 font-normal text-fg-4 tabular-nums">{list.rows.length}</span>
          )}
        </h2>
        <Button
          variant="primary"
          disabled={merged.length === 0 || removing}
          title="Takes out the merged worktrees that have no uncommitted changes. Ignored files in them, like node_modules, go too. The branches stay"
          onClick={() => void remove()}
          data-testid="worktrees-remove"
        >
          {removing ? "Removing" : removeLabel(merged.length)}
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {error && <p className="pb-3 text-danger">{error}</p>}
        {!list && !error && <Loading />}
        {notes.map((n) => (
          <p key={n} className="pb-2 text-sm text-fg-3" data-testid="worktrees-note">
            {n}
          </p>
        ))}
        {list && list.rows.length === 0 && (
          <p className="pt-16 text-center text-fg-3" data-testid="worktrees-none">
            No worktrees in {project.name}.
          </p>
        )}
        {merged.map((r) => (
          <div
            key={r.name}
            className="flex items-center gap-2 py-1.5"
            data-testid="worktree-merged"
          >
            <PrGlyph look={MERGED_LOOK} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-fg">{r.name}</span>
              {r.branch && <Mono className="block truncate text-sm text-fg-3">{r.branch}</Mono>}
            </span>
            {r.pr && (
              <Button
                variant="quiet"
                size="sm"
                title={`Open #${r.pr.number} on github`}
                onClick={() => r.pr && open(r.pr.url)}
              >
                #{r.pr.number}
              </Button>
            )}
          </div>
        ))}
        {kept.map((r) => (
          <div key={r.name} className="py-1.5" data-testid="worktree-kept">
            <span className="block truncate text-fg">{r.name}</span>
            <span className="block truncate text-sm text-fg-3">
              {r.branch && <Mono>{r.branch}</Mono>}
              {r.branch && r.keep && " · "}
              {r.keep}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

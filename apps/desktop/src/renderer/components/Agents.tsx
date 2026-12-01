// grove chat's subagents: a list in the drawer beside the conversation, and one agent's own
// transcript in the viewer half, drawn with the same turn as the session's own. the agent tree's
// words and look (context/agent-tree.md): Running / Done 4m / Failed / Stopped.
import { formatDuration, formatRelativeTime, type TurnView } from "@grove/core/pure";
import { useEffect, useState } from "react";
import type { ChatAgent, ChatWorker } from "../../shared/ipc.ts";
import { useTick } from "./Live.tsx";
import { QUIET, Turn } from "./SessionPanel.tsx";
import { AgentState, AgentTag, Button, cx, Icon, IconButton, Spinner, WorkerState } from "./ui.tsx";

const api = () => window.grove;

/** how long it has run, or ran */
const tookOf = (a: ChatAgent, now: number) => formatDuration((a.ended ?? now) - a.since);

/** one agent: what it was asked to do, how it is doing, and its stop while it runs */
function AgentRow({
  agent: a,
  now,
  onOpen,
  onStop,
}: {
  agent: ChatAgent;
  now: number;
  onOpen?: (id: string) => void;
  /** absent: it cannot be stopped on its own (a workflow's agent) */
  onStop?: (id: string) => void;
}) {
  const head = (
    <>
      <span
        className={cx("truncate pr-12", a.kind === "workflow" ? "font-medium text-fg" : "text-fg")}
        title={a.description}
      >
        {a.description}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <AgentState state={a.state} took={tookOf(a, now)} />
        {a.kind === "workflow" && <span className="text-sm text-fg-4">· workflow</span>}
        <AgentTag type={a.agentType} model={a.model} effort={a.effort} />
        {a.step && (
          <span className="min-w-0 truncate text-sm text-fg-4" title={a.step}>
            · {a.step}
          </span>
        )}
      </span>
    </>
  );
  const row = "flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left";
  return (
    <div className="group relative">
      {onOpen ? (
        <button
          type="button"
          data-testid="agent-row"
          data-id={a.id}
          onClick={() => onOpen(a.id)}
          className={cx("fade hover:bg-raised", row)}
        >
          {head}
        </button>
      ) : (
        <div className={row} data-testid="workflow-row" data-id={a.id}>
          {head}
        </div>
      )}
      {onStop && a.state === "running" && (
        <Button
          size="sm"
          variant="quiet"
          className="absolute top-1 right-1"
          data-testid="agent-stop"
          title={
            a.kind === "workflow"
              ? "Stop this workflow and its agents. The session goes on"
              : "Stop this agent. The session goes on"
          }
          onClick={() => onStop(a.id)}
        >
          Stop
        </Button>
      )}
    </div>
  );
}

/** one worker: what it was asked, how it is doing, where, and when it last moved. a click opens its session */
function WorkerRow({
  worker: w,
  now,
  onOpen,
}: {
  worker: ChatWorker;
  now: number;
  onOpen: (key: string) => void;
}) {
  const head = (
    <>
      <span className="truncate text-fg" title={w.label}>
        {w.label}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-sm text-fg-4">
        <WorkerState state={w.state} />
        {w.waitingFor && <span className="truncate">· {w.waitingFor}</span>}
        <span className="truncate">· {w.project}</span>
        <span className="shrink-0 tabular-nums">
          · {formatRelativeTime(w.activityMs ?? w.since, now)}
        </span>
      </span>
    </>
  );
  const row = "flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left";
  const key = w.key;
  return key ? (
    <button
      type="button"
      data-testid="worker-row"
      data-id={w.id}
      title="Open this worker's session"
      onClick={() => onOpen(key)}
      className={cx("fade hover:bg-raised", row)}
    >
      {head}
    </button>
  ) : (
    // the supervisor knows it, grove has not listed its session yet: nothing to open
    <div className={row} data-testid="worker-row" data-id={w.id}>
      {head}
    </div>
  );
}

/**
 * every agent of the session, running ones first. a workflow is a group: its name and state, and
 * its agents under it in the order they started, each opening its own transcript
 */
export function AgentList({
  agents,
  workers = [],
  onOpen,
  onOpenWorker,
  onStop,
  onClose,
}: {
  agents: readonly ChatAgent[] | undefined;
  /** the background sessions this chat started: their own group under the agents */
  workers?: readonly ChatWorker[];
  onOpen: (id: string) => void;
  /** a worker's session, by its transcript key */
  onOpenWorker: (key: string) => void;
  onStop: (id: string) => void;
  onClose: () => void;
}) {
  const now = useTick(
    !!agents?.some((a) => a.state === "running") ||
      workers.some((w) => w.state === "working" || w.state === "blocked"),
  );
  const ids = new Set(agents?.map((a) => a.id));
  const top = agents?.filter((a) => !a.workflow || !ids.has(a.workflow));
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-line bg-chrome"
      data-testid="agents"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-2 pl-4">
        <h2 className="flex-1 font-medium text-fg">Agents</h2>
        <IconButton label="Close" onClick={onClose} data-testid="agents-close">
          <Icon name="x" size={12} />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {agents === undefined && <Spinner />}
        {agents?.length === 0 && workers.length === 0 && (
          <p className="px-2 py-1 text-sm text-fg-4">No agents yet.</p>
        )}
        {top?.map((a) =>
          a.kind === "workflow" ? (
            <div key={a.id} data-testid="workflow" data-id={a.id}>
              <AgentRow agent={a} now={now} onStop={onStop} />
              <div className="ml-3 border-l border-line pl-1">
                {agents
                  ?.filter((c) => c.workflow === a.id)
                  .sort((x, y) => x.since - y.since)
                  .map((c) => (
                    <AgentRow key={c.id} agent={c} now={now} onOpen={onOpen} />
                  ))}
              </div>
            </div>
          ) : (
            <AgentRow key={a.id} agent={a} now={now} onOpen={onOpen} onStop={onStop} />
          ),
        )}
        {workers.length > 0 && (
          <div className={cx(!!agents?.length && "mt-3")} data-testid="workers">
            <h3 className="px-2 py-1 text-sm font-medium text-fg-4">Workers</h3>
            {workers.map((w) => (
              <WorkerRow key={w.id} worker={w} now={now} onOpen={onOpenWorker} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** one agent's own transcript: what it was asked, its steps (open), what it came back with */
export function AgentViewer({
  agent,
  onList,
  onClose,
  onStop,
}: {
  agent: ChatAgent;
  onList: () => void;
  onClose: () => void;
  onStop: () => void;
}) {
  /** null: its transcript is not there (yet) */
  const [turn, setTurn] = useState<TurnView | null>();
  const running = agent.state === "running";
  const now = useTick(running);
  // read again every couple of seconds while it runs: its transcript moves, the session's does not.
  // main reads only what it wrote since the last look
  useEffect(() => {
    let live = true;
    const read = () =>
      void api()
        .chatAgent(agent.id)
        .then((t) => live && setTurn(t));
    read();
    const t = running ? setInterval(read, 2000) : undefined;
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [agent.id, running]);
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col border-l border-line"
      data-testid="agent-viewer"
      data-id={agent.id}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line pr-2 pl-3">
        <IconButton label="All agents" onClick={onList} data-testid="agent-list">
          <Icon name="chevron" size={12} className="rotate-180" />
        </IconButton>
        <span className="min-w-0 flex-1 truncate font-medium text-fg" title={agent.description}>
          {agent.description}
        </span>
        <AgentTag type={agent.agentType} model={agent.model} effort={agent.effort} />
        <AgentState state={agent.state} took={tookOf(agent, now)} />
        {/* a workflow's agent stops with its workflow, from the list */}
        {running && !agent.workflow && (
          <Button size="sm" variant="quiet" data-testid="agent-viewer-stop" onClick={onStop}>
            Stop
          </Button>
        )}
        <IconButton label="Close" onClick={onClose} data-testid="agent-viewer-close">
          <Icon name="x" size={12} />
        </IconButton>
      </div>
      <div className="reading min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {turn === undefined && <Spinner />}
        {turn === null && <p className={QUIET}>Its transcript is not there yet.</p>}
        {turn && <Turn turn={turn} last working={running} detail stepsOpen who="Asked" />}
      </div>
    </section>
  );
}

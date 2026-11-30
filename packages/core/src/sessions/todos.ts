// a session's todo list, folded from the calls that change it. no node: imports.

export interface Todo {
  /** TaskCreate's id, which only its result carries. a TodoWrite item has its place in the list */
  id: string;
  text: string;
  status: "pending" | "in_progress" | "completed";
}

/** what one call did: TodoWrite sends the whole list, TaskCreate and TaskUpdate one change each */
export type TodoOp =
  | { kind: "set"; todos: Todo[] }
  | { kind: "add"; text: string; id?: string }
  | { kind: "update"; id: string; status?: string; text?: string };

/** the calls the list is drawn from, so the step list leaves them out */
export const TODO_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet"]);

const STATUSES = new Set<string>(["pending", "in_progress", "completed"]);
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function todoOp(name: string, input: unknown): TodoOp | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const i = input as Record<string, unknown>;
  if (name === "TaskCreate") {
    const t = text(i.subject);
    return t ? { kind: "add", text: t } : undefined;
  }
  if (name === "TaskUpdate") {
    const id = text(i.taskId);
    return id ? { kind: "update", id, status: text(i.status), text: text(i.subject) } : undefined;
  }
  if (name === "TodoWrite" && Array.isArray(i.todos)) {
    const todos = i.todos.flatMap((t: Record<string, unknown> | null, n): Todo[] => {
      const c = text(t?.content);
      return c
        ? [
            {
              id: String(n),
              text: c,
              status: STATUSES.has(`${t?.status}`) ? (t?.status as Todo["status"]) : "pending",
            },
          ]
        : [];
    });
    return { kind: "set", todos };
  }
  return undefined;
}

/** "Task #3 created successfully: ..." is where TaskCreate's id is */
export const createdId = (result: string) => /^Task #(\S+) created/.exec(result)?.[1];

/** the list after these steps. the same array when they changed nothing */
export function foldTodos(
  list: Todo[],
  steps: ReadonlyArray<{ kind: string; todo?: TodoOp; isError?: boolean }>,
): Todo[] {
  let out = list;
  for (const s of steps) {
    const op = s.kind === "tool" && !s.isError ? s.todo : undefined;
    if (!op) continue;
    if (op.kind === "set") out = op.todos;
    else if (op.kind === "add") {
      if (op.id) out = [...out, { id: op.id, text: op.text, status: "pending" }];
    } else if (op.status === "deleted") out = out.filter((t) => t.id !== op.id);
    else
      out = out.map((t) =>
        t.id === op.id
          ? {
              ...t,
              text: op.text ?? t.text,
              status: STATUSES.has(`${op.status}`) ? (op.status as Todo["status"]) : t.status,
            }
          : t,
      );
  }
  return out;
}

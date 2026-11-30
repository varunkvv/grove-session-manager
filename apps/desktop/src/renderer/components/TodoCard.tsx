// the session's todo list as claude keeps it, drawn under the turn that last changed it
import type { Todo } from "@grove/core/pure";
import { cx, Icon, TaskMark } from "./ui.tsx";

function Mark({ status }: { status: Todo["status"] }) {
  if (status === "completed") return <Icon name="check" size={12} faint />;
  if (status === "in_progress") return <TaskMark />;
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      className="shrink-0 text-fg-4"
      aria-hidden="true"
    >
      <circle
        cx="6"
        cy="6"
        r="4.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeDasharray="2 2"
      />
    </svg>
  );
}

export function TodoCard({ todos }: { todos: readonly Todo[] }) {
  return (
    <ul className="mt-3 rounded-md border border-line px-3 py-2" data-testid="todo-card">
      {todos.map((t) => (
        <li
          key={t.id}
          data-status={t.status}
          className={cx(
            "flex items-baseline gap-2 py-0.5 text-sm",
            t.status === "completed" ? "text-fg-4" : "text-fg-2",
          )}
        >
          <span className="flex w-3 shrink-0 translate-y-[2px] justify-center">
            <Mark status={t.status} />
          </span>
          <span className="min-w-0 flex-1">{t.text}</span>
        </li>
      ))}
    </ul>
  );
}

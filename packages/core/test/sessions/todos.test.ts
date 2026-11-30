import { describe, expect, it } from "vitest";
import { createdId, foldTodos, type Todo, todoOp } from "../../src/sessions/todos.ts";

const tool = (name: string, input: unknown, id?: string, isError?: boolean) => {
  let todo = todoOp(name, input);
  if (todo?.kind === "add" && id) todo = { ...todo, id };
  return { kind: "tool", todo, isError };
};

describe("todoOp", () => {
  it("reads TaskCreate, TaskUpdate and TodoWrite inputs", () => {
    expect(todoOp("TaskCreate", { subject: "a", description: "d", activeForm: "A" })).toEqual({
      kind: "add",
      text: "a",
    });
    expect(todoOp("TaskUpdate", { taskId: "1", status: "completed" })).toMatchObject({
      kind: "update",
      id: "1",
      status: "completed",
    });
    expect(
      todoOp("TodoWrite", {
        todos: [{ content: "x", status: "in_progress", activeForm: "X" }, {}],
      }),
    ).toEqual({ kind: "set", todos: [{ id: "0", text: "x", status: "in_progress" }] });
  });

  it("ignores other tools and bad inputs", () => {
    expect(todoOp("Bash", { command: "ls" })).toBeUndefined();
    expect(todoOp("TaskCreate", "nope")).toBeUndefined();
    expect(todoOp("TaskUpdate", {})).toBeUndefined();
  });
});

describe("createdId", () => {
  it("takes the id from TaskCreate's result", () => {
    expect(createdId("Task #12 created successfully: Build it")).toBe("12");
    expect(createdId("Error: nope")).toBeUndefined();
  });
});

describe("foldTodos", () => {
  it("folds creates and updates by id", () => {
    const list = foldTodos(
      [],
      [
        tool("TaskCreate", { subject: "one" }, "1"),
        tool("TaskCreate", { subject: "two" }, "2"),
        tool("TaskUpdate", { taskId: "1", status: "completed" }),
        tool("TaskUpdate", { taskId: "2", status: "in_progress", subject: "two!" }),
      ],
    );
    expect(list).toEqual([
      { id: "1", text: "one", status: "completed" },
      { id: "2", text: "two!", status: "in_progress" },
    ]);
  });

  it("removes a deleted task", () => {
    const start: Todo[] = [{ id: "1", text: "one", status: "pending" }];
    expect(foldTodos(start, [tool("TaskUpdate", { taskId: "1", status: "deleted" })])).toEqual([]);
  });

  it("skips a create with no id, a failed call and an unknown id", () => {
    const start: Todo[] = [{ id: "1", text: "one", status: "pending" }];
    const steps = [
      tool("TaskCreate", { subject: "running" }),
      tool("TaskUpdate", { taskId: "1", status: "completed" }, undefined, true),
      tool("TaskUpdate", { taskId: "9", status: "completed" }),
    ];
    expect(foldTodos(start, steps)).toEqual(start);
  });

  it("returns the same list when nothing changed", () => {
    const start: Todo[] = [];
    expect(foldTodos(start, [{ kind: "text" }, tool("Bash", {})])).toBe(start);
  });

  it("lets TodoWrite replace the whole list", () => {
    const start: Todo[] = [{ id: "1", text: "old", status: "pending" }];
    const next = foldTodos(start, [
      tool("TodoWrite", { todos: [{ content: "new", status: "pending" }] }),
    ]);
    expect(next).toEqual([{ id: "0", text: "new", status: "pending" }]);
  });
});

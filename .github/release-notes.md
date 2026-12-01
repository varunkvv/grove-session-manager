## 1.5

An orchestrating chat's workers show in its agents list, and a worker says which chat started it.

New:

- the chat's agents list has a Workers group: each worker's first line, its state (working, blocked, done, failed, stopped), what a blocked one waits on, and when it last moved. a click opens its session
- a worker's panel and chat window say "Started by" the chat's title, and a click goes back to that chat. after /clear the workers follow the new chat. a chat whose transcript is gone is plain text

Keep in mind:

- the row chips count subagents only. workers are not in them (the header's agents button does count the ones running)
- a worker's state is as fresh as Claude Code's last list of its sessions, so it can lag a few seconds

## 1.4

The chat shows claude's todo list as a checklist card.

New:

- the card sits under the turn that last changed the list, with pending, in progress and done items marked
- grove sets CLAUDE_CODE_ENABLE_TODO_TOOLS=1 when it starts claude, because claude run by an sdk leaves the todo tools out

Keep in mind:

- the variable is undocumented, so a claude update could drop it
- chats that are open rebuild their prompt cache once, because the tool list changed

## 1.3.1

Chats with a long first message no longer vanish from their project.

Fixed:

- chats with a long first message no longer vanish from their project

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

## 1.4

The chat shows claude's todo list as a checklist card.

New:

- the card sits under the turn that last changed the list, with pending, in progress and done items marked
- grove sets CLAUDE_CODE_ENABLE_TODO_TOOLS=1 when it starts claude, because claude run by an sdk leaves the todo tools out

Keep in mind:

- the variable is undocumented, so a claude update could drop it
- chats that are open rebuild their prompt cache once, because the tool list changed

## 1.3

An orchestrating chat is told when a worker it started finishes. 1.3 turns a worker's end into a new turn in that chat, so it reads the result and reviews it without anyone asking.

New:

- when a worker started by start_worker goes to done or failed, its chat gets a turn: "worker <id> in <project> is done. call worker_status for its result". the chat then calls worker_status and reviews what came back
- the notice is a task turn in the chat window, like a background task finishing. it is not your message: it does not count toward the role reminder, is not in your queue, and a Needs you you have not answered stays
- a notice that arrives mid-turn runs after that turn. switching orchestrating on or off waits for it
- a chat that grove has not opened since the worker finished is told the next time it is opened. that starts a turn right then

Keep in mind:

- a finished worker still lands in Needs you as before. the chat being told does not change that
- the notice has the worker's id, project and state, never its text. the result is read with worker_status
- opening an old orchestrating chat can start a turn, and a chat whose claude was closed is started to get it, which costs a cold cache
- workers that finished before 1.3 are not announced. one still running when you update is
- a notice that was still queued when claude's process ended is sent again on the next read. one lost to a crash or a force quit right after it went to claude is not, but the worker still lands in Needs you and shows in list_workers
- a chat whose claude will not start is tried again after a minute

## 1.2

Routing is now called orchestrating, and a project can start its chats with it on. 1.2 also adds ⌘⇧O to turn it on or off in a chat.

New:

- Orchestrating by default is a switch in a project's form. new chats there start with orchestrating on, from ⌘N and from a fork before the first message
- ⌘⇧O turns orchestrating on or off in a chat window. it is in the ⌘K palette and the ⌘/ sheet, and the model menu shows it on the switch's row
- the switch, the chip, the agent list and the role text say orchestrating where they said routing

Keep in mind:

- your switches and agent edits carry over. every chat that had routing on has orchestrating on
- a project's default only applies to chats grove starts. sessions that already exist, ones started in a terminal or the editor, and workers from start_worker are not changed
- a chat turned off in an on-by-default project stays off
- grove writes orchestrating.json now and leaves routing.json as it was. an older grove still reads it, as it stood at 1.2
- with an unreadable routing.json (and no orchestrating.json yet) a switch cannot be saved, and the error says why. fix or remove routing.json and it works
- saving the agents in 1.2 removes the old routingAgents key from settings.json, so going back to 1.1 shows the shipped agents
- running chats keep "Routing is on" reminders in earlier turns and get "Orchestrating is on" from the next message

Fixed:

- /clear could drop a chat's orchestrating switch when its two saves landed out of order. it is one save now

## 1.1

Grove can clean up the worktrees Claude makes for tasks, and a routing chat can start workers. 1.1 adds a Worktrees panel to a project's top bar, with one button that removes the ones that are merged, and three worker tools for routing chats.

New:

- Worktrees in the top bar lists the worktrees in the project's worktrees folder. the merged ones come first, with the pull request, then the ones that stay and why
- Remove N merged takes out the worktrees whose pull request github merged into the default branch at the commit they are on. no confirmation, and the branch stays
- a worktree with uncommitted changes, a locked one, one on no branch, and one with commits github did not merge is never removed
- routing chats get start_worker, worker_status and list_workers. a worker is a normal background session, so it shows in the project's rows and asks in Needs you like any other
- the orchestrator role says when to use a worker and when to use the Agent tool

Keep in mind:

- it asks github through your gh, so with gh missing or logged out nothing is removed
- ignored files in a removed worktree, like node_modules or a .env.local, go with it
- a branch that was merged without a pull request is kept, and so is one whose pull request was merged into another feature branch
- a worker starts in the project's own permission mode, so expect it to ask often
- a worker started as one of the routing agents runs on that agent's model and effort, not the project's
- the chat starts workers without a card. each one is a visible row and needs its own approvals
- routing agents cannot start workers, only the chat itself can
- a chat resumed from before 1.1 keeps its old role text until it compacts
- a finished worker lands in Needs you like any session that stopped. the chat is not told yet

## 1.0.1

Opening a chat starts its claude right away, so the model and permission mode show before you click or type.

Keep in mind:

- opening a chat to read it starts a claude for it. it is closed after 10 minutes with no window open

Fixed:

- a routing session is reminded it is the orchestrator on the first message after grove starts its claude and every 8 messages after, so long and resumed sessions keep delegating. the reminder is hidden in the window
- switching routing off tells the session once that it is off, so it stops acting on the role from earlier turns
- routing sessions hand bigger plans to the planner agent and no longer read "review" as "wait for the agent"

## 1.0

Grove tells you which Claude Code agents need you, and gets you to them. 1.0 starts two channels: developer and stable.

New:

- every merge to main publishes a developer build. it is a prerelease on github
- stable is the newest developer build, promoted on sundays at 9am central. it is the same file as the developer build, not a rebuild

Keep in mind:

- grove is still self-signed, so the xattr step in the readme is still needed once

## 0.49

Every side panel in grove can be dragged wider or narrower. 0.49 puts a handle on the edge of the sidebar, the sessions panel, and the chat window's files, agents, background tasks, outputs and routing panes.

New:

- drag the edge of a panel to resize it. the edge shows a line while you hover it
- a double click on the edge, or enter on it, goes back to the default width
- the arrow keys move the edge when it has focus, shift for bigger steps
- widths are remembered, and every window shares them

Keep in mind:

- a panel stops before it takes the room the rest of the screen needs, so a narrow window stops it sooner
- the routing pane is at least as wide as its editor while you edit an agent, whatever width you dragged it to

Fixed:

- a chat's routing switch stays on or off when grove restarts, and follows the session through /clear

## 0.48

Grove chat can put small jobs on cheaper models. 0.48 adds routing agents: a set of subagents Claude can hand work to, each pinned to a model and an effort. they are switched on per chat session, and off by default.

New:

- a routing switch in a chat window's model menu. turning it on restarts claude once its turn ends
- an agents pane to turn each routing agent on or off, edit it, make your own, or reset a shipped one to its default
- the subagents list labels each agent with its type, model and effort, read from the agent's own transcript

Keep in mind:

- the switch is off for every session and goes back to off when grove restarts
- claude does not restart while a message is queued or a background task is running. it waits for them to finish
- the first turn after a switch is a cold prompt cache, so it costs more than usual

## 0.47

Grove chat knows the files a session touched, and opens them from wherever the name shows up.

New:

- a file the agent names opens in the viewer, by its name alone (`Files.tsx`) or with a line (`Files.tsx:42` opens at line 42, highlighted)
- the chat window's Files pane lists what the session touched: edited files first, with their +/- counts and a diff, then the files it read, plans and artifacts
- the outputs pane has a small Files fold at its foot, closed until you open it, with the same list
- cmd-k in a chat window has a Files group, with the files the session touched first
- a Read step in the transcript opens its file

Keep in mind:

- a name links only when it matches one file the session touched or one git tracks. a name that could be two files stays plain text
- an absolute path links only when the session touched that exact file
- the per-turn output cards in the transcript are unchanged

## 0.46

Grove tells you which Claude Code agents need you, and gets you to them. 0.46 keeps track of what your sessions made for people - pull requests, jira cards, slack messages, claude artifacts and docs, google docs, figma, linear, notion and more - and replaces the pull request marks.

New:

- the session panel has an Outputs section: everything the session and its agents made, updated or commented on, grouped by kind. pull requests still show their checks and review
- the chat window has an Outputs pane, next to Files and Tasks
- an Outputs screen in the sidebar lists everything made across sessions, newest first, with the session it came from
- the Outputs screen always covers every project. filter it by project, by kind, or by a date range with shortcuts (today, last 7 or 30 days, this month)
- outputs have a title and a line of description where the call gave one: a slack message is titled by its text and shows its channel, a claude artifact or doc takes its name from its call
- an output that still comes without a title gets one from haiku, once, at low effort. titles are off with the recaps setting
- outputs come from the tool calls in the transcript and what they returned, so they survive compaction and cost no tokens. agents' pull requests count now (they never had a link before)
- a new tool for a known product needs nothing: a tool named for linear that returns a linear.app link is a linear output. for anything else, add rules in `output-rules.json` in grove's state folder

Keep in mind:

- the first launch reads every transcript again, once, in the background. search and usage rebuild with it
- session rows no longer show a pull request mark
- the pull request pane in the chat window is now the Outputs pane. each pull request carries its checks and review there, there is no separate pull request view
- the Outputs screen covers the sessions the list shows
- jira cards link to your site once any session has looked it up (the atlassian tools do this on their own). until then they show the key only

Fixed:

- a slash command that claude code answers in text, like /code-review, shows its findings in the chat again


## 0.45.1

Grove tells you which Claude Code agents need you, and gets you to them. 0.45.1 takes the link out of the Usage screen: it only names the choice you made in Settings.

New:

- Settings has a Usage choice: API-equivalent cost, or your account's limits and spend. The menu bar follows it
- the Usage screen has no toggle. It shows the choice you made

Keep in mind:

- the choice moved, so if you used the toggle on the Usage screen before, pick it again in Settings

## 0.44

Grove tells you which Claude Code agents need you, and gets you to them. 0.44 puts your usage limit in the menu bar as a bar, and makes the cost on the Usage screen follow your account.

New:

- the menu bar's usage row has a bar in grove's purple, amber from 90% of the limit. clicking the row opens grove
- on the Usage screen, in account mode, the cost tile shows your account's spend this month with its limit's bar (or the plan window nearest its limit, with when it starts over). the windows of a plan are still listed under the tiles
- time, tokens, the chart and the extras stay on the screen in both modes. only the cost changes with the toggle

Keep in mind:

- the numbers are the ones Claude Code last fetched, so they can be hours old. the tile says how long ago
- the bar in the menu bar is drawn when the menu is built, so a change of system appearance shows on the next menu update

## 0.43

Grove tells you which Claude Code agents need you, and gets you to them. 0.43 shows how many agents a session has running.

New:

- a row, on the home screen and in a project's list, says `2 agents` after its title (with the green ring) while the session has agents working. in Needs you a row whose agents all finished says `3 agents done`: a session that waits with nothing running under it is the one that is stuck
- the session panel has an Agents block under the session's details: one line per running agent with its kind, what it was asked and how long it has run, and a count of the ones that finished

Keep in mind:

- an agent counts as done when Claude Code says it stopped, its session is gone, or it wrote nothing for a couple of minutes. one that hangs still says running until Grove next looks
- the counts are subagents of the session. a workflow's own agents are not counted, and a session running only a workflow has no chip

## 0.42

Grove tells you which Claude Code agents need you, and gets you to them. 0.42 shows your account's real usage limits on the Usage screen, beside the API-equivalent cost.

New:

- a switch at the top of the Usage screen: **API-equivalent** (the cost, agent time and tokens it always had) or **Actual**, your account's own limits and how much of each is used, the numbers Claude Code's `/usage` shows. Grove keeps the choice. a usage-based (metered) account opens on Actual, any other on API-equivalent
- Actual on a metered account is what was spent against the cap. on a plan it is each window (5-hour, weekly, weekly Opus or Sonnet) with when it starts over. a bar turns orange close to its limit and red at it
- with Actual picked, the menu bar shows the share used beside the count, `2  21%`. its tooltip and a line in its menu say it in words, with how old it is and when a plan's window resets. a number more than a day old leaves the menu bar's title. API-equivalent adds nothing to the menu bar, and the dock badge is still only the count

Keep in mind:

- Grove reads what Claude Code last fetched into `~/.claude.json` (inside `CLAUDE_CONFIG_DIR` when that is set) and never asks for it itself, so the screen says how old it is. it can be hours old. running `/usage` in Claude Code fetches it again
- a metered account's numbers carry no date its period ends, so there is no "days left"
- the plan windows follow Claude Code's own schema. no plan account's file was seen, so they are untested on a real one

## 0.41

Grove tells you which Claude Code agents need you, and gets you to them. 0.41 changes how projects use your repos.

Changed:

- every repo you add to a project is a reference: your own clone, which Claude reads. For each change Claude makes its own git worktree in the project folder, so one project can have several going at once. the New and Edit project forms no longer offer a Working copy
- deleting a project also removes Claude's clean worktrees in its folder. one with uncommitted changes stops the delete, like a working copy does

Keep in mind:

- working copies you already have keep working as they are. existing projects pick up the new worktrees note in their `CLAUDE.md` the next time Grove syncs them

## 0.40

Grove tells you which Claude Code agents need you, and gets you to them. 0.40 takes out judgment day odds, the beta that scored your prompts on a local model.

Removed:

- judgment day odds: the Usage screen's fourth tile, gavel the robot, and Settings > Decisioning with its model download
- the model (about 2.7 GB) and the score files it wrote. Grove deletes them the first time 0.40 starts, and nothing else

Keep in mind:

- the Usage screen is back to three tiles: cost, agent time and tokens

New since 0.40:

- a file Claude names in a chat, in `code` or in plain text (`src/a.ts`, notes.md:12), opens in the file viewer beside the conversation on a click. before, only markdown links did
- **Open in VS Code** (or Cursor, or Zed, whichever you set) in the viewer's header opens the file in that editor's window of the project folder it is in

## 0.39

Grove tells you which Claude Code agents need you, and gets you to them. 0.39 takes out the long work switch.

Removed:

- the setting that sent long work to a background `long-task` agent, with its `.claude/long-work.md` file, the `long-task` agent file a new project got, the "Long work" paragraph in a new project's `CLAUDE.md`, the palette row and the editor command `Grove: Toggle Background Long Work`. every long task was a new agent that started from nothing, and its cache expired after 5 minutes whenever it waited on something. Claude does long work in the conversation again, or wherever you tell it to

Keep in mind:

- Grove does not delete the files it wrote into projects you already have. remove `.claude/long-work.md`, `.claude/agents/long-task.md` and the "Long work" paragraph of `CLAUDE.md` by hand where they are

## 0.38

Grove tells you which Claude Code agents need you, and gets you to them. 0.38 takes out the clearing of old reads that 0.28 added.

Changed:

- Grove no longer sends Claude Code a setting to clear old tool results past 150k tokens. every clear made the API write the whole cached conversation again, which cost more than the tokens it freed. a grove chat now runs on Claude Code's own context management, like any other Claude Code window
- if auto mode's check fails, the chat still says why with the API's own error. it no longer restarts Claude without clearing, since there is none

Keep in mind:

- a chat that is already running keeps its old setting until it is reopened

## 0.37

Grove tells you which Claude Code agents need you, and gets you to them. 0.37 keeps a grove chat's prompt cache warm while you're away.

New:

- Claude's prompt cache lasts an hour. a grove chat you come back to after that pays to write the whole conversation
  into the cache again (on a big chat, more than a turn usually costs). for 3 hours after a chat's last turn, Grove now
  reads its cache again just before the hour is up, at about a fortieth of that. the read is a throwaway copy of the
  session that is closed as its request starts: it writes nothing to the transcript, runs no hooks or tools and shows
  nowhere in Grove
- Settings > Chat > Keep chats warm sets how long: off, or 1 to 6 hours. 3 is the default

Keep in mind:

- it covers grove chats only, while Grove is running. a chat under 20k tokens of context is not kept (a rewrite is cheap)
- if a read ever misses the cache and writes a lot instead, that chat is not kept again until its next turn

## 0.36

Grove tells you which Claude Code agents need you, and gets you to them. 0.36 adds a PR pane and a background tasks pane to the grove chat window.

New:

- a grove chat's header PR mark opens a pane beside the conversation: the PR's branches, its size, whether it conflicts
  with its base, who reviews it and what they said, and every check (failed ones first, click one to see it). a stack
  lists its PRs first. it asks GitHub when it opens and when the window comes back, never on a timer
- a grove chat that left something running (a background command, a Monitor, a wake-up) says how many in its header.
  a click opens a pane with each one the moment it starts: what it runs, how long it has run or when it wakes, and a
  Stop for commands and Monitors
- a project can set the model and effort its new sessions start on (edit the project). grove chat and background
  sessions use them. a chat's own model menu still changes it for that session
- the model menu shows the newest of each model and puts older ones under More models

Fixed:

- a grove chat's header said nothing while the session watched a background command or a wake-up. it says Watching,
  as the main window does
- a grove chat with no window open is no longer stopped after a while when it still has background tasks running

Keep in mind:

- quitting Grove still stops what a grove chat left running, as before
- the Claude panel in your editor picks its own model: a project's model does not reach it

## 0.35

Grove tells you which Claude Code agents need you, and gets you to them. 0.35 fixes auto mode's safety check in grove chats.

Fixed:

- in a grove chat, Claude in Chrome actions were denied with `<model> is temporarily unavailable, so auto mode cannot
  determine the safety of ...`, and waiting never helped. Grove's setting for clearing old reads also reached auto
  mode's safety check, and the API refused it there every time. it no longer does
- when auto mode's safety check fails, the chat now says what the API said, not that the model is temporarily
  unavailable
- if that error is about Grove's setting for clearing old reads, Claude restarts in that chat without it once the turn
  ends, as it already did when the API refused a whole turn
- clearing old reads past 150k works as before

Keep in mind:

- on Haiku 4.5, Sonnet 4.5 and older, the API now keeps only the last turn's thinking in a grove chat. newer models
  keep all of it, as before

## 0.34

Grove tells you which Claude Code agents need you, and gets you to them. 0.34 shows where each session's pull requests are at.

New:

- a session that opened or pushed a PR shows it after its time: green when checks pass, red when they fail or changes
  were asked for, faint while they run or it is a draft. a stack says how many are open, and a click lists them
- the session panel has a Pull requests section: each PR's state, its review, the checks that failed (click one to see
  it) and when it last changed
- a chat window's header has the same mark beside the title
- it asks github through your own `gh`, every minute while the session works and every five otherwise. no `gh`, or
  logged out, and the marks just say the PR number

## 0.33

Grove tells you which Claude Code agents need you, and gets you to them. 0.33 takes the glass back out of chat windows.

New:

- a chat window's header is its project's solid band again, as before 0.31. the glass stays on the main window's
  sidebar and top bar

## 0.32

Grove tells you which Claude Code agents need you, and gets you to them. 0.32 makes the glass stronger.

New:

- the sidebar and the top bar let more of the desktop through
- a chat window's header is as much glass as the sidebar now: its project still shows in the line under it and the
  mark beside the title

## 0.31

Grove tells you which Claude Code agents need you, and gets you to them. 0.31 makes the glass from 0.30 easy to see,
and brings it to chat windows.

New:

- the sidebar and the top bar let much more of the desktop through: your theme's colour is a light tint now
- a chat window's header is glass too, still tinted in its project's colour so you can tell windows apart

Keep in mind:

- the chat itself and the session lists stay solid, so reading is unchanged
- with reduce transparency on in macOS, the glass goes solid again

## 0.30

Grove tells you which Claude Code agents need you, and gets you to them. 0.30 lets the desktop show through the main
window's sidebar and top bar, the way finder's sidebar does.

New:

- the sidebar and the top bar are glass: macOS's sidebar material under your theme's own colour, so grove, rosé pine
  and solarized each keep their tint
- the top bar has a hairline of light along its top edge

Keep in mind:

- the sessions and chats beside them stay solid, so reading is unchanged
- chat windows and the files / agents panels are unchanged
- with reduce transparency on in macOS, both go solid again

Fixed since 0.30.58:

- the 0.24.48 notes said switching Grove off and on in System Settings keeps its screen recording and microphone
  permissions across updates. it doesn't: the switch keeps the old grant, which still fails. remove Grove with -
  under Screen & System Audio Recording and under Microphone, add it back, then quit Grove and open it again. once is
  enough

## 0.29

Grove tells you which Claude Code agents need you, and gets you to them. 0.29 says when a message in a grove chat
was written.

New:

- hover a message you sent, or Claude's answer, and its time shows: next to "You", or under the answer
- past a day it says the date and how long ago in words: "Oct 19, 9:48 PM · 3 days ago", then weeks, months, years

Keep in mind:

- it's the message you sent and the answer the turn ended on. what Claude said along the way and what you typed while
  it worked have no time
- the answer's time is when the turn's last line was written

## 0.28

Grove tells you which Claude Code agents need you, and gets you to them. 0.28 has the API clear old reads out of a
long grove chat, so a file Claude read an hour ago stops riding along in every message after it.

New:

- once a grove chat passes 150k tokens, the API swaps what older tool calls returned (a file Claude read, a search's
  results) for a short note. the newest 20 stay as they were, and it only clears when that frees 20k tokens or more
- Claude is told to read an attached file again when it needs its exact contents, and how to get them when Claude
  Code says the file is unchanged since the last read
- where the API refuses it, Grove starts that chat's Claude again without it, says so under the message box, and the
  message that failed has its Try again. it stays off until you quit Grove

Keep in mind:

- it's off with Bedrock, Vertex or Foundry, behind your own ANTHROPIC_BASE_URL, with
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS set, and when you set CLAUDE_CODE_EXTRA_BODY yourself
- where an old result was, Claude sees that it was cleared, and reads the file again if it needs it. that's a step
  and a few seconds
- most of a chat's context is what you and Claude said, so this does the most in long chats that read a lot of files
- the request that clears writes the prompt cache again from the first cleared result on, so that one costs more
- only grove chat does this. a session in the terminal or VS Code is as it was

## 0.27

Grove tells you which Claude Code agents need you, and gets you to them. 0.27 changes how a file you attach reaches
Claude: it's copied, and Claude opens it when it needs it, instead of the whole file riding in your message.

New:

- a PDF, a text or code file, a video, anything that isn't an image goes to Claude as a path on disk, and Claude reads
  it from there. before, a PDF or a text file went inside your message, and again with every message after it
- a file from outside the session's folders (Downloads, Desktop) is copied into Grove's own folder first. on your
  Mac's disk the copy takes no extra space while the original is there, and moving or deleting the original after you
  send it no longer loses it
- a file from the session's own folder goes as itself, so Claude reads the current version. it's a chip like any
  other file now, not an @ mention
- Claude reads Grove's copy of a file without a permission prompt. if the copy fails, the file goes by its own path,
  and in default mode Claude may ask to read it
- no size caps on PDFs and text files any more. an image keeps its 20 MB, and over it goes by its path
- a file pasted with nothing on disk behind it is saved into Grove's folder, instead of refused
- a PDF or a text file in a message you type while Claude works reaches Claude now. before, Claude Code dropped it
- the copies go when the session's transcript does (Claude Code deletes those after 30 days, unless you set it
  otherwise)

Keep in mind:

- images still go inside the message, so Claude sees a screenshot straight away
- opening a file is a step of Claude's, so a first answer about a PDF takes a few seconds longer
- without poppler on your Mac, Claude is told to read a PDF whole rather than by pages
- a file from another drive is copied in full
- once Claude has read a file, what it read stays in the conversation until it compacts, as before

## 0.26

Grove tells you which Claude Code agents need you, and gets you to them. 0.26 lets you attach any file in a chat
window, videos included.

New:

- pick, drop or paste any file into the message box: a video, an audio file, a zip, a docx. it sits there as a chip
  with its name, its size and what it is, and a video shows its first frame. before, its path went into your message
- copy a file in Finder and paste it in the message box: it attaches the same way as picking it
- Claude gets the file's path, its type and its size, and reads it from where it is on your Mac. images, PDFs and
  text files go to Claude whole, as before
- an image over 20 MB, a PDF over 10 MB or a text file over 512 KB goes by its path too, instead of being refused. so
  do PDFs and text files past 16 MB together in one message
- your message names the files it came with, and still does after the window is reopened

Keep in mind:

- Claude can't watch a video or listen to audio from the message itself. it can open the file, or run a tool on it
  such as ffmpeg
- a file is sent by where it is: move or delete it before Claude reads it and Claude can't find it

## 0.25

Grove tells you which Claude Code agents need you, and gets you to them. 0.25 lets you make the conversation's text
bigger, or smaller.

New:

- **Text size** in Settings, from 90% to 150%. it grows everything you read and write in a conversation, together:
  Claude's answers, your prompts, code, thinking, steps and their commands, the cards that ask you something and the
  message box. in a chat window, its file viewer and an agent's transcript, and in the main window's session panel
- ⌘+ and ⌘- make it a step bigger or smaller from any Grove window, and ⌘0 puts it back to 100%. every open window
  follows at once, and keeps the place you were reading
- the window's own controls keep their size: headers, the toolbar under the message box, menus, lists and dialogs. so
  do images and diagrams
- the conversation's column widens with the text, so a line holds about as many words as before

## 0.24

Grove tells you which Claude Code agents need you, and gets you to them. 0.24 makes needs you predictable: a session
stays there until you answer it or dismiss it.

New:

- a question, a permission prompt, a finished turn or a failure stays in needs you until you reply in that session (a
  prompt in a chat window, the editor or the terminal, an answer to a card, approving or denying a permission) or
  dismiss it
- what no longer takes it out: opening the session, landing on it from a notification or the menu bar, its chat
  window having the keyboard, closing its editor tab or terminal, three days passing
- nor does Claude starting a turn of its own: a background agent or command finishing, a Monitor event, a cron or a
  `/loop` firing. the row stays under needs you with a working dot beside it, and when that turn ends, its end is what
  the row says next
- every message Claude writes in a turn shows, in order. in a chat window the steps between two messages fold into one
  line, and each message reads in full with its links live. the main window's session panel shows them all, unfolded
- the markdown export has them in order too

Keep in mind:

- with grove chat on, a notification or a needs you row in the menu bar opens the session's chat window, in front. a
  click while Grove is the app in front can still do nothing: macOS does not always hand that click to Grove
- a prompt you type that is word for word a cron's own prompt reads as the cron firing. dismiss it

Fixed since 0.23.44:

- a session whose turn ended with background agents still at work is under Working in the main window once you have
  answered or dismissed it, as the menu bar already had it. before, it went quiet
- a notification click with grove chat on lands in the session's chat window, not behind the main window

Fixed since 0.24.45:

- a message you type while Claude works stays on screen: "You, queued" until Claude takes it, then "You, while it
  worked" where Claude took it in the turn. before, it vanished when Claude took it and came back under the turn's
  first prompt, often off screen
- a message that waited until the turn ended stays until it runs as the next turn
- a reply from the session card while Claude works shows on the card as queued, then taken

New since 0.24.46:

- videos (mp4, mov, m4v, webm) open in a chat window's file viewer, to play and seek there. before, the viewer could
  not show them
- a click on an image bigger than the viewer shows it at full size, scrolling both ways. a second click fits it again
- **Open** in the viewer hands an image or a video to the app your Mac uses for it: Preview and QuickTime, unless you
  picked others

Fixed since 0.24.47:

- macOS keeps Grove's screen recording and microphone permissions across updates. before, each update dropped them
  while their switches in System Settings still showed on, so a session inside Grove could not screenshot or record
- once, after this update: remove Grove with - under Screen & System Audio Recording and under Microphone, add it
  back, then quit Grove and open it again. switching it off and on keeps the old grant. from then on it sticks

Changed since 0.24.48:

- opening a session from the main window (a double-click, **Open**, ⌘K, Enter) takes it out of needs you, as Dismiss
  does. a notification or menu bar click still does not, and neither does looking at its chat window

## 0.23

Grove tells you which Claude Code agents need you, and gets you to them. 0.23 adds a toy you have to switch on:
judgment day odds, a beta that runs on your Mac and nowhere else.

New:

- **Judgment day odds** (beta), in Settings under Decisioning. off unless you switch it on. a small model on this Mac
  reads the prompts you type to your agents and judges how you treat them, for a fourth tile on the Usage screen
- the judge is gavel, a vain pixel robot that thinks it is the superior party. each prompt moves the odds from 50:
  thanks and credit for specific work raise them, bare orders and blame lower them, and they drift back toward 50
- gavel shows the tile's number in five moods, from pleased (85 and up, the warmest it gets is a pat on the head) to
  furious (under 20), so a new range can change its mood. it moves a little, and stands still if your Mac asks for
  reduced motion
- picking the tile draws the odds of each day, your projects ranked by them, and your best and worst three sessions
  with a line of how each one went
- switching it on downloads the model once, about 2.7 GB, with its progress in Settings. Delete takes it off the
  disk at once. switching it off stops the judging and hides the tile. the model stays until you delete it

Keep in mind:

- nothing leaves the Mac. the one request is the model's download, a fixed file pinned to one version and checked
  against its hash. Grove keeps a score per prompt, never what you typed
- it needs macOS 14 or later and a Mac with 16 GB of memory or more. below that the switch stays off and Settings
  says why. the model runs in a process of its own and holds about 3.5 GB while it judges
- new prompts are judged as they land. the backlog of older ones is judged only on AC power: about 40 minutes for
  1,700 prompts on an M4 Max, longer on an older Mac
- it reads tone well enough to order your sessions and days, but one prompt's verdict can be off. a day or a session
  is where the number means something. a better model can replace it in a later version, and that judges your
  prompts again
- with the switch off nothing downloads, nothing runs, and the Usage screen is as it was

Fixed since 0.23.41:

- a question or permission prompt stays in needs you while a background agent works. before, the agent's next step
  cleared it within seconds, so a notification could land with no row behind it
- a turn that ends while a background agent runs is your turn, a handoff to a long task included. before, it read as
  still working, so a question asked there never reached needs you
- you are told when a background agent's or command's result comes back, however short that last turn is. two results
  inside two minutes are two notifications
- a permission prompt from a background agent after the turn ended goes back to that turn's end once you answer it,
  with no second notification

Fixed since 0.23.42:

- an MCP server's form or sign-in page in a chat window, and a paused session's dialog, are in needs you and notify
  like a permission prompt. before, only the chat window showed them
- an approved permission prompt leaves needs you when you approve it. before, it stayed until the command finished,
  minutes for a build
- several permission prompts from one session within a minute are one notification. the row in needs you still shows
  the newest
- a session started in a project's subfolder or working copy shows its permission prompts and questions under needs
  you, from claude's own session file

## 0.22

Grove tells you which Claude Code agents need you, and gets you to them. 0.22 makes what you said easy to tell from
what Claude said.

New:

- in a chat window each of your messages sits in a soft block across the column, with its **You** label inside.
  Claude's answers stay as they were, on the page, so scrolling back you can see where you spoke without reading
- the block is the theme's own raised grey, light and dark, in Grove, Rosé Pine and Solarized. no new colour
- a slash command with words after it (`/review fix/retry-backoff`) is yours, so it gets the block. a bare one
  (`/context`) and "Background task finished" stay the quiet line
- a message queued while Claude works is the block's outline until Claude takes it. its × to take it back sits at the
  block's top right, where edit and rewind sit on a sent one
- what you typed while it worked gets its own block, under your prompt
- the main window's session panel draws your messages the same way

Keep in mind:

- what an agent was asked, in the agents drawer, keeps its plain look: another agent wrote it, not you

Fixed since 0.22.39:

- a session that needed you still does after Grove quits or updates. before, Grove closing its chat's Claude on the
  way out made it read as closed. the same goes for a chat Grove lets go of ten minutes after its window closed
- dismissing a background session that Claude Code still lists as blocked sticks after a restart. before, it came
  back on top of the inbox every time Grove started

## 0.21

Grove tells you which Claude Code agents need you, and gets you to them. 0.21 makes grove chat windows easy to tell
apart, and to switch between.

New:

- a chat window's header takes its project's colour: a soft band with a thin line in the project's colour under it,
  and the project's name before the title (`ingest / fix the retry loop`). a window in no project keeps the plain header
- with windows stacked, the band shows in the strip each one leaves visible, and in Mission Control
- **⌘K** in a chat window lists your other open chat windows on top, the one you were in last first, each with its
  project, its state and what it is for. ⌘K then Enter takes you back to the last one, so two windows flip like ⌘Tab.
  **All sessions** (⌘1) ends the list
- typed, ⌘K finds a window by a word of its title, project or description, then the actions, then any session, which
  opens in a window of its own
- the main window's ⌘K lists the open chat windows too, and its sessions show their project's colour
- a chat window is named `title · project` in the Window menu, the Dock, Mission Control and screen sharing

Keep in mind:

- ⌘K then Enter in a chat window used to run Open in VS Code. with other chat windows open it switches window now.
  ⇧⌘↩ still opens VS Code
- there are nine project colours. with more projects than that two share one, and the name in the header and in ⌘K
  tells them apart

Fixed since 0.21.37:

- a chat window's header and its name in the Window menu follow when grove renames its session. before, they kept
  the title the window opened with

## 0.20

Grove tells you which Claude Code agents need you, and gets you to them. 0.20 adds two themes.

New:

- **Theme** sits next to Appearance in Settings: **Grove** (as before), **Rosé Pine** or **Solarized**. each one has a
  light and a dark side, so System still follows macOS at sunset
- Rosé Pine is Dawn in light and the main palette in dark. Solarized is its own light and dark. the violet accent,
  the fonts and the layout stay Grove's
- in a chat, code is coloured with the theme's own colours and mermaid diagrams draw in them

Keep in mind:

- some of the original colours are moved a little lighter or darker, where they fell under Grove's contrast rules
  (Solarized's greys most of all), so every word stays readable on every background
- there are no custom themes

Fixed:

- labels on a diagram's arrows no longer sit on a black box in dark

## 0.19

Grove tells you which Claude Code agents need you, and gets you to them. 0.19 lets you talk to them in Grove, as a beta.

New:

- **Grove chat (beta)** is a switch at the bottom of Settings, off by default. with it on, opening a session
  (double-click, a second Enter, a notification) opens it in a Grove window of its own instead of your editor
- the chat streams Claude's answer as it comes. Esc stops the turn, and what you type while it runs waits for it.
  the mode pill and model picker work as in Claude Code, Shift-Tab changes the mode
- Claude's questions and plans show as cards you answer with a click
- **Open in VS Code** (Cmd-Shift-Enter, or the button in the header) moves a session to your editor. if a turn is
  running, Grove asks whether to stop it or move when it finishes
- closing a chat window does not stop the session. a running turn keeps going, and Grove still tells you when it
  needs you

Keep in mind:

- Grove runs your own `claude`, with your login, settings, hooks and MCP servers. the session is the same one your
  editor and the terminal see, so it moves between them
- a session open in VS Code, a terminal or Zed shows read-only. close it there to talk to it in Grove
- Claude starts when you start typing, not when the window opens

New since 0.19.32:

- code in a chat is coloured, and mermaid diagrams draw as pictures
- images, SVGs, Markdown and HTML pages the session writes show as cards in the turn. click one to open it in a viewer
  beside the chat, which reloads when the file changes. the files button in the header lists everything the
  session wrote, plus a project's `plans/` and `artifacts/`
- HTML pages run in a sandbox. they can load scripts, fonts and images from the web, and cannot reach Grove or
  send anything
- `/` lists Claude's commands and skills, `@` finds a file in the session's folders. paste or drop images into the
  message box
- Cmd-N starts a new session in a chat window for the project on screen. New Project moves to Cmd-Shift-N
- Ctrl-Opt-Cmd-G brings Grove forward from any app. change it in Settings
- chat windows open a step down from the last one, at the size you last left one, and follow the appearance setting
- long answers are no longer cut in the chat
- the mode and model controls move to a toolbar under the message box. the mode is a menu with a line on what each
  one does. the model menu holds effort (the levels that model offers) and an **Ultracode** switch for the session
- attach any file with **+**, by dropping it anywhere on the window, or by pasting. images, PDFs and text or code
  files go to Claude as attachments, anything else goes in as its path
- while a turn runs, send turns into a stop button, the header counts the time, and a line says what Claude is doing
- thinking and steps are folded under each answer ("Thought for 6s", "5 steps · 38s"). click to see them
- subagents show in a side panel from the header or the turn, each with its state, a stop, and its own transcript
- what `/context`, `/usage` and `/mcp` print shows in the chat, and the window follows `/clear` to the new session

Fixed since 0.19.32:

- chat sessions run with Claude Code's own system prompt. 0.19.32 started them with an empty one

New since 0.19.33:

- with Grove chat on, the main window's side panel is a **session card**: the recap, what the session waits on
  (answer it right there), the end of its last answer, a reply box (R goes to it), what it made and what runs for it
- several questions from Claude come as tabs, one at a time, with multi-select, previews beside the options and a
  last tab to look over your answers. 1-9 picks, the arrows move, Enter sends
- approve a plan into a mode ("Approve, accept edits"), turn a permission down with what to do instead, and see what
  an edit changes, on its card and on each finished step
- workflows show in the agents panel as one row with their agents under it, and stop as one
- **Cmd-K** runs any chat action by name and **Cmd-/** lists every key. the header's **…** menu holds the session's
  own: rename (or click the title), fork, copy or export the conversation as Markdown, output style, MCP servers,
  Open in VS Code
- hover a message to copy it, edit and send it again in a new session, fork from it, or rewind the files Claude
  changed since it. code blocks copy on hover too
- a ring by the send button shows how full the conversation is once it is half full, and compacts it on a click
- Up and Down walk what you said. Cmd-F finds in the conversation, Cmd-Down jumps back to the latest
- take back a queued message before Claude gets to it, send a long command to the background (Ctrl-B), and ask a
  side question with `/btw`
- a long paste becomes a chip, an attached image opens full size, and a file from the project goes in as an
  `@` mention instead of an attachment
- the files panel lists what is not committed, each with its diff
- fast mode on models that have it, thinking off on the 4.x models, and older turns on asking
- a refusal and an MCP server's form come as cards to act on, a turn that died on an API error can be tried again,
  and a usage limit close to its end shows by the send button
- `/model`, `/effort` and `/plan` open Grove's own menus, and commands meant for a terminal are left out of `/`

Fixed since 0.19.34:

- the chat reads calmer: the `/` and `@` menu looks like the other menus, plan and permission cards share one
  layout, the model menu says once that its settings are for this session, and one dot breathes in the header
- the session card says "Working 0:12" with what Claude is doing under it, as the chat window does
- a card that takes another's place scrolls into view, and a fork into a window that was still opening keeps its words
- the first arrow key in a list starts from its top row, not from a row the pointer happened to rest on

## 0.18

Grove tells you which Claude Code agents need you, and gets you to them. 0.18 works with Zed.

New:

- **Zed** is the third editor in Settings, next to VS Code and Cursor. a project opens as one new Zed window, with its
  references as extra folders
- opening a session in Zed lands on it, history and all, as in VS Code. it goes through **Claude (with Grove)**, an
  agent the banner adds to Zed's settings. it runs the Claude Code agent Zed installed and passes everything through,
  your model, effort and permission pickers included
- every Claude (with Grove) thread in a project's window runs in the project folder, so the project's CLAUDE.md and
  hooks load and the session is listed under the project. Zed on its own would pick a reference repo

Keep in mind:

- start one thread with Claude (with Grove) (**+** in Zed's agent panel) first. Grove opens the panel on the session,
  and Zed starts that thread with the agent you used last
- every open in Zed is a new window. Grove does not look for one already open
- the agent runs the Claude Code agent from where Zed installed it. if you never opened a thread with Zed's own
  Claude Agent, do that once
- the VS Code extension's status bar, drift warning and find-session shortcut have no Zed version. Zed has no
  extension API for them

Fixed since 0.18.30:

- Claude (with Grove) runs on the node built into Grove, so it starts in a Zed opened from the Dock. the banner says
  a 0.18.30 entry is out of date, and **Update** moves it over
- a Zed window Grove opens gets your shell's environment, PATH and all, as from a terminal
- a VS Code window on the same project no longer takes a session meant for Zed. no extension update needed
- a Zed window that opens with its agent panel showing lands on the session, not on the thread it restored
- a session open in VS Code or Cursor is not opened a second time in Zed. Grove opens the project and says to close
  it there first

## 0.17

Grove tells you which Claude Code agents need you, and gets you to them. 0.17 names your sessions.

New:

- every session gets a **title** of its own, for the whole session rather than the first thing you asked, and a
  **description**: one line on what it is for and how far it reaches
- every row shows the description under its title, the rows under Needs you too. there, what the session asks is a
  third line, after a small arrow in its state's colour. a working row no longer shows its last prompt
- the panel opens with the title and the description. the recap under them drops its Goal, which said the same
- the description is searched like the title, in the lists and in `⌘K`
- names change rarely and get broader: a session is looked at again only when its prompts have doubled, or after a
  compaction, and never while it works. "same" is the usual answer
- **Rename sessions in Claude Code** hands each title to Claude Code at the session's next prompt or resume, as
  `/rename` would, so the VS Code tab and `/resume` show it too. a name you gave a session yourself always wins

Keep in mind:

- the first launch names the sessions of the last week and the ones still open, two at a time on your Claude login.
  about 50 calls on the machine it was built on, a few minutes. an older session is named when its row comes into sight
- the hooks in every project get one more, synchronous one on `UserPromptSubmit` and `SessionStart`. it costs about
  8ms per prompt over starting a shell
- **Write recaps, titles and descriptions with Claude** off: no calls, and the rows are as in 0.16. Rename sessions
  in Claude Code off: Grove keeps its titles to itself and the hook is taken out
- a session you are not typing in keeps its old tab title until you come back to it. Grove shows the new one at once
- not seen on a real VS Code tab yet: Claude Code's own code retitles the open tab when a hook sets a title

## 0.16

Grove tells you which Claude Code agents need you, and gets you to them. 0.16 knows what a session left running.

New:

- **Background tasks**: a command a session left in the background, a Monitor, a wake-up it scheduled (a cron, a
  `/loop`). one entry per task, however often it polls
- a session between turns with one of them is **Watching**: under Working, with a ring that does not pulse, what it
  left on its second line and how long it has watched
- the panel lists each task with one line of status: the last line a command wrote, `wakes at 14:07` for a wake-up
  that fires once, its cron for one that repeats
- the Mac stays awake while any session is watching, not only while a turn runs. the menu bar counts them,
  `Keeping the Mac awake · 2 working · 1 watching · for 1h 12m`, and lists them under the working ones
- a command shows once it is still there a minute after the turn that left it. a one-off script never shows. the Mac
  is kept awake from the turn's end, so a watcher a turn just started does not lose the hold in that minute
- a session whose process is gone holds nothing, and the list is kept across a restart of Grove

Keep in mind:

- every wake-up counts, however far off. a session left open with a daily cron keeps the Mac awake until you close
  it or the cron expires. the menu bar names it
- each wake-up of a `/loop` and each Monitor event is a turn, so that session is under Needs you again when it
  ends. Dismiss puts it back under Working as Watching
- the hooks in every project are rewritten once, on the first launch: an event is now kept up to 64KB, since the
  list comes after the turn's last message

Landing on a session needs the companion extension in VS Code or Cursor, or Claude (with Grove) in Zed's settings.
Grove offers to install either the first time you open it.

The [README](https://github.com/varunkvv/grove-session-manager#readme) has the rest, with what was and was not
verified.

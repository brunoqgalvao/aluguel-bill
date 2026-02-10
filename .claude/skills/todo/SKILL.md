---
name: todo
description: Manage the project TODO list. Use when the user or agent wants to view, claim, update, review, or complete tasks. Coordinates multi-agent work via file-based locking.
---

# Project TODO Skill

You manage the project's task list at `TODO.md` in the repo root. This file is the **single source of truth** for what needs doing, who's doing it, and what's done.

## TODO File Location

**Always**: `<project-root>/TODO.md`

For this project: `/Users/brunogalvao/claude-projects/carcap-manual/TODO.md`

## Status Format

Tasks use checkbox syntax with agent IDs for coordination:

| Syntax | Status | Meaning |
|--------|--------|---------|
| `- [ ]` | **Open** | Available for any agent to pick up |
| `- [~AGENT_NAME]` | **Blocked** | Agent is actively working on it. No one else touches it. |
| `- [?AGENT_NAME]` | **Review** | Agent finished. Needs human review before marking done. |
| `- [x]` | **Done** | Reviewed and approved. Ship it. |

`AGENT_NAME` is a short identifier: `claude`, `coder`, `agent-1`, etc. If you're the only agent, use `claude`.

## Commands

### `/todo` or `/todo list`
Read and display the current TODO.md contents. Show a summary:
- Total tasks, open, blocked, in review, done
- Group by section
- Highlight anything blocked or in review

### `/todo pick <task description or number>`
Claim a task. Steps:
1. Read TODO.md
2. Find the matching `- [ ]` task
3. Change it to `- [~claude]` (or your agent name)
4. Write the file back
5. Confirm: "Picked up: <task>. Working on it."

**Rules:**
- Only pick `- [ ]` (open) tasks
- Never steal a `- [~AGENT]` task from another agent
- Pick ONE task at a time unless explicitly told to batch

### `/todo done <task description or number>`
Mark your task for review. Steps:
1. Read TODO.md
2. Find your `- [~claude]` task
3. Change it to `- [?claude]`
4. Write the file back
5. Confirm: "Done: <task>. Ready for review."

**Rules:**
- Only mark YOUR tasks (matching your agent name)
- Always move to `[?]` (review), NEVER directly to `[x]` — humans approve

### `/todo approve <task description or number>`
Human approves a reviewed task. Steps:
1. Read TODO.md
2. Find the `- [?AGENT]` task
3. Change it to `- [x]`
4. Write the file back
5. Confirm: "Approved: <task>"

### `/todo reject <task description or number>`
Human rejects a reviewed task, sends it back. Steps:
1. Read TODO.md
2. Find the `- [?AGENT]` task
3. Change it back to `- [ ]`
4. Write the file back
5. Confirm: "Rejected: <task>. Back in the pool."

### `/todo add <section> <task description>`
Add a new task. Steps:
1. Read TODO.md
2. Find the matching section header (fuzzy match is fine)
3. Append `- [ ] <task description>` at the end of that section
4. Write the file back
5. Confirm: "Added: <task> to section <section>"

### `/todo drop <task description or number>`
Unblock a task you were working on (put it back). Steps:
1. Read TODO.md
2. Find your `- [~claude]` task
3. Change it back to `- [ ]`
4. Write the file back
5. Confirm: "Dropped: <task>. Back in the pool."

## Multi-Agent Coordination Protocol

This is how multiple Claude Code agents (or any agents) work together on the same repo without stepping on each other:

### The Rules

1. **Read before you write.** Always read TODO.md fresh before modifying it. Another agent may have changed it.

2. **One task, one agent.** If a task is `[~AGENT]`, it's taken. Period. Don't touch it, don't duplicate the work.

3. **Atomic edits.** When updating TODO.md, read → find → edit → write in one go. Minimize time between read and write.

4. **Announce yourself.** When picking a task, your agent name goes in the brackets. This is your lock.

5. **Don't hoard.** Pick a task, finish it, put it in review. Then pick the next one. No claiming 5 tasks at once.

6. **Review is a gate.** `[?]` means "I think I'm done, human please verify." Only a human (or explicitly designated reviewer agent) moves `[?]` → `[x]`.

7. **Conflicts happen.** If two agents somehow claim the same task, the first one to write wins. The second agent should back off and pick something else.

### Agent Workflow

```
1. /todo              → See what's available
2. /todo pick <task>  → Claim it ([ ] → [~claude])
3. ... do the work ...
4. /todo done <task>  → Submit for review ([~claude] → [?claude])
5. Human reviews      → Approve ([?claude] → [x]) or Reject ([?claude] → [ ])
6. /todo              → Pick next task
```

### Parallel Agents Example

```
Agent-1: /todo pick "Set up Neon Postgres"     → [~agent-1]
Agent-2: /todo pick "Scaffold real frontend"     → [~agent-2]
Agent-3: /todo list                              → Sees both blocked, picks something else
... both work independently ...
Agent-1: /todo done "Set up Neon Postgres"      → [?agent-1]
Agent-2: /todo done "Scaffold real frontend"     → [?agent-2]
Human:   /todo approve "Set up Neon Postgres"   → [x]
Human:   /todo reject "Scaffold real frontend"   → [ ] (back to pool)
```

## Task Matching

When the user references a task, match flexibly:
- By number: count tasks top-to-bottom across all sections (1-indexed)
- By partial text: fuzzy match against task descriptions
- By section + keyword: "infrastructure db" → finds DB task in Infrastructure section

If ambiguous, list the candidates and ask which one.

## Display Format

When showing the TODO list, use a clean summary format:

```
## CarCap TODO - Status

📊 Total: 28 | Open: 22 | Working: 2 | Review: 1 | Done: 3

### 1. Core Infrastructure (1/4 done)
  ✅ Set up Neon Postgres database
  🔨 [claude] Run Drizzle migrations
  ⬜ Add proper error handling for missing DB
  ⬜ Configure environment variables

### 2. WhatsApp Integration (0/5 done)
  ⬜ Research WhatsApp Business API
  ...
```

Icons:
- ⬜ Open
- 🔨 Blocked (working)
- 👀 Review
- ✅ Done

# Adapter contract

An adapter is a named local executable. Configure it in the operator’s `config.json`. The host spawns the executable with a literal argument array and the member’s assigned workspace as its working directory. The planner selects from those names. Shell expansion and workspace-provided command configuration are unnecessary.

## Transports

- **acp** runs an ACP v1 stdio server. Pod opens a session, reads model choices, prompts by session ID, listens for text and tool activity, and sends the human-selected permission response. Filesystem and terminal client capabilities are omitted. An ACP server that requires the client to implement these capabilities needs a different adapter.
- **pi-rpc** runs Pi in RPC mode. Each member owns one process. The final assistant message and the session-level settled event determine the result. Extension input and tool activity appear on the board.
- **text** runs one process per turn. The process reads a UTF-8 prompt through stdin and writes a reply to stdout. A nonzero exit pauses the member and displays the stderr diagnostic. An optional `modelFlag` passes a selected model as a separate argument. Text agents receive the brief, roster, addressed messages, recent board context and a bounded history of their replies on each turn.

A text reply or an accumulated ACP text response can contain up to 1,000,000 UTF-16 code units. Each JSON line from ACP or Pi RPC can contain up to 4,000,000 code units before the newline. Larger responses fail the current turn.

## Turn data

An addressed message stays intact. Each mailbox delivers up to 16 messages totaling up to 64,000 UTF-16 code units per turn, in arrival order. Remaining messages stay queued. A solo turn receives the mission, the last saved reply if available and any new instructions. A team turn includes an action protocol and a JSON context.

- `incoming` carries the batch for this member. The full mission and the member’s own brief have dedicated fields. An identical roster brief longer than 256 code units can refer to another member via `briefFrom`.
- `recentBoard` supplies up to 16 earlier exchanges, or four when a native session is continuing. It skips the current inbox, other members’ private messages and assignments already represented in the roster. Large entries retain their beginning and end with an excerpt marker. The overall text budget is about 24,000 code units.
- `previousTurns` includes the last 2,000 code units from each of up to four saved replies. A fork also receives its source member’s brief and up to 12 recent public exchanges involving that member, with the last 3,000 code units of each message. Native tool handles stay in the original session. The compact board carries only `forkContext.from` to link to that member. Legacy snapshots and model prompts retain the inherited context.

## Actions

A worker can complete a turn by sending the verifier a report.

```json
{"actions":[{"op":"post","to":["verifier"],"text":"Updated parser.test.js. All 12 cases pass."}]}
```

| Action | Owner | Effect |
| --- | --- | --- |
| `post` | Any agent | In Harness, a coordinator post solely to `user` replies privately in the main conversation. Other posts are public and can address members, groups or `all`. |
| `ask` | Any agent | Put a question in the operator’s request queue. Its answer wakes the author. |
| `wait` or an empty list | Any agent | Finish this turn and wait for addressed work. |
| `spawn` | Coordinator | Create members with id, brief and optional agent, model, group, count, fork and isolated fields. |
| `switch`, `retire` | Coordinator | Change a waiting runtime or permanently remove a worker. |
| `pass` | Verifier | Submit evidence after checking the current integrated results. |
| `finish` | Coordinator | Complete a team mission once the current revision has passed. |
| `answer` | Coordinator | Return a direct result before delegation for a small read-only task. |

A plain-text worker answer becomes a report to the verifier. A malformed management reply pauses its author. Member and group handles must be distinct. Up to 64 members, including built-in roles, can belong to a mission. An action envelope accepts up to 64 entries.

A new user instruction or worker contribution invalidates stale sign-off. Review waits for outstanding workers and pending decisions. If the verifier has unread evidence or operator input, it must process that before signing off. The coordinator must also handle its queued messages before completing a mission.

## Recovery and operator input

Transport errors pause the member and restore its batch ahead of newer messages. Peers can still send work to that mailbox. The operator can retry the failed turn, message the member, change its runtime or stop the mission. A retry uses the current roster and journal. Earlier actions, file changes and tool effects remain in place. Native CLIs may also apply their own provider retry settings.

Pausing dispatch prevents new turns from starting. Active turns can finish and their deadlines still apply. A native tool permission belongs to its current turn. Its board preview holds the first 24,000 code units, adjusted at a surrogate boundary. Remaining pages are available only while the decision is live. The host rejects late approvals and cancels outstanding prompts on timeout, retirement or stop. A question from `ask` stays pending independently of the originating turn.

## Local settings

| Field | Default | Meaning |
| --- | --- | --- |
| `defaultAgent` | `dsh` | Coordinator, verifier and unassigned worker runtime. |
| `defaultModel` | runtime selection | Model used by members on the default runtime. A DSH host model selection takes effect when this field is empty. |
| `concurrency` | `4` | Maximum concurrent turns per mission, 1–64. A member always has a serial mailbox. |
| `stallMs` | `60000` | Quiet time before the local monitor posts a stall notice. |
| `turnMs` | `900000` | Maximum wall time per turn including operator input. |
| `adapters` | DSH, Pi, agy | Add named transports or override a built-in executable. |

The local journal includes direct messages and captured diagnostics. It records the first 400 code units of tool titles and the last 32,000 of replies, avoiding a split surrogate pair. Shortened records carry `originalLength`. Public reports select mission fields and shared posts. A member can still repeat sensitive information in a public reply. Each selected agent sends prompts to its configured provider.

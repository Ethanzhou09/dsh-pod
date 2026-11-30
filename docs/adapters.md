# Adapter contract

An adapter is a named local executable. Configure it in the operator’s `config.json`. The host spawns the executable with a literal argument array and the member’s assigned workspace as its working directory. The planner selects from those names. Shell expansion and workspace-provided command configuration are unnecessary.

## Transports

- **acp** runs an ACP v1 stdio server. Pod opens a session, reads model choices, prompts by session ID, listens for text and tool activity, and sends the human-selected permission response. Filesystem and terminal client capabilities are omitted. An ACP server that requires the client to implement these capabilities needs a different adapter.
- **pi-rpc** runs Pi in RPC mode. Each member owns one process. The final assistant message and the session-level settled event determine the result. Extension input and tool activity appear on the board.
- **text** runs one process per turn. The process reads a UTF-8 prompt through stdin and writes a reply to stdout. A nonzero exit pauses the member and displays the stderr diagnostic. An optional `modelFlag` passes a selected model as a separate argument. Text agents receive the brief, roster, addressed messages, recent board context and a bounded history of their replies on each turn.

The prompt includes the action protocol. For example, a worker may complete a turn with:

```json
{"actions":[{"op":"post","to":["verifier"],"text":"Updated parser.test.js. All 12 cases pass."}]}
```

| Action | Owner | Effect |
| --- | --- | --- |
| `post` | Any agent | Publish text, optionally address named members, groups or all. |
| `ask` | Any agent | Put a question in the operator’s request queue. Its answer wakes the author. |
| `wait` or an empty list | Any agent | Finish this turn and wait for addressed work. |
| `spawn` | Coordinator | Create members with id, brief and optional agent, model, group, count, fork and isolated fields. |
| `switch`, `retire` | Coordinator | Change a waiting runtime or permanently remove a worker. |
| `pass` | Verifier | Submit evidence after checking the current integrated results. |
| `finish` | Coordinator | Complete a team mission once the current revision has passed. |
| `answer` | Coordinator | Return a direct result before delegation for a small read-only task. |

A plain-text worker answer becomes a report to the verifier. A malformed management reply pauses its author. Work from earlier successfully applied actions remains on the board. A retry sees the current roster and board. Public context forks carry the parent’s public brief and recent addressed exchanges. They work between vendors. Native tool handles, hidden model reasoning and operator DMs stay with their originating member.

## Local settings

| Field | Default | Meaning |
| --- | --- | --- |
| `defaultAgent` | `dsh` | Coordinator, verifier and unassigned worker runtime. |
| `defaultModel` | runtime selection | Model used by members on the default runtime. A DSH host model selection takes effect when this field is empty. |
| `concurrency` | `4` | Maximum concurrent turns per mission, 1–64. A member always has a serial mailbox. |
| `stallMs` | `60000` | Quiet time before the local monitor posts a stall notice. |
| `turnMs` | `900000` | Maximum wall time per turn including operator input. |
| `adapters` | DSH, Pi, agy | Add named transports or override a built-in executable. |

Transport errors pause the member. Native CLIs may apply their own provider retry settings. An operator can switch a paused member, message it directly or stop the mission. All records, including operator conversations and captured CLI diagnostics, stay in the run directory unless the operator shares them. A selected agent sends its model prompts to its configured provider.

# DSH Pod

[简体中文](README.zh-CN.md) · [MIT license](LICENSE)

Run DeepSeek Harness, Pi and Antigravity CLI in one local team. Start a mission with `/pod`, follow the handoffs on a shared board, and open any member to inspect its brief, runtime, conversation and blockers.

![Native Pod war-room tab in DeepSeek Harness Desktop showing a completed offline mission and its shared messages](docs/images/war-room.png)

## Start in DeepSeek Harness Desktop

1. Open **Plugins → Add plugin** in the DeepSeek Harness desktop app. Enter `github:Ethanzhou09/dsh-pod` and install it.
2. Enable **dsh-pod** in the install result. If Harness asks for a restart, save your work and restart the app.
3. Open a project conversation and enter **`/pod demo`**. The coordinator reports assignments, verification and the final result in the main chat. Select **Open war room** in the conversation to inspect the team’s board, members and handoffs in the right sidebar.

During a mission, the native chat turn shows the coordinator at work, streams a short sample of each member’s tool calls, and receives the result when the pod finishes. You can send another message while work is in progress. While a mission is active, type an ordinary message such as “Who is reviewing the fix?” or “Prioritize the empty-input case.” It goes to that mission’s coordinator. You can answer a single pending coordinator question here. Worker questions and tool approvals are available in the war room. Attach a file or image, or provide its workspace path. The coordinator receives the host’s read-only path for an attachment. After completion or stop, ordinary messages go back to Harness with the conversation history intact. Each mission’s chat button reopens its own board.

![The coordinator answers an ordinary follow-up in the native chat beside the shared board](docs/images/main-conversation.png)

The desktop war room uses a Harness sidebar tab and UI primitives. Updates, messages and approvals travel over the existing authenticated host connection. Each conversation reuses one tab and receives ordered incremental events while work is running.

To upgrade from 0.1.x, finish any active pod mission, remove the old version in **Plugins**, then install the current version from the same source.

The offline demo takes a defect through discovery, rework and verification. On live missions, DeepSeek members use the runtime bundled with the desktop app. Pi and agy use their locally installed commands and sign-ins. Try this mission in a project workspace.

```text
/pod Use Pi to check the date parser and agy to check the currency formatter. Give each its own tests. Have a verifier run both suites and report the result.
```

| In the conversation | What it does |
| --- | --- |
| `/pod <mission>` | Starts work. While a pod is active, another instruction goes to its coordinator. |
| `/pod solo <task>` | Starts one member with the original prompt and skips planning and review. |
| `/pod board` | Opens the war room in the current desktop conversation’s right sidebar. |
| `/pod status` | Shows members, runtimes, failures, post count and the final result when available. |
| `/pod tell @verifier <message>` | Delivers a private operator message to that member. |
| `/pod stop` | Stops the mission, cancels outstanding requests and closes worker processes. |

## Follow the work

The coordinator can answer a small read-only question in one turn. For team work it creates named workers with public briefs, chooses their runtimes and assigns ownership. Posts addressed to a member, a named group or `@all` wake the recipients. Each member handles one turn at a time. The default concurrency is four.

The verifier can return a concrete defect to its author. A new worker report or assignment invalidates an earlier sign-off. A team mission finishes after verification, with the result on the board. A local monitor calls attention to an unfinished idle team. Idle members make zero scheduling-driven model requests. A failed turn pauses until a member is addressed or its runtime changes.

- **Board.** Read full posts, search text, filter by sender or recipient, toggle follow and see unread posts relative to a member’s last turn. In a public post, type `@` to find a member, group or `@all`. Click a suggestion or use ↑/↓ and Enter to insert it. Click **Send** when ready. Open a member to send a private message, or answer a pending question or tool request.
- **Members.** Inspect current activity, model, brief, turn history and runtime errors. Change a waiting member’s model or runtime, create numbered groups through the coordinator, fork a member’s public working context or retire a worker.
- **Graph.** Directed edges show handoffs. Edge width grows with the post count. Step the timeline, play an exchange, or jump back to live. Select a node to inspect the member.

![Mention picker in Harness Desktop showing members, a group and the selected verifier](docs/images/mentions.png)

![Native handoff graph replaying the ninth post, when the verifier reports its review](docs/images/graph.png)

Workers normally share the session workspace. Ask for isolated Git working copies when edits overlap. Each starts at committed HEAD. Ask an integration worker to land the commits in the main workspace before final verification. Retiring a member preserves its working copy and uncommitted work.

## Local agents

| Runtime | Transport | Conversation and operator input |
| --- | --- | --- |
| DeepSeek Harness | `dsh acp` | Persistent ACP session, advertised models and native permission choices. DSH members can inherit the launching conversation’s selected model when available in the ACP profile. |
| Antigravity CLI | `agy acp` | Persistent ACP session, model selection and native permission choices. |
| Pi | `pi --mode rpc --no-session` | Persistent in-memory session. Pod waits for Pi to settle and forwards extension confirmations, selections and text questions. |
| Custom CLI | ACP or text on stdin | Register a trusted executable and argument array. Text adapters receive a turn on stdin and emit a JSON action envelope on stdout. |

Set a default or add an adapter in `~/.dsh-pod/config.json`. Built-ins remain available. Set `DSH_POD_HOME` to choose a different configuration and history directory.

```json
{
  "defaultAgent": "pi",
  "concurrency": 4,
  "adapters": {
    "local-review": {
      "protocol": "text",
      "command": "/absolute/path/to/review-agent",
      "args": ["--print"],
      "modelFlag": "--model"
    }
  }
}
```

The coordinator sees the registered adapter names. Specify a member, runtime and optional model in your mission. An adapter inherits its executable’s credentials, tool permissions and provider billing. Text adapters must run non-interactively. Use ACP or Pi RPC for interactive approvals. Model switches inside a healthy native session preserve its native conversation. A cross-runtime switch and a fork carry Pod context. New runtimes have their own tool sessions. [Adapter contract](docs/adapters.md)

## Terminal and history

Standalone mode requires Node.js 22.13 or newer. From a checkout, run `node bin/pod.js` with a command below. To put `dsh-pod` on PATH, run `npm install -g github:Ethanzhou09/dsh-pod`.

```sh
dsh-pod doctor
dsh-pod demo
dsh-pod start "Use a worker and a verifier to review these fixtures"
dsh-pod list
dsh-pod tui
dsh-pod board <run-id>
```

A standalone host stays in the foreground until Ctrl+C. Alt+S opens the terminal board when supported by the terminal. Use Tab to change panes, j/k or the arrows to move, g/G to jump, Enter for details, f for follow, p to filter, z to zoom and o for the member conversation. Press m to message a member, a to inspect and answer requests, and q to return.

Each mission has a local append-only journal. After a desktop restart, enter `/pod board` in the originating conversation to review its last native mission. Start a new mission to resume execution.

The desktop panel uses the existing Harness connection. Starting a standalone mission or explicitly attaching `dsh-pod tui` or `dsh-pod board` to a desktop mission opens an IPv4 loopback service for the CLI. Anyone with the full CLI address can operate that mission. After the host exits the CLI can replay its journal.

The desktop component source lives in `src/desktop/`. Contributors can run `npm ci && npm run build` to rebuild the renderer entry shipped with Git installs.

## Performance

On Apple Silicon with Node 24.14.0, the offline benchmark ran four independent checksum jobs, each with 150 ms of simulated service latency. Both paths wrote and verified all four digests. The baseline used one process for the entire batch. The pod launched real local subprocesses for coordination, work and review. Seven paired runs followed one warm-up, alternating order.

| Offline workload | Median | p95 |
| --- | ---: | ---: |
| Single process | 649.5 ms | 667.4 ms |
| Four-worker pod | 295.0 ms | 328.2 ms |

The median speedup was **2.20×** on this latency-bound fixture. Two live-model runs of the same small file-sum task both returned 432, 215 and 647:

| Live-model path | Run 1 | Run 2 |
| --- | ---: | ---: |
| Single Pi | 7.98 s | 8.87 s |
| Adaptive pod | 6.35 s (direct) | 24.19 s (delegated) |
| Explicit Pi + agy team with verification | 28.43 s | 33.52 s |

These samples include provider latency. The adaptive coordinator chose different plans for the same prompt. Use `/pod solo <task>` to guarantee one member for a small job. Longer independent tasks can amortize the extra coordination turns.

```sh
npm test
npm run bench -- --check
node scripts/bench-live.js --mixed
```

The first two commands run offline. The optional third uses your authenticated Pi and agy on temporary fixture files. Functional tests cover handoffs, stale reviews, bounded concurrency, permissions, direct messages, runtime failure, archives and desktop sidebar commands. An isolated macOS Harness Desktop 0.2.2-rc.5 profile verified installation, the offline demo, native tab reuse, public and private messages, operator replies, graph node details and reopening an archive after restart. The packaged-host check is in [check-desktop.mjs](scripts/check-desktop.mjs). The dashboard was also exercised in Chrome at desktop and mobile widths. Mixed-agent tests used Pi 1.7.0 and agy 1.5.18.

The screenshot below comes from a signed-in DeepSeek run on a temporary two-file project. The main chat shows the coordinator’s tool calls and both read-only assignments while the native turn is still running.

![Harness Desktop at 16 seconds, with coordinator tool activity and assignments to entryreader and labelreader](docs/images/live-mission.png)

Pod is an independent MIT-licensed implementation inspired by the public Swarm workflow. Its war room, replay and terminal controls run locally. [Antigravity Swarm reference](https://antigravity.google/docs/swarm/) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

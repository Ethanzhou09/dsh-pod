# DSH Pod

[简体中文](README.zh-CN.md) · [MIT license](LICENSE)

Run DeepSeek Harness, Pi and Antigravity CLI in one local team. Start a mission with `/pod`, follow the handoffs on a shared board, and open any member to inspect its brief, runtime, conversation and blockers.

![Native Pod war-room tab in DeepSeek Harness Desktop showing a completed offline mission and its shared messages](docs/images/war-room.png)

## Start in DeepSeek Harness Desktop

1. Open **Plugins → Add plugin** in the DeepSeek Harness desktop app. Enter `github:Ethanzhou09/dsh-pod` and install it.
2. Enable **dsh-pod** in the install result. If Harness asks for a restart, save your work and restart the app.
3. Open a project conversation, send **`/pod demo`**, and select **Open war room**. Follow a search-ranking review in the right sidebar. The verifier spots a tie-breaking bug, the author fixes it, and the verifier checks the result. This scripted demo creates local mission records without calling a model or changing project files. Use `/pod demo zh` for Chinese.

The main chat shows assignments, a sample of up to three tools per member per turn, and the outcome. During a mission, an ordinary message such as “Prioritize empty input” goes to the coordinator. When the only outstanding question comes from the coordinator, answer it here. Handle worker questions and tool permissions in the sidebar. Attach a file or image to give the coordinator its read-only host path, or send a workspace path.

After completion or stop, ordinary messages go back to Harness. The conversation keeps the collaboration record. Each mission’s chat button reopens its own board.

![The coordinator answers an ordinary follow-up in the native chat beside the shared board](docs/images/main-conversation.png)

The desktop war room uses a Harness sidebar tab and UI primitives. Updates, messages and approvals travel over the existing authenticated host connection. Each conversation reuses one tab and receives ordered incremental events while work is running.

To upgrade from 0.1.x, finish any active pod mission, remove the old version in **Plugins**, then install the current version from the same source.

Before live work, run `/pod doctor` to check for local executables. DeepSeek members use the runtime bundled with the desktop app. Pi and agy use their locally installed commands and sign-ins. Try this mission in a project workspace.

```text
/pod Use Pi to check the date parser and agy to check the currency formatter. Give each its own tests. Have a verifier run both suites and report the result.
```

| In the conversation | What it does |
| --- | --- |
| `/pod <mission>` | Starts work. During an active mission, another instruction goes privately to the coordinator, even if it quotes `@all`. |
| `/pod solo <task>` | Starts one member with the original prompt and skips planning and review. |
| `/pod demo` or `/pod demo zh` | Runs the offline demo in English or Chinese. Use another conversation if a mission is active. |
| `/pod doctor` | Checks local executable files without launching commands or testing sign-in, models or quotas. |
| `/pod board` or `/pod history` | Opens the war room or searches this conversation’s missions by title or ID. |
| `/pod status` | Shows scheduling, pending requests, members, runtimes, failures and the outcome when available. |
| `/pod tell @verifier <message>` | Sends a direct message to the verifier. Substitute another member’s handle to change the recipient. |
| `/pod pause` or `/pod resume` | Holds or releases queued turns. Active turns and approval timers continue. A mission can still finish. |
| `/pod retry @member` | Retries a failed turn with its pending messages. Check any changes already made before retrying. |
| `/pod stop` | Ends the mission and cancels outstanding requests. |

## Follow the work

The coordinator can answer a small read-only question in one turn. For team work it creates named workers with public briefs, chooses their runtimes and assigns ownership. Posts addressed to a member, a named group or `@all` wake the recipients. Each member handles one turn at a time. The default concurrency is four.

A verifier can return a defect to its author. New work, evidence or operator instructions invalidate an earlier sign-off. Outstanding work, unread evidence and pending requests hold up completion. A local monitor calls attention to an unfinished idle team. Idle members make no scheduling-driven model requests.

- **Send a post.** Type `@` and use the arrows and Enter to choose a member, group or `@all`. For more than three recipients, expand the count to check the names. Paused members are marked because sending will retry their failed turns. Click **Send** or press Ctrl or ⌘ with Enter. A post without handles goes to the coordinator. Pastes beyond 64,000 UTF-16 code units stay editable. Drafts stay in memory by mission and recipient until you reload or close the view. If a send confirmation is lost, check the conversation. Retrying the same unedited draft on that page delivers it only once.
- **Trace a handoff.** Search by text, `@member` or an exact number such as `#9`. Handle searches match the sender, recipients and whole mentions, including `＠`. Choose **View context** and press Esc to return to your place. Scrolling up holds your position while new posts accumulate. Replay the graph, open the original post or filter a busy list of handoffs by member.
- **Find a member.** Select the queued count or filter the roster by role, agent, state or `@group`. Select a sender or recipient on a post to open their details. For more than three recipients, expand the count to see the names. **Forked from** links to the original member. In member details you can send a private message, search the conversation or show direct messages only. Turn history loads 40 records at a time. Expand a summary to see the saved text. A note identifies shortened records.
- **Handle requests.** Step through pending decisions in the sidebar and page through long tool inputs. The countdown shows the remaining turn time. On failure, Pod pauses the member and keeps teammates’ messages queued. Check the runtime, then retry, send a message or switch runtimes to wake it.
- **Revisit and share.** Open **Mission history** for earlier work and choose **Back to latest mission** when done. Expand **Mission outcome** to copy the conclusion. **Copy report** in the sidebar and **Export report** on the web produce Markdown with the mission, outcome, roster and public exchanges. They omit direct messages, tool records, approval details and diagnostics. Review the public text for sensitive content before sharing.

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

Standalone mode requires Node.js 22.13 or newer. From a checkout, use `node bin/pod.js` in place of `dsh-pod`. To put the command on PATH, run `npm install -g github:Ethanzhou09/dsh-pod`.

```sh
dsh-pod doctor --json
dsh-pod demo
# In another terminal
dsh-pod list --json
dsh-pod tui
dsh-pod board
dsh-pod report > mission.md
```

- Omit `--json` for human-readable output. `doctor` exits with code 1 when the default executable is missing or unavailable. The `unfinished` status in `list` means the log lacks a final record. A host may still be running.
- `tui`, `board` and `report` accept a full run ID or an unambiguous prefix. They default to the most recently started mission. `report` reads a snapshot from the journal without contacting the host. Start live work with `dsh-pod start "your mission"` or `dsh-pod solo "your task"`.
- A standalone host stays in the foreground until Ctrl+C. Alt+S opens the terminal board on supported terminals. Press `?` for help and `q` to return.

| Task | Keys |
| --- | --- |
| Navigate | Tab or Shift+Tab to switch panes, arrows or `j` and `k` to move, `g` and `G` to jump, Enter for detail, `z` to zoom |
| Find posts | `/` to search text, handles or post numbers, `o` for a member conversation, `p` to filter by member, `f` to follow, Esc to back out |
| Intervene | `b` to preview recipients and confirm a public post, `m` for a direct message, `s` to pause or resume scheduling, `r` to confirm a retry |
| Review input | `a` to choose a request. For long inputs use `n` and `p` to scroll, `[` and `]` for parts, `g` and `G` for the ends. Enter opens the answer prompt and `q` leaves the reader. A blank answer at the prompt cancels the request. |

The sidebar uses the authenticated Harness connection. Starting a standalone mission or explicitly attaching `tui` or `board` to a desktop mission opens an IPv4 loopback service. Keep the complete CLI address private. Anyone with it can operate the mission. After a host exits, its journal opens read-only. Use `/pod history` in the original desktop conversation after a restart. It can find earlier missions from their journals even if the latest mission bookmark is missing. Start a new mission to resume execution.

## Performance

`npm run bench:board -- --check` compares full and on-demand snapshots of the same offline journal with 1,200 posts, 800 replies of 8 KiB each and 3,200 tool records. It checks each page of live and archived history for equivalence and requires the compact response to stay under 10% of the full size. These medians are from seven alternating pairs after a warm-up on Apple Silicon with Node 24.14.0.

| Native war room | Full snapshot | On demand |
| --- | ---: | ---: |
| Initial JSON response | 7,153,652 B | 221,588 B |
| Produce and encode first response | 6.85 ms | 0.85 ms |
| Open a member’s last 40 records | 0.01 ms | 0.11 ms |
| Added heap for host and snapshot | 15.19 MB | 1.07 MB |

The first response was **96.9% smaller**. Posts and pending requests still arrive immediately. Opening turn history and requesting a legacy snapshot with completed approvals now involve disk reads. The timings cover local replay and response generation and vary with the machine and workload.

The separate `npm run bench -- --check` benchmark runs four independent checksum jobs with 150 ms of simulated service latency each. Both paths wrote and verified all four digests. The pod launched local subprocesses for coordination, work and review. Seven alternating pairs followed one warm-up on the same machine.

| Offline workload | Median | p95 |
| --- | ---: | ---: |
| Single process | 648.6 ms | 670.6 ms |
| Four-worker pod | 294.1 ms | 324.9 ms |

The median speedup was **2.21×** on this latency-bound fixture. The following historical samples used Pi 1.7.0 and agy 1.5.18. Both runs of the small file-sum task returned 432, 215 and 647 on all paths. The offline checks above do not rerun these models.

| Live-model path | Run 1 | Run 2 |
| --- | ---: | ---: |
| Single Pi | 7.98 s | 8.87 s |
| Adaptive pod | 6.35 s (direct) | 24.19 s (delegated) |
| Explicit Pi + agy team with verification | 28.43 s | 33.52 s |

These samples include provider latency. The adaptive coordinator chose different plans for the same prompt. Use `/pod solo <task>` to guarantee one member for a small job. Longer independent tasks can amortize the extra coordination turns.

## Development and verification

```sh
npm ci
npm run build
npm test
npm ci --prefix test/browser
npm run test:browser
npm run bench -- --check
npm run bench:board -- --check
npm pack --dry-run
```

The build compiles `src/desktop/` into `dist/client.js` for Git installs. These checks run without model accounts. Browser tests exercise the shipped renderer with Harness UI stand-ins, the real board routes and the standalone web app. They use an installed Chrome. Set `DSH_POD_CHROME` to choose an executable. The [macOS desktop host check](scripts/check-desktop.mjs) installs and tests the package in a temporary profile.

The optional `node scripts/bench-live.js --mixed` command uses authenticated Pi and agy on temporary fixture files and may incur charges. This earlier screenshot shows a signed-in DeepSeek run on a two-file project. The main chat displays tool calls and both read-only assignments.

![Harness Desktop at 16 seconds, with coordinator tool activity and assignments to entryreader and labelreader](docs/images/live-mission.png)

Pod is an independent MIT-licensed implementation inspired by the public Swarm workflow. Its war room, replay and terminal controls run locally. [Antigravity Swarm reference](https://antigravity.google/docs/swarm/) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)

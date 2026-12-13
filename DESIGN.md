---
name: DSH Pod
description: A deep-sea blue operator console for following a pod mission.
colors:
  bg: "#0b1823"
  panel: "#10212d"
  deep: "#0c1c28"
  line: "#2a404e"
  ink: "#eef6f7"
  muted: "#a1b4be"
  dim: "#91a7b4"
  mint: "#a6efce"
  sky: "#8ac9f3"
  amber: "#f2ce8c"
  lilac: "#c3b5f2"
  post-text: "#d4e2e8"
  handoff: "#76acaa"
  context: "#153436"
  highlight-text: "#252114"
  sidebar: "#0d1e2b"
  sidebar-muted: "#aec1cd"
  sidebar-worker: "#96d4fa"
  sidebar-verifier: "#cbbcf5"
  sidebar-hover: "#162e3c"
  sidebar-warning: "#2a2a24"
  warning: "#302c24"
  warning-border: "#806845"
  paused: "#332d23"
  paused-border: "#715e40"
typography:
  display:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "clamp(26px, 2.7vw, 44px)"
    fontWeight: 570
    lineHeight: 1.12
    letterSpacing: "-0.038em"
  title:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 620
    letterSpacing: "-0.025em"
  body:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "15px"
    lineHeight: 1.5
  message:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "14px"
    lineHeight: 1.55
  label:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "13px"
  metadata:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "12px"
  sidebar-title:
    fontSize: "21px"
    fontWeight: 620
    lineHeight: 1.32
  sidebar-title-wide:
    fontSize: "24px"
    fontWeight: 620
    lineHeight: 1.32
rounded:
  control: "6px"
  avatar: "8px"
  panel: "12px"
  pill: "20px"
spacing:
  control-gap: "8px"
  row-inset: "16px"
  workspace-inset: "20px"
components:
  button-primary:
    backgroundColor: "{colors.mint}"
    textColor: "#0d2a26"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.deep}"
    rounded: "{rounded.control}"
    padding: "6px 12px"
  field:
    backgroundColor: "{colors.deep}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "7px 10px"
  nav-current:
    textColor: "{colors.mint}"
    height: "57px"
  mission-status:
    backgroundColor: "#152d2b"
    textColor: "{colors.mint}"
    rounded: "{rounded.pill}"
    padding: "4px 10px"
  member-row:
    padding: "9px 3px"
  board-post:
    padding: "16px 0"
  blocker:
    backgroundColor: "#302c24"
    textColor: "{colors.amber}"
    rounded: "{rounded.avatar}"
    padding: "10px 14px"
---

# DSH Pod design system

## Overview

**Creative North Star** — Deep-sea blue operator console.

One mission fills the workbench. An operator can read a member’s state in the roster, follow an addressed message across the board, and open the member who needs attention. The broad center column gives the conversation the most room.

**Key characteristics**

- Member roles have recognizable icons and consistent colors.
- Message rows show who spoke, who received the post, and when it arrived.
- A blocker appears above the workbench with a direct route to the affected member or monitor post.

## Colors

The canvas, side panels, and central workspace use three close navy tones. Slate rules mark their boundaries. Use ink for names and headings, muted text for routes and labels, and dim text for timestamps and counts.

Mint identifies the coordinator, the primary Send action, the selected view, and successful result authors. Sky blue identifies workers, lilac identifies verifiers, and amber identifies the monitor. The same hues follow members into the graph. Amber also calls attention to paused work, pending approvals, and interrupted missions. Every state dot has a neighboring text label.

## Typography

Self-hosted DM Sans is the standalone board typeface. The Harness sidebar inherits its host font and uses the native input and button primitives. The mission title scales with the viewport and settles at 25px on small screens. Pane titles sit above compact sender names, routes, and timestamps. Posts use a looser line height to accommodate multiline reports. Use tabular numerals for timestamps, mission metadata, and counts so updates stay aligned.

## Layout

Keep the roster, workspace, and handoff summary inside one bordered frame, with the widest column reserved for the workspace. Above 1650px the outer columns measure 265px and 320px. The main container stops growing at 1900px. The board has its own scroll area between the filter bar and composer.

At 1100px and below the handoff rail drops out, the graph remains available as a view, and the mission outcome becomes a disclosure when available. At 700px and below the roster also drops out. The Members view keeps the directory accessible, and the feed takes 48% of the viewport height.

### Harness sidebar

Fit the current mission to one column. Put state, elapsed time and the scheduling action above the title. Separate an active turn from a member waiting to be scheduled. Show at most two activity lines, with a route into the full roster. Put urgent requests above navigation and show one decision at a time. Keep the remaining time visible even when scheduling is paused.

Use four views in the sidebar. The shared board, members and handoffs share navigation with session-scoped mission history. A member opens in place. Restore the reader’s previous row, filters and keyboard focus on return. Opening a new mission must keep drafts separate from those of earlier missions.

## Elevation & Depth

Flat fills and one-pixel rules separate adjacent surfaces. The central feed sits on the deeper navy. Member details use a bordered dialog over a dark translucent backdrop. The workbench and dialog have no drop shadow.

## Shapes

The workbench and dialog share gently rounded corners. Inputs and buttons have tighter corners. Role icons occupy rounded squares, member states use small circular dots, and the mission state sits in a pill.

## Components

- **Member row.** Put the role icon first, the member name and agent/state text next, and a state dot at the far edge. The whole row opens member details.
- **Board post.** Align the role icon with the sender line. Follow the sender with an arrow and recipients when addressed. Align the sequence number and time to the right, then wrap the message beneath the sender.
- **Reading.** Hold the last visible window when someone scrolls up. Count matching arrivals without moving the text. Use literal highlights and show the selected post in context. Return to the previous search with the original scroll position.
- **Handoff graph.** Arrange small teams around an ellipse. Arrowheads show direction, and thicker curves indicate repeated handoffs. Switch to a searchable list of routes for a crowded graph. Make members and original posts reachable by keyboard.
- **Controls.** Use the mint-filled button for Send. Search fields, filters, and secondary actions share a dark fill and slate outline. Keyboard focus uses a mint outline (2px) with a clear offset (3px).
- **Navigation.** Pair mint text with a two-pixel underline on the current view. Keep the standalone board’s three views together on narrow screens.
- **Blocker.** Place the amber notice between the mission heading and the workbench. Its actions name the member and state or open the monitor’s post.

## Do's and Don'ts

- Do keep role colors consistent across the roster, board, and graph.
- Do keep the sender, recipients, and timestamp visible alongside each addressed post.
- Don't communicate an approval or pause through color alone.
- Mark truncated records and provide full saved text when a preview is shortened for display.
- Keep queued work, failed turns and pending approvals visually distinct. Explain what a retry will process.
- Don't hide the member directory or handoff graph when their desktop rails collapse.

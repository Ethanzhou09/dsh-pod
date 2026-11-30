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

Self-hosted DM Sans carries the entire board. The mission title scales with the viewport and settles at 25px on small screens. Pane titles sit above compact sender names, routes, and timestamps. Posts use a looser line height to accommodate multiline reports. Use tabular numerals for timestamps, mission metadata, and counts so updates stay aligned.

## Layout

Keep the roster, workspace, and handoff summary inside one bordered frame, with the widest column reserved for the workspace. Above 1650px the outer columns measure 265px and 320px. The main container stops growing at 1900px. The board has its own scroll area between the filter bar and composer.

At 1100px and below the handoff rail drops out, the graph remains available as a view, and the mission outcome becomes a disclosure when available. At 700px and below the roster also drops out. The Members view keeps the directory accessible, and the feed takes 48% of the viewport height.

## Elevation & Depth

Flat fills and one-pixel rules separate adjacent surfaces. The central feed sits on the deeper navy. Member details use a bordered dialog over a dark translucent backdrop. The workbench and dialog have no drop shadow.

## Shapes

The workbench and dialog share gently rounded corners. Inputs and buttons have tighter corners. Role icons occupy rounded squares, member states use small circular dots, and the mission state sits in a pill.

## Components

- **Member row.** Put the role icon first, the member name and agent/state text next, and a state dot at the far edge. The whole row opens member details.
- **Board post.** Align the role icon with the sender line. Follow the sender with an arrow and recipients when addressed. Align the sequence number and time to the right, then wrap the message beneath the sender.
- **Handoff graph.** Arrange labeled members around an ellipse. Arrowheads show direction, and thicker curves indicate repeated handoffs. Selecting a node opens member details.
- **Controls.** Use the mint-filled button for Send. Search fields, filters, and secondary actions share a dark fill and slate outline. Keyboard focus uses a mint outline (2px) with a clear offset (3px).
- **Navigation.** Pair mint text with a two-pixel underline on the current view. Keep all three views together on narrow screens.
- **Blocker.** Place the amber notice between the mission heading and the workbench. Its actions name the member and state or open the monitor’s post.

## Do's and Don'ts

- Do keep role colors consistent across the roster, board, and graph.
- Do keep the sender, recipients, and timestamp visible alongside each addressed post.
- Don't communicate an approval or pause through color alone.
- Don't hide the member directory or handoff graph when their desktop rails collapse.

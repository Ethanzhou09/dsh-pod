window.__ModuleLoader__.load({ id: 'dsh-pod', factory(require) { const module = { exports: {} };
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/desktop/index.jsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// src/desktop/Panel.jsx
var import_react5 = require("react");

// src/desktop/Board.jsx
var import_react2 = require("react");
var import_dsh_client_ui_primitives2 = require("@deepseek-ai/dsh-client-ui-primitives");

// src/journal-view.js
function reduceEvent(state, event) {
  const { type, data } = event;
  if (type === "run") Object.assign(state.run, data);
  if (type === "member") Object.assign(state.members[data.id] ??= {}, data);
  if (type === "post") state.posts.push(data);
  if (type === "request") Object.assign(state.requests[data.id] ??= {}, data);
  if (type === "trace") (state.traces[data.id] ??= []).push(data);
  state.seq = event.seq;
  return state;
}
function mentionedNames(text) {
  return [...text.matchAll(/(?<![A-Za-z0-9_.+-])[@＠]([a-z][a-z0-9-]*)(?![\w-])/g)].map((match) => match[1]);
}

// src/desktop/common.jsx
var import_react = require("react");
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");

// src/web/mentions.js
function mentionAtCaret(text, start, end) {
  if (start !== end) return null;
  const match = /(?<![A-Za-z0-9_.+-])[@＠]([\p{L}\p{N}\p{M}-]*)$/u.exec(text.slice(0, start));
  if (!match) return null;
  const suffix = /^[A-Za-z0-9-]*/.exec(text.slice(end))[0];
  return { start: match.index, end: end + suffix.length, query: match[1] };
}
function mentionChoices(members, query, t) {
  const choices = /* @__PURE__ */ new Map();
  const groups = /* @__PURE__ */ new Set();
  for (const member of Object.values(members)) {
    if (member.role === "monitor" || member.status === "retired") continue;
    const detail = [t(member.role), member.agent].filter(Boolean).join(" \xB7 ");
    choices.set(member.id, { id: member.id, detail });
    if (member.group) groups.add(member.group);
  }
  for (const id of groups) choices.set(id, { id, detail: t("mentionGroup") });
  if (choices.size) choices.set("all", { id: "all", detail: t("all") });
  const term = query.toLowerCase();
  const matches = [...choices.values()].filter(
    ({ id, detail }) => id.includes(term) || detail.toLowerCase().includes(term)
  );
  return matches.sort((a, b) => Number(b.id.startsWith(term)) - Number(a.id.startsWith(term)));
}
function insertMention(input, token, id) {
  const next = input.value[token.end];
  const space = next === void 0 || /[\p{L}\p{N}@＠]/u.test(next) ? " " : "";
  const replacement = "@" + id + space;
  if (input.maxLength >= 0 && input.value.length - (token.end - token.start) + replacement.length > input.maxLength)
    return false;
  input.setRangeText(replacement, token.start, token.end, "end");
  if (next === " ") input.setSelectionRange(input.selectionEnd + 1, input.selectionEnd + 1);
  return true;
}
function attachMentionPicker(input, popup, getMembers, t, onInsert = () => {
}) {
  const list = popup.querySelector('[role="listbox"]');
  const empty = popup.querySelector('[role="status"]');
  const listeners = new AbortController();
  const listen = (node, name, handler) => node.addEventListener(name, handler, { signal: listeners.signal });
  let token, choices = [], active = 0, dismissed, composing = false;
  function close() {
    if (popup.hidden) return;
    popup.hidden = true;
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-controls");
    token = null;
  }
  function highlight(index) {
    list.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const row = list.children[active];
    if (!row) return;
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }
  function refresh() {
    if (input !== input.ownerDocument.activeElement || composing) return close();
    const next = mentionAtCaret(input.value, input.selectionStart, input.selectionEnd);
    if (!next) {
      dismissed = null;
      return close();
    }
    if (dismissed?.start === next.start && dismissed.query === next.query) return close();
    dismissed = null;
    const sameQuery = token?.start === next.start && token.query === next.query;
    const options = mentionChoices(getMembers(), next.query, t);
    token = next;
    if (sameQuery && options.length === choices.length && options.every((item, i) => item.id === choices[i].id && item.detail === choices[i].detail))
      return;
    const selectedId = sameQuery && choices[active]?.id;
    choices = options;
    list.replaceChildren(
      ...choices.map(({ id, detail }) => {
        const row = document.createElement("button");
        row.type = "button";
        row.tabIndex = -1;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", "false");
        row.id = list.id + "-" + id;
        row.dataset.id = id;
        const name = document.createElement("strong");
        name.textContent = "@" + id;
        const description = document.createElement("small");
        description.textContent = detail;
        row.append(name, description);
        return row;
      })
    );
    popup.hidden = false;
    empty.hidden = choices.length > 0;
    list.hidden = !choices.length;
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-controls", list.id);
    highlight(
      Math.max(
        0,
        choices.findIndex(({ id }) => id === selectedId)
      )
    );
  }
  function choose(id) {
    if (!token || !insertMention(input, token, id)) return;
    dismissed = mentionAtCaret(input.value, input.selectionStart, input.selectionEnd);
    close();
    onInsert(input.value);
  }
  listen(input, "input", () => {
    dismissed = null;
    refresh();
  });
  listen(input, "focus", refresh);
  listen(input, "blur", () => {
    dismissed = null;
    close();
  });
  listen(input, "selectionchange", refresh);
  listen(input, "compositionstart", () => {
    composing = true;
    close();
  });
  listen(input, "compositionend", () => {
    composing = false;
    refresh();
  });
  listen(input, "keydown", (event) => {
    if (!token || composing || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey)
      return;
    if (event.key === "Escape") {
      dismissed = token;
      close();
    } else if (choices.length && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      const delta = event.key === "ArrowDown" ? 1 : -1;
      highlight((active + delta + choices.length) % choices.length);
    } else if (choices.length && event.key === "Enter" && !event.shiftKey) {
      choose(choices[active].id);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  listen(list, "mousedown", (event) => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  listen(list, "click", (event) => {
    const row = event.target.closest('[role="option"]');
    if (row) choose(row.dataset.id);
  });
  return {
    refresh,
    dispose() {
      listeners.abort();
      close();
    }
  };
}

// src/desktop/common.jsx
var import_jsx_runtime = require("react/jsx-runtime");
function Action({ children, ...props }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_dsh_client_ui_primitives.Button, { variant: "outline", size: "sm", ...props, children });
}
function Confirm({ label, perform, t }) {
  const [armed, arm] = (0, import_react.useState)(false);
  if (!armed) return /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Action, { onClick: () => arm(true), children: label });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "pod-actions", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
      Action,
      {
        onClick: () => {
          arm(false);
          perform();
        },
        children: [
          t("confirm"),
          " \xB7 ",
          label
        ]
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Action, { onClick: () => arm(false), children: t("cancel") })
  ] });
}
function MentionMenu({ input, members, t, onInsert }) {
  const id = (0, import_react.useId)();
  const popup = (0, import_react.useRef)(null);
  const picker = (0, import_react.useRef)(null);
  const roster = (0, import_react.useRef)(members);
  (0, import_react.useLayoutEffect)(() => {
    roster.current = members;
    picker.current?.refresh();
  }, [members]);
  (0, import_react.useLayoutEffect)(() => {
    const controller = attachMentionPicker(input.current, popup.current, () => roster.current, t, onInsert);
    picker.current = controller;
    return () => {
      controller.dispose();
      picker.current = null;
    };
  }, [input, t, onInsert]);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { ref: popup, className: "pod-mention-menu", hidden: true, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { id, role: "listbox", "aria-label": t("mentionRecipients") }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { role: "status", children: t("noMentions") })
  ] });
}
function Composer({ label, placeholder, submit, t, members }) {
  const [draft, setDraft] = (0, import_react.useState)("");
  const [sending, setSending] = (0, import_react.useState)(false);
  const input = (0, import_react.useRef)(null);
  const id = (0, import_react.useId)();
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "form",
    {
      className: "pod-compose",
      onSubmit: async (event) => {
        event.preventDefault();
        if (!draft.trim() || sending) return;
        setSending(true);
        try {
          if (await submit(draft.trim())) setDraft("");
        } finally {
          setSending(false);
        }
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("label", { htmlFor: id, children: label }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-mention-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "textarea",
            {
              ref: input,
              id,
              "aria-autocomplete": members ? "list" : void 0,
              "aria-haspopup": members ? "listbox" : void 0,
              value: draft,
              onChange: (e) => setDraft(e.target.value),
              rows: 2,
              maxLength: 64e3,
              placeholder,
              disabled: sending
            }
          ),
          members && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MentionMenu, { input, members, t, onInsert: setDraft })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Action, { type: "submit", variant: "primary", disabled: sending || !draft.trim(), children: t("send") })
      ]
    }
  );
}
function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}
function Post({ post, members, openMember, t }) {
  const sender = members[post.from];
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", { className: "pod-post", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-byline", children: [
      sender ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          className: "pod-name",
          "data-role": sender.role,
          onClick: () => openMember(sender.id),
          children: sender.id
        }
      ) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: post.from }),
      post.private && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: t("direct") }),
      post.to.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { children: [
        "\u2192 ",
        post.to.join(", ")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("time", { dateTime: new Date(post.time).toISOString(), children: [
        "#",
        post.n,
        " \xB7 ",
        formatTime(post.time)
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: post.text })
  ] });
}

// src/desktop/Board.jsx
var import_jsx_runtime2 = require("react/jsx-runtime");
function Board({ state, posts, openMember, act, t }) {
  const [query, search] = (0, import_react2.useState)("");
  const [member, filter] = (0, import_react2.useState)("");
  const [follow, setFollow] = (0, import_react2.useState)(true);
  const [limit, setLimit] = (0, import_react2.useState)(80);
  const feed = (0, import_react2.useRef)(null);
  const matches = (0, import_react2.useMemo)(() => {
    const term = query.trim().toLowerCase();
    return posts.filter(
      (post) => (!member || post.from === member || post.to.includes(member)) && (!term || [post.text, post.from, ...post.to].join(" ").toLowerCase().includes(term))
    );
  }, [posts, query, member]);
  const visible = matches.slice(-limit);
  const unread = member && visible.find((post) => post.n > state.members[member]?.lastRead);
  (0, import_react2.useEffect)(() => {
    if (follow && feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [follow, matches]);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-tools", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_dsh_client_ui_primitives2.Input,
        {
          type: "search",
          value: query,
          "aria-label": t("search"),
          placeholder: t("search"),
          onChange: (e) => search(e.target.value)
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { value: member, "aria-label": t("all"), onChange: (e) => filter(e.target.value), children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t("all") }),
        Object.keys(state.members).map((id) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { children: id }, id))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { "aria-pressed": follow, onClick: () => setFollow(!follow), children: t("follow") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { ref: feed, role: "region", "aria-label": t("posts"), tabIndex: 0, className: "pod-feed", children: [
      matches.length > limit && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        Action,
        {
          onClick: () => {
            setFollow(false);
            setLimit(limit + 80);
          },
          children: t("earlier")
        }
      ),
      !visible.length && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "pod-muted", children: t("empty") }),
      visible.map((post) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_react2.Fragment, { children: [
        unread === post && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-unread", children: [
          t("newFor"),
          " \xB7 ",
          member
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Post, { post, members: state.members, openMember, t })
      ] }, post.n))
    ] }),
    state.run.status === "active" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      Composer,
      {
        t,
        members: state.members,
        label: t("message"),
        placeholder: t("target"),
        submit: (text) => act({ op: "post", text, to: mentionedNames(text).length ? [] : ["coordinator"] })
      }
    )
  ] });
}
function Request({ item, act, t }) {
  const [answer, setAnswer] = (0, import_react2.useState)("");
  const [busy, setBusy] = (0, import_react2.useState)(false);
  async function send(choice) {
    if (busy) return;
    setBusy(true);
    try {
      await act({ op: "answer", id: item.id, choice });
    } finally {
      setBusy(false);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("section", { className: "pod-request", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("strong", { children: [
      item.member,
      " \xB7 ",
      t("waitingFor")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: item.title }),
    item.detail && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: item.detail }),
    item.freeText && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      "textarea",
      {
        "aria-label": item.title,
        value: answer,
        onChange: (e) => setAnswer(e.target.value),
        maxLength: 64e3
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-actions", children: [
      item.freeText && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { disabled: busy || !answer.trim(), onClick: () => send(answer), children: t("reply") }),
      item.options.map((option) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { disabled: busy, onClick: () => send(option.id), children: option.name }, option.id)),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { disabled: busy, onClick: () => send(null), children: t("dismiss") })
    ] })
  ] });
}
function Requests({ state, act, t }) {
  if (state.run.status !== "active") return null;
  return Object.values(state.requests).filter((item) => item.status === "pending").map((item) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Request, { item, act, t }, item.id));
}

// src/desktop/Graph.jsx
var import_react3 = require("react");

// src/web/graph.js
var ns = "http://www.w3.org/2000/svg";
var colors = {
  coordinator: "#a6efce",
  verifier: "#c3b5f2",
  worker: "#8ac9f3",
  monitor: "#f2ce8c",
  user: "#a1b4be"
};
function shape(name, attrs, parent) {
  const node = document.createElementNS(ns, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  parent.append(node);
  return node;
}
function drawGraph(root, members, posts, compact, open, suffix = compact ? "mini" : "full") {
  const roster = Object.values(members);
  const active = new Set(posts.flatMap((p) => [p.from, ...p.to]));
  const shown = roster.filter((m) => active.has(m.id));
  if (shown.length === 0) shown.push(...roster.slice(0, 1));
  const width = compact ? 250 : 580;
  const height = Math.max(compact ? 245 : 330, shown.length * (compact ? 26 : 32));
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "diagram");
  svg.setAttribute("aria-label", "Directed mentions weighted by post count");
  const cx = width / 2, cy = height / 2 - 6, rx = width * 0.31, ry = height * 0.32;
  const positions = new Map(
    shown.map((m, i) => {
      const angle = i * 2 * Math.PI / shown.length - Math.PI / 2;
      return [m.id, { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) }];
    })
  );
  for (const scale of [0.61, 1])
    shape(
      "ellipse",
      { cx, cy, rx: rx * scale, ry: ry * scale, fill: "none", stroke: "#2c4350", "stroke-dasharray": "2 6" },
      svg
    );
  const defs = shape("defs", {}, svg);
  const marker = shape(
    "marker",
    {
      id: "arrow-" + suffix,
      viewBox: "0 0 8 8",
      markerWidth: 5,
      markerHeight: 5,
      refX: 7,
      refY: 4,
      orient: "auto"
    },
    defs
  );
  shape("path", { d: "M0 0 L8 4 L0 8Z", fill: "#76acaa" }, marker);
  const weights = /* @__PURE__ */ new Map();
  for (const post of posts)
    for (const to of post.to) {
      if (!positions.has(post.from) || !positions.has(to)) continue;
      const key = post.from + " " + to;
      weights.set(key, (weights.get(key) || 0) + 1);
    }
  for (const [key, weight] of weights) {
    const [from, to] = key.split(" ");
    const a = positions.get(from), b = positions.get(to), dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1, x = dx / len, y = dy / len;
    const path = shape(
      "path",
      {
        d: `M${a.x + x * 14} ${a.y + y * 14} Q${(a.x + b.x) / 2 - y * 20} ${(a.y + b.y) / 2 + x * 20} ${b.x - x * 17} ${b.y - y * 17}`,
        fill: "none",
        stroke: "#76acaa",
        "stroke-width": Math.min(1 + Math.log2(weight), 6),
        "marker-end": "url(#arrow-" + suffix + ")"
      },
      svg
    );
    shape("title", {}, path).textContent = `${from} \u2192 ${to} \xB7 ${weight} posts`;
  }
  for (const m of shown) {
    const { x, y } = positions.get(m.id), color = colors[m.role];
    const group = shape("g", { role: "button", tabindex: 0, "aria-label": "Open " + m.id }, svg);
    group.onclick = () => open(m.id);
    group.onkeydown = (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open(m.id);
      }
    };
    shape(
      "circle",
      { cx: x, cy: y, r: compact ? 10 : 14, fill: "#112631", stroke: color, "stroke-width": 1.4 },
      group
    );
    shape("circle", { cx: x, cy: y, r: compact ? 3 : 4, fill: color }, group);
    const label = shape(
      "text",
      {
        x,
        y: y + (compact ? 24 : 31),
        "font-size": compact ? 11 : 14,
        "text-anchor": "middle",
        stroke: "#10212d",
        "stroke-width": 4,
        "paint-order": "stroke"
      },
      group
    );
    label.textContent = m.id.length > 16 && compact ? m.id.slice(0, 15) + "\u2026" : m.id;
  }
  root.replaceChildren(svg);
}

// src/desktop/Graph.jsx
var import_jsx_runtime3 = require("react/jsx-runtime");
function Graph({ members, posts, openMember, t }) {
  const diagram = (0, import_react3.useRef)(null);
  const marker = (0, import_react3.useId)().replace(/[^a-z\d_-]/gi, "");
  const [cursor, setCursor] = (0, import_react3.useState)(null);
  const [playing, play] = (0, import_react3.useState)(false);
  const count = Math.min(cursor ?? posts.length, posts.length);
  (0, import_react3.useEffect)(() => {
    drawGraph(diagram.current, members, posts.slice(0, count), false, openMember, marker);
  }, [members, posts, count, openMember, marker]);
  (0, import_react3.useEffect)(() => {
    if (!playing) return;
    if (count >= posts.length) {
      play(false);
      return;
    }
    const timer = setTimeout(() => setCursor(count + 1), 650);
    return () => clearTimeout(timer);
  }, [count, playing, posts.length]);
  const post = posts[count - 1];
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: "pod-graph", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { ref: diagram }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "pod-playback", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        Action,
        {
          disabled: !posts.length,
          onClick: () => {
            if (!playing && count === posts.length) setCursor(0);
            play(!playing);
          },
          children: t(playing ? "pause" : "play")
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        "input",
        {
          type: "range",
          min: "0",
          max: posts.length,
          value: count,
          "aria-label": t("replay"),
          onChange: (e) => {
            play(false);
            setCursor(Number(e.target.value));
          }
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        Action,
        {
          onClick: () => {
            play(false);
            setCursor(null);
          },
          children: t("live")
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("p", { children: [
      count,
      " / ",
      posts.length,
      " \xB7",
      " ",
      post ? post.from + " \u2192 " + (post.to.join(", ") || t("board")) : t("noHand")
    ] }),
    post && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { children: post.text })
  ] });
}

// src/desktop/Members.jsx
var import_react4 = require("react");
var import_dsh_client_ui_primitives3 = require("@deepseek-ai/dsh-client-ui-primitives");
var import_jsx_runtime4 = require("react/jsx-runtime");
function Members({ members, openMember, t }) {
  const [query, setQuery] = (0, import_react4.useState)("");
  const roster = Object.values(members).filter(
    (m) => [m.id, m.agent, m.brief].join(" ").toLowerCase().includes(query.trim().toLowerCase())
  );
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { className: "pod-directory", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      import_dsh_client_ui_primitives3.Input,
      {
        type: "search",
        value: query,
        placeholder: t("searchMembers"),
        "aria-label": t("searchMembers"),
        onChange: (e) => setQuery(e.target.value)
      }
    ),
    roster.map((m) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("button", { type: "button", className: "pod-member", onClick: () => openMember(m.id), children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { className: "pod-role", "data-role": m.role, children: t(m.role) }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("strong", { children: m.id }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: m.agent }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "data-status": m.status, children: t(m.status) })
    ] }, m.id)),
    !roster.length && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { className: "pod-muted", children: t("noMembers") })
  ] });
}
function SwitchRuntime({ member, adapters, act, t }) {
  const [agent, select] = (0, import_react4.useState)(member.agent);
  const [model, setModel] = (0, import_react4.useState)(member.model || "");
  const choices = (0, import_react4.useId)();
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(
    "form",
    {
      className: "pod-tools",
      onSubmit: (e) => {
        e.preventDefault();
        void act({ op: "switch", id: member.id, agent, model });
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          "select",
          {
            value: agent,
            "aria-label": t("runtime"),
            onChange: (e) => {
              select(e.target.value);
              setModel("");
            },
            children: adapters.map((a) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { children: a }, a))
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
          import_dsh_client_ui_primitives3.Input,
          {
            "aria-label": t("model"),
            placeholder: t("model"),
            list: choices,
            value: model,
            onChange: (e) => setModel(e.target.value)
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("datalist", { id: choices, children: agent === member.agent && member.choices?.map((c) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("option", { value: c.id, children: c.name }, c.id)) }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Action, { type: "submit", children: t("switch") })
      ]
    }
  );
}
function MemberDetail({ member: m, state, act, openMember, back, t }) {
  const [limit, setLimit] = (0, import_react4.useState)(80);
  const active = state.run.status === "active";
  const posts = (0, import_react4.useMemo)(
    () => state.posts.filter((p) => p.from === m.id || p.to.includes(m.id)),
    [state.posts, m.id]
  );
  const trace = state.traces[m.id] || [];
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { className: "pod-detail", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Action, { onClick: back, children: t("back") }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("h3", { children: m.id }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "pod-meta", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "data-role": m.role, children: t(m.role) }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: m.agent }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { children: m.activeModel || m.model || t("default") }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("span", { "data-status": m.status, children: t(m.status) }),
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("span", { children: [
        t("turns"),
        " \xB7 ",
        m.turns
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { children: m.brief }),
    m.worktree && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("code", { children: m.worktree }),
    m.activity && m.activity !== m.brief && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { children: [
      t("activity"),
      " \xB7 ",
      m.activity
    ] }),
    m.error && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { role: "alert", className: "pod-warning", children: m.error }),
    active && m.role !== "monitor" && ["waiting", "paused"].includes(m.status) && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(SwitchRuntime, { member: m, adapters: state.adapters, act, t }, m.agent + ":" + m.model),
    active && m.role === "worker" && m.status !== "retired" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Confirm, { t, label: t("retire"), perform: () => act({ op: "retire", id: m.id }) }),
    active && m.role !== "monitor" && m.status !== "retired" && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
      Composer,
      {
        t,
        label: t("direct"),
        placeholder: "@" + m.id,
        submit: (text) => act({ op: "post", to: [m.id], private: true, text })
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("details", { className: "pod-traces", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("summary", { children: [
        t("history"),
        " \xB7 ",
        trace.length
      ] }),
      trace.slice(-limit).map((record, i) => /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("strong", { children: [
          "#",
          record.turn,
          " \xB7 ",
          record.kind
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("br", {}),
        record.text
      ] }, i)),
      trace.length > limit && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Action, { onClick: () => setLimit(limit + 80), children: t("earlier") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("h4", { children: [
      t("conversation"),
      " \xB7 ",
      posts.length
    ] }),
    posts.length > limit && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Action, { onClick: () => setLimit(limit + 80), children: t("earlier") }),
    posts.slice(-limit).map((p) => /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(Post, { post: p, members: state.members, openMember, t }, p.n))
  ] });
}

// src/desktop/live.js
function applyBatch(previous, { snapshot, events }) {
  if (snapshot) return snapshot;
  if (!previous) throw new Error("Missing initial board snapshot");
  if (!events.length) return previous;
  const next = { ...previous };
  for (const event of events) {
    if (event.seq !== next.seq + 1) throw new Error("Board updates arrived out of order");
    const id = event.data.id;
    switch (event.type) {
      case "run":
        if (next.run === previous.run) next.run = { ...previous.run };
        break;
      case "post":
        if (next.posts === previous.posts) next.posts = [...previous.posts];
        break;
      case "member":
      case "trace":
      case "request": {
        const field = { member: "members", request: "requests", trace: "traces" }[event.type];
        if (next[field] === previous[field]) next[field] = { ...previous[field] };
        if (next[field][id] !== void 0 && next[field][id] === previous[field][id]) {
          next[field][id] = field === "traces" ? [...next[field][id]] : { ...next[field][id] };
        }
      }
    }
    reduceEvent(next, event);
  }
  return next;
}

// src/desktop/Panel.jsx
var import_jsx_runtime5 = require("react/jsx-runtime");
function Mission({ state, act, t }) {
  const [view, setView] = (0, import_react5.useState)("board");
  const [member, openMember] = (0, import_react5.useState)(null);
  const posts = (0, import_react5.useMemo)(() => state.posts.filter((p) => !p.private), [state.posts]);
  const roster = Object.values(state.members);
  const blocked = roster.filter((m) => m.status === "paused");
  const { run } = state;
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)(import_jsx_runtime5.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("header", { className: "pod-header", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "pod-meta", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { "data-status": run.status, children: t(run.status) }),
        run.demo && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { children: t("demo") }),
        state.archive && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { children: t("archive") }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("time", { children: formatTime(run.started) })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("h2", { children: run.task }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "pod-meta", children: [
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { children: [
          roster.length,
          " ",
          t("membersCount")
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { children: [
          posts.length,
          " ",
          t("posts")
        ] })
      ] })
    ] }),
    blocked.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "pod-warning", children: [
      t("blocked"),
      " \xB7",
      " ",
      blocked.map((m) => /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Action, { onClick: () => openMember(m.id), children: m.id }, m.id))
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Requests, { state, act, t }),
    run.result && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("details", { className: "pod-result", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("summary", { children: t("outcome") }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { children: run.result })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("nav", { "aria-label": t("title"), className: "pod-nav", children: ["board", "members", "graph"].map((key) => /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
      Action,
      {
        variant: "ghost",
        "aria-current": !member && view === key ? "page" : void 0,
        onClick: () => {
          openMember(null);
          setView(key);
        },
        children: t(key)
      },
      key
    )) }),
    member && state.members[member] ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
      MemberDetail,
      {
        member: state.members[member],
        state,
        act,
        t,
        openMember,
        back: () => openMember(null)
      },
      member
    ) : view === "members" ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Members, { members: state.members, openMember, t }) : view === "graph" ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Graph, { members: state.members, posts, openMember, t }) : /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Board, { state, posts, openMember, act, t }),
    run.status === "active" && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("footer", { children: /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Confirm, { t, label: t("stop"), perform: () => act({ op: "stop" }) }) })
  ] });
}
function LiveMission({ request, sessionId, runId, t }) {
  const [state, publish] = (0, import_react5.useState)(null);
  const [problem, report] = (0, import_react5.useState)("");
  const [generation, retry] = (0, import_react5.useState)(0);
  (0, import_react5.useEffect)(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let current, timer;
    let retries = 0;
    async function watch() {
      do {
        let batch;
        try {
          batch = await request("watch", { runId, cursor: current?.seq }, signal);
        } catch (error) {
          if (signal.aborted) return;
          if (!(error instanceof TypeError) && !(error.status >= 500)) throw error;
          report(t("reconnecting"));
          timer = setTimeout(
            () => {
              void watch().catch(onError);
            },
            Math.min(8e3, 500 * 2 ** Math.min(retries++, 4))
          );
          return;
        }
        if (retries) {
          retries = 0;
          report("");
        }
        if (signal.aborted) return;
        current = applyBatch(current, batch);
        publish(current);
        if (batch.done) return;
      } while (!signal.aborted);
    }
    const onError = (e) => {
      if (!signal.aborted) report(e.message);
    };
    void watch().catch(onError);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId, runId, generation, request]);
  async function act(action) {
    try {
      await request("control", { runId: state.run.id, action });
      report("");
      return true;
    } catch (error) {
      report(error.message);
      return false;
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("section", { className: "dsh-pod-panel", "aria-label": t("title"), children: [
    problem && /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "pod-warning", role: "alert", children: [
      problem,
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
        Action,
        {
          onClick: () => {
            report("");
            retry((n) => n + 1);
          },
          children: t("retry")
        }
      )
    ] }),
    state ? /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Mission, { state, act, t }, state.run.id) : !problem && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { role: "status", children: t("loading") })
  ] });
}
function Panel({ sessionId, useTabInfo, request, t }) {
  const { tab } = useTabInfo();
  const runId = tab.navigation.params?.runId;
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(
    LiveMission,
    {
      sessionId,
      runId,
      request,
      t
    },
    sessionId + "/" + (runId || "")
  );
}

// src/desktop/locale.js
var labels = {
  title: ["Pod war room", "\u9CB8\u7FA4\u6218\u60C5\u5BA4"],
  openBoard: ["Open war room", "\u6253\u5F00\u9CB8\u7FA4\u6218\u60C5\u5BA4"],
  guide: ["Follow the team in this conversation", "\u67E5\u770B\u5F53\u524D\u4F1A\u8BDD\u91CC\u7684\u9CB8\u7FA4\u534F\u4F5C"],
  board: ["Message board", "\u7559\u8A00\u677F"],
  members: ["Members", "\u6210\u5458"],
  graph: ["Handoffs", "\u4EA4\u63A5\u56FE"],
  loading: ["Opening war room\u2026", "\u6B63\u5728\u6253\u5F00\u6218\u60C5\u5BA4\u2026"],
  retry: ["Retry", "\u91CD\u8BD5"],
  demo: ["Offline demo", "\u79BB\u7EBF\u6F14\u793A"],
  live: ["Live", "\u5B9E\u65F6"],
  archive: ["Archive", "\u5B58\u6863"],
  outcome: ["Mission outcome", "\u4EFB\u52A1\u7ED3\u8BBA"],
  reconnecting: ["Reconnecting\u2026", "\u6B63\u5728\u91CD\u8FDE\u2026"],
  active: ["In session", "\u534F\u4F5C\u4E2D"],
  complete: ["Complete", "\u5DF2\u5B8C\u6210"],
  stopped: ["Stopped", "\u5DF2\u505C\u6B62"],
  interrupted: ["Interrupted", "\u5DF2\u4E2D\u65AD"],
  working: ["Working", "\u5DE5\u4F5C\u4E2D"],
  queued: ["Queued", "\u6392\u961F\u4E2D"],
  paused: ["Paused", "\u5DF2\u6682\u505C"],
  waiting: ["Standing by", "\u5F85\u547D"],
  approval: ["Needs input", "\u7B49\u5F85\u7B54\u590D"],
  retired: ["Retired", "\u5DF2\u9000\u5F79"],
  coordinator: ["Coordinator", "\u534F\u8C03\u8005"],
  verifier: ["Verifier", "\u9A8C\u8BC1\u8005"],
  monitor: ["Monitor", "\u76D1\u63A7\u8005"],
  worker: ["Worker", "\u6267\u884C\u8005"],
  search: ["Search posts", "\u641C\u7D22\u7559\u8A00"],
  all: ["All members", "\u5168\u90E8\u6210\u5458"],
  follow: ["Follow", "\u8DDF\u968F\u6700\u65B0"],
  earlier: ["Load earlier", "\u52A0\u8F7D\u66F4\u65E9\u8BB0\u5F55"],
  empty: ["No matching posts.", "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u7559\u8A00\u3002"],
  posts: ["Shared posts", "\u5171\u4EAB\u7559\u8A00"],
  message: ["Post to the board", "\u516C\u5F00\u7559\u8A00"],
  mentionRecipients: ["Mention a recipient", "\u9009\u62E9\u8981\u63D0\u53CA\u7684\u6536\u4EF6\u4EBA"],
  mentionGroup: ["Group", "\u6210\u5458\u7EC4"],
  noMentions: ["No matching recipients.", "\u6CA1\u6709\u5339\u914D\u7684\u6536\u4EF6\u4EBA\u3002"],
  direct: ["Direct message", "\u79C1\u4FE1"],
  send: ["Send", "\u53D1\u9001"],
  target: ["Message the coordinator or @mention a member", "\u53D1\u7ED9\u534F\u8C03\u8005\uFF0C\u6216 @ \u6307\u5B9A\u6210\u5458"],
  newFor: ["Unread for", "\u672A\u8BFB\u5206\u754C"],
  searchMembers: ["Find a member", "\u641C\u7D22\u6210\u5458"],
  noMembers: ["No matching members.", "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u6210\u5458\u3002"],
  back: ["Back", "\u8FD4\u56DE"],
  turns: ["Turns", "\u8F6E\u6B21"],
  history: ["Turn history", "\u8F6E\u6B21\u8BB0\u5F55"],
  conversation: ["Conversation", "\u6210\u5458\u5BF9\u8BDD"],
  runtime: ["Agent runtime", "Agent \u8FD0\u884C\u65F6"],
  model: ["Model ID", "\u6A21\u578B ID"],
  default: ["Profile default", "\u9ED8\u8BA4\u6A21\u578B"],
  switch: ["Switch runtime", "\u5207\u6362\u8FD0\u884C\u65F6"],
  retire: ["Retire member", "\u9000\u5F79\u6210\u5458"],
  confirm: ["Confirm", "\u786E\u8BA4"],
  cancel: ["Cancel", "\u53D6\u6D88"],
  reply: ["Reply", "\u7B54\u590D"],
  dismiss: ["Dismiss", "\u7565\u8FC7"],
  waitingFor: ["Needs your input", "\u7B49\u5F85\u4F60\u5904\u7406"],
  play: ["Play", "\u64AD\u653E"],
  pause: ["Pause", "\u6682\u505C"],
  replay: ["Replay through post", "\u56DE\u653E\u5230\u6307\u5B9A\u7559\u8A00"],
  noHand: ["Waiting for the first handoff.", "\u7B49\u5F85\u9996\u6B21\u4EA4\u63A5\u3002"],
  stop: ["Stop mission", "\u505C\u6B62\u4EFB\u52A1"],
  blocked: ["Needs attention", "\u5F85\u5904\u7406"],
  error: ["Error", "\u9519\u8BEF"],
  assignment: ["Assignment", "\u804C\u8D23"],
  activity: ["Current activity", "\u5F53\u524D\u6D3B\u52A8"],
  membersCount: ["members", "\u540D\u6210\u5458"]
};
var dictionaries = Object.fromEntries(
  ["en", "zh"].map((locale, i) => [
    locale,
    Object.fromEntries(Object.entries(labels).map(([name, pair]) => [name, pair[i]]))
  ])
);

// src/desktop/panel.css
var panel_default = ".dsh-pod-panel {\n  --pod-ink: #eef6f7;\n  --pod-muted: #aec1cd;\n  --pod-line: #304957;\n  --pod-bg: #0d1e2b;\n  --pod-mint: #a6efce;\n  --pod-amber: #f2ce8c;\n  --dsw-alias-label-primary: var(--pod-ink);\n  --dsw-alias-label-tertiary: var(--pod-muted);\n  --dsw-alias-label-primary-foreground: #09241d;\n  --dsw-alias-button-primary-fill: var(--pod-mint);\n  --dsw-alias-button-primary-hover: #c6f8e2;\n  --dsw-alias-interactive-bg-hover: #203846;\n  --dsw-alias-interactive-bg-active: #294653;\n  --dsw-alias-bg-layer-1: #102634;\n  --dsw-alias-border-l4: var(--pod-line);\n  --dsw-alias-border-l3: #527083;\n  --dsw-alias-state-business-primary: var(--pod-mint);\n  box-sizing: border-box;\n  height: 100%;\n  width: 100%;\n  min-width: 0;\n  min-height: 0;\n  overflow: auto;\n  container-type: inline-size;\n  color-scheme: dark;\n  color: var(--pod-ink);\n  background: var(--pod-bg);\n  font-family: inherit;\n  font-size: 14px;\n  line-height: 1.55;\n  padding: 18px;\n  scrollbar-color: #466574 var(--pod-bg);\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel *,\n.dsh-pod-panel *::before,\n.dsh-pod-panel *::after {\n  box-sizing: border-box;\n}\n.dsh-pod-panel :focus-visible {\n  outline: 2px solid var(--pod-mint);\n  outline-offset: 2px;\n}\n.dsh-pod-panel ::selection {\n  color: #08251e;\n  background: var(--pod-mint);\n}\n.dsh-pod-panel :is(p, h2, h3, h4, pre) {\n  margin: 0;\n}\n.dsh-pod-panel h2 {\n  font-size: clamp(19px, 5cqi, 31px);\n  line-height: 1.21;\n  letter-spacing: -0.025em;\n  margin: 7px 0;\n  font-weight: 620;\n}\n.dsh-pod-panel h3 {\n  font-size: 21px;\n  color: var(--pod-ink);\n}\n.dsh-pod-panel h4 {\n  font-size: 14px;\n  margin-top: 8px;\n}\n.dsh-pod-panel :is(p, pre, code) {\n  white-space: pre-wrap;\n}\n.dsh-pod-panel :is(select, textarea) {\n  font: inherit;\n  font-size: 13px;\n  color: var(--pod-ink);\n  background: #102634;\n  border: 1px solid var(--pod-line);\n  border-radius: 6px;\n  padding: 5px 8px;\n  max-width: 100%;\n}\n.dsh-pod-panel textarea {\n  display: block;\n  width: 100%;\n  resize: vertical;\n  caret-color: var(--pod-mint);\n}\n.dsh-pod-panel textarea::placeholder {\n  color: var(--pod-muted);\n}\n.dsh-pod-panel :is(.pod-meta, .pod-byline, .pod-tools, .pod-actions, .pod-playback) {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  flex-wrap: wrap;\n}\n.dsh-pod-panel .pod-meta {\n  color: var(--pod-muted);\n  font-size: 12px;\n  gap: 12px;\n  font-variant-numeric: tabular-nums;\n}\n.dsh-pod-panel .pod-header {\n  margin-bottom: 14px;\n}\n.dsh-pod-panel [data-status='complete'],\n.dsh-pod-panel [data-status='active'],\n.dsh-pod-panel [data-role='coordinator'] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel [data-status='paused'],\n.dsh-pod-panel [data-status='approval'],\n.dsh-pod-panel [data-role='monitor'] {\n  color: var(--pod-amber);\n}\n.dsh-pod-panel [data-role='worker'] {\n  color: #96d4fa;\n}\n.dsh-pod-panel [data-role='verifier'] {\n  color: #cbbcf5;\n}\n.dsh-pod-panel .pod-header [data-status] {\n  font-weight: 650;\n}\n.dsh-pod-panel .pod-header [data-status]::before {\n  content: '';\n  display: inline-block;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  margin-right: 5px;\n  background: currentColor;\n}\n.dsh-pod-panel .pod-nav {\n  display: flex;\n  gap: 2px;\n  border-bottom: 1px solid var(--pod-line);\n  margin: 10px 0 12px;\n}\n.dsh-pod-panel .pod-nav button {\n  border-radius: 0;\n  height: 36px;\n}\n.dsh-pod-panel .pod-nav [aria-current] {\n  box-shadow: inset 0 -2px var(--pod-mint);\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-tools {\n  margin: 9px 0;\n}\n.dsh-pod-panel .pod-tools > span:first-child {\n  flex: 1 1 120px;\n  min-width: 80px;\n}\n.dsh-pod-panel .pod-tools select {\n  min-width: 0;\n  max-width: 46%;\n}\n.dsh-pod-panel .pod-tools [aria-pressed='true'] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-feed {\n  max-height: clamp(220px, 46vh, 680px);\n  min-height: 80px;\n  overflow: auto;\n  scrollbar-gutter: stable;\n  padding-right: 6px;\n}\n.dsh-pod-panel .pod-post {\n  padding: 12px 0;\n  border-bottom: 1px solid var(--pod-line);\n}\n.dsh-pod-panel .pod-post p {\n  margin-top: 4px;\n  font-size: 14px;\n  line-height: 1.55;\n}\n.dsh-pod-panel .pod-byline {\n  font-size: 12px;\n  gap: 5px;\n  color: var(--pod-muted);\n}\n.dsh-pod-panel .pod-byline time {\n  margin-left: auto;\n  font-variant-numeric: tabular-nums;\n}\n.dsh-pod-panel .pod-name {\n  appearance: none;\n  border: 0;\n  background: none;\n  padding: 1px 0;\n  color: var(--pod-ink);\n  cursor: pointer;\n  font: inherit;\n  font-weight: 650;\n}\n.dsh-pod-panel .pod-name:hover {\n  text-decoration: underline;\n}\n.dsh-pod-panel :is(.pod-unread, .pod-muted) {\n  color: var(--pod-muted);\n  font-size: 12px;\n  padding: 8px 0;\n}\n.dsh-pod-panel .pod-compose {\n  display: grid;\n  justify-items: end;\n  gap: 6px;\n  margin-top: 12px;\n}\n.dsh-pod-panel .pod-compose label {\n  width: 100%;\n  font-size: 12px;\n  color: var(--pod-muted);\n}\n.dsh-pod-panel .pod-directory {\n  display: grid;\n  gap: 3px;\n}\n.dsh-pod-panel .pod-member {\n  width: 100%;\n  display: grid;\n  grid-template-columns: 1fr auto;\n  align-items: center;\n  gap: 2px 12px;\n  padding: 10px 0;\n  font: inherit;\n  text-align: left;\n  border: 0;\n  border-bottom: 1px solid var(--pod-line);\n  background: transparent;\n  color: var(--pod-muted);\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-member strong {\n  grid-column: 1;\n  grid-row: 1;\n  color: var(--pod-ink);\n  font-size: 15px;\n}\n.dsh-pod-panel .pod-member .pod-role {\n  grid-column: 2;\n  grid-row: 1;\n}\n.dsh-pod-panel .pod-member span {\n  font-size: 12px;\n}\n.dsh-pod-panel .pod-member :last-child {\n  text-align: right;\n}\n.dsh-pod-panel .pod-member:hover {\n  background: #162e3c;\n}\n.dsh-pod-panel .pod-detail {\n  display: grid;\n  gap: 9px;\n  justify-items: start;\n}\n.dsh-pod-panel .pod-detail > :is(form, article, details) {\n  width: 100%;\n}\n.dsh-pod-panel :is(.pod-result, .pod-traces) {\n  padding: 8px 0;\n  border-block: 1px solid var(--pod-line);\n}\n.dsh-pod-panel summary {\n  font-weight: 600;\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-result summary {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel details p {\n  margin-top: 8px;\n}\n.dsh-pod-panel :is(.pod-warning, .pod-request) {\n  color: var(--pod-amber);\n  padding: 10px;\n  background: #2a2a24;\n  border-radius: 6px;\n  margin: 7px 0;\n}\n.dsh-pod-panel .pod-request :is(textarea, pre, p, .pod-actions) {\n  margin-top: 6px;\n}\n.dsh-pod-panel .pod-graph svg {\n  display: block;\n  width: 100%;\n  max-height: 47vh;\n  fill: var(--pod-ink);\n}\n.dsh-pod-panel .pod-graph svg g[role='button'] {\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-playback {\n  flex-wrap: nowrap;\n}\n.dsh-pod-panel .pod-playback input {\n  flex: 1;\n  width: 0;\n  accent-color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-graph p {\n  margin: 8px 0;\n}\n.dsh-pod-panel footer {\n  margin-top: 14px;\n}\n@container (min-width: 650px) {\n  .dsh-pod-panel .pod-member {\n    grid-template-columns: minmax(100px, 1fr) 95px 100px 110px;\n    gap: 12px;\n  }\n  .dsh-pod-panel .pod-feed {\n    max-height: 54vh;\n  }\n}\n\n.pod-chat-entry {\n  max-width: 100%;\n  min-width: 0;\n}\n.pod-chat-entry > :is(svg, span:first-of-type) {\n  flex-shrink: 0;\n}\n.pod-chat-task {\n  max-inline-size: 26ch;\n  color: var(--dsw-alias-label-secondary, inherit);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-weight: normal;\n}\n";

// src/web/mentions.css
var mentions_default = ".pod-mention-field {\n  position: relative;\n  width: 100%;\n  min-width: 0;\n}\n.pod-mention-menu {\n  position: absolute;\n  z-index: 3;\n  inset-inline: 0;\n  bottom: calc(100% + 5px);\n  padding: 3px;\n  color: #eef6f7;\n  background: #102634;\n  border: 1px solid #527083;\n  border-radius: 6px;\n  font-size: 13px;\n  line-height: 1.4;\n}\n.pod-mention-menu[hidden],\n.pod-mention-menu [hidden] {\n  display: none;\n}\n.pod-mention-menu [role='listbox'] {\n  position: relative;\n  max-height: min(210px, 32vh);\n  overflow-y: auto;\n  overscroll-behavior: contain;\n}\n.pod-mention-menu [role='option'] {\n  appearance: none;\n  width: 100%;\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  text-align: start;\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  flex-wrap: wrap;\n  gap: 2px 10px;\n  padding: 7px 9px;\n  border-radius: 4px;\n  cursor: pointer;\n  overflow-wrap: anywhere;\n}\n.pod-mention-menu [role='option']:hover {\n  background: #203846;\n}\n.pod-mention-menu [aria-selected='true'] {\n  background: #294653;\n  color: #a6efce;\n}\n.pod-mention-menu small,\n.pod-mention-menu [role='status'] {\n  font-size: 12px;\n  color: #aec1cd;\n}\n.pod-mention-menu [role='status'] {\n  padding: 7px 9px;\n}\n";

// src/desktop/index.jsx
var import_jsx_runtime6 = require("react/jsx-runtime");
var kind = "dsh-pod";
var commandResult = /^DSH Pod · (Mission|War room) · ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/;
var inject = ["commandUi", "locale", "sidebarRight", "sidebarRightTabs", "slots"];
function PodIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "svg",
    {
      viewBox: "0 0 24 24",
      width: "20",
      height: "20",
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "1.6",
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M3 11c4 .3 6-1 9-4 3 3 5 4.3 9 4-1 5-4 7-9 7s-8-2-9-7Z" }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("path", { d: "M8 12c1 1 2.3 1.5 4 1.5s3-.5 4-1.5" })
      ]
    }
  );
}
function PodCommand({ node, openBoard, t }) {
  const result = node.outcome;
  const match = result?.kind === "success" && commandResult.exec(result.text ?? "");
  if (match) {
    const mission = node.args?.trim();
    const isBoardCommand = mission === "board";
    const entry = /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(Action, { className: "pod-chat-entry", onClick: () => openBoard(match[2]), children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(PodIcon, {}),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: t("openBoard") }),
      mission && !isBoardCommand && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "pod-chat-task", title: mission, children: mission })
    ] });
    if (match[1] === "War room")
      return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("summary", { children: [
          "/pod ",
          mission
        ] }),
        entry
      ] });
    return entry;
  }
  if (!result?.text) return /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("code", { children: "/pod" });
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("details", { open: result.kind === "error", children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("summary", { children: [
      "/pod ",
      node.args
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { style: { whiteSpace: "pre-wrap" }, children: result.text })
  ] });
}
function apply(ctx) {
  ctx.effect(() => ctx.locale.register(kind, dictionaries), "dsh-pod labels");
  const t = ctx.locale.bind(kind);
  ctx.effect(() => {
    const sheet = document.createElement("style");
    sheet.textContent = panel_default + "\n" + mentions_default;
    document.head.append(sheet);
    return () => sheet.remove();
  }, "dsh-pod panel styles");
  ctx.effect(
    () => ctx.sidebarRightTabs.register({
      id: kind,
      kind,
      priority: "extension",
      title: () => t("title"),
      guide: [
        { id: kind, order: 55, title: () => t("title"), description: () => t("guide"), icon: PodIcon }
      ]
    }),
    "dsh-pod sidebar tab"
  );
  ctx.slots.inject(
    "sidebar.right.pane.tab",
    () => ctx.slots.register(
      {
        name: "sidebar.right.pane.tab",
        key: kind,
        locale: kind,
        inject: (sessionId) => ({
          request: async (method, payload, signal) => {
            const response = await fetch(new URL("api/dsh-pod/" + method, document.baseURI), {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ ...payload, sessionId }),
              signal
            });
            if (!response.ok) {
              const detail = await response.json().catch(() => ({}));
              throw Object.assign(new Error(detail.error || "Harness returned " + response.status), {
                status: response.status
              });
            }
            return response.json();
          }
        })
      },
      Panel
    )
  );
  const openBoard = (sessionId, runId) => ctx.sidebarRight.openTabIn(sessionId, kind, { params: { runId } });
  ctx.slots.inject(
    "conversation.chat.commandview",
    () => ctx.slots.register(
      {
        name: "conversation.chat.commandview",
        key: "pod",
        locale: kind,
        inject: (sessionId) => ({ openBoard: (runId) => openBoard(sessionId, runId) })
      },
      PodCommand
    )
  );
  ctx.on("command/executed", (sessionId, command, result) => {
    if (command !== "pod" || result.kind !== "success" || typeof result.text !== "string") return;
    const match = commandResult.exec(result.text);
    if (match?.[1] === "War room") openBoard(sessionId, match[2]);
  });
}
return module.exports; } });

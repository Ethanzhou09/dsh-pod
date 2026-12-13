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
var import_react9 = require("react");

// src/desktop/Board.jsx
var import_react2 = require("react");
var import_dsh_client_ui_primitives2 = require("@deepseek-ai/dsh-client-ui-primitives");

// src/web/interaction.js
function createDrafts() {
  const empty = { text: "", sending: false };
  const entries = /* @__PURE__ */ new Map();
  const attempts = /* @__PURE__ */ new Map();
  const listeners = /* @__PURE__ */ new Set();
  const read = (key) => entries.get(key) ?? empty;
  function write(key, value) {
    if (value.sending || value.text) entries.set(key, value);
    else entries.delete(key);
    for (const listener of listeners) listener(key);
  }
  return {
    read,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    edit(key, text) {
      if (read(key).text !== text) attempts.delete(key);
      write(key, { text, sending: read(key).sending });
    },
    async send(key, submit) {
      const { text, sending } = read(key);
      if (sending || !text.trim()) return false;
      const messageId = attempts.get(key) ?? crypto.randomUUID();
      attempts.set(key, messageId);
      write(key, { text, sending: true });
      let sent = false;
      try {
        sent = await submit(text.trim(), messageId);
        return sent;
      } finally {
        const current = read(key).text;
        const confirmed = sent && attempts.get(key) === messageId;
        if (confirmed) attempts.delete(key);
        write(key, { text: confirmed ? "" : current, sending: false });
      }
    }
  };
}
function draftPost(text, messageId, route, recipient) {
  return {
    op: "post",
    messageId,
    text,
    to: recipient ? [recipient] : route.to,
    private: Boolean(recipient),
    expectedRecipients: recipient ? [recipient] : route.recipients
  };
}
function submitShortcut(event) {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing || event.keyCode === 229 || event.repeat)
    return;
  event.preventDefault();
  event.stopPropagation();
  event.target.form.requestSubmit();
}
function revealComposer({ currentTarget }) {
  if (currentTarget.open) currentTarget.closest("form").scrollIntoView({ block: "nearest" });
}
var messageLimit = 64e3;
function sizeWarning(text, t) {
  return text.length > messageLimit ? t("tooLong") + " " + (text.length - messageLimit) : "";
}
function deliveryFeedback({ text, members, recipient, route, paused }, t) {
  const length = sizeWarning(text, t);
  if (length) return { warning: true, hint: length, valid: false };
  if (route?.picking) return { warning: false, hint: t("chooseTarget"), valid: false };
  const targets = recipient ? [recipient] : route?.recipients ?? [];
  const retry = targets.filter((id) => members[id]?.status === "paused");
  const notes = [];
  if (route?.unmatched.length) {
    notes.push(t("unmatched") + " @" + route.unmatched.join(", @"));
    if (!targets.length) notes.push(t("checkTarget"));
  }
  if (retry.length > 3) notes.push(t("retryMany") + " \xB7 " + retry.length + " " + t("membersCount"));
  else if (retry.length) notes.push(t("retryOnSend") + " @" + retry.join(", @"));
  if (paused && targets.length) notes.push(t("deliverOnResume"));
  if (text.length > 6e4) notes.push(text.length + " / " + messageLimit);
  return {
    groupPreview: targets.length > 3 ? {
      summary: t("notify") + " " + targets.length + " " + t("recipients"),
      names: targets.map((id) => "@" + id + (members[id]?.status === "paused" ? " \xB7 " + t("paused") : "")).join("\n")
    } : void 0,
    warning: Boolean(route?.unmatched.length || retry.length),
    hint: notes.join(" \xB7 ") || t("sendHint"),
    valid: Boolean(text.trim() && targets.length)
  };
}
function searchExpression(term, flags) {
  if (/^[@＠][a-z][a-z0-9-]{0,31}$/i.test(term))
    return {
      id: term.slice(1).toLowerCase(),
      pattern: new RegExp("(?<![a-z0-9_.+-])[@\uFF20]" + term.slice(1) + "(?![\\w-])", flags)
    };
  if (term.length > 256) return {};
  const literal = term.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  return { pattern: new RegExp(literal, flags) };
}
function postMatcher(query) {
  const term = query.trim();
  if (!term) return () => true;
  if (/^#\d+$/.test(term)) {
    const number = Number(term.slice(1));
    return (post) => post.n === number;
  }
  const { id, pattern } = searchExpression(term, "i");
  if (id) return (post) => post.from === id || post.to.includes(id) || pattern.test(post.text);
  const needle = term.toLowerCase();
  const matches = pattern ? (value) => pattern.test(value) : (value) => value.toLowerCase().includes(needle);
  return (post) => matches(post.text) || matches(post.from) || post.to.some(matches);
}
function matchParts(text, query) {
  const term = query?.trim();
  if (!term || /^#\d+$/.test(term)) return [text];
  const { pattern } = searchExpression(term, "gi");
  if (!pattern) return [text];
  const parts = [];
  let offset = 0;
  for (const hit of text.matchAll(pattern)) {
    parts.push(text.slice(offset, hit.index), hit[0]);
    offset = hit.index + hit[0].length;
    if (parts.length >= 48) break;
  }
  parts.push(text.slice(offset));
  return parts;
}
function postContext(n, top) {
  return { n, top, before: 12, after: 12 };
}
function centerPost(feed, n) {
  const row = feed.querySelector('[data-post="' + n + '"]');
  if (!row) return;
  const box = row.getBoundingClientRect();
  const margin = Math.max(0, (feed.clientHeight - box.height) / 2);
  feed.scrollTop += box.top - feed.getBoundingClientRect().top - margin;
  feed.focus({ preventScroll: true });
}
function feedWindow(posts, { query, member, until, limit, context, privateOnly }) {
  if (context) {
    const index = posts.findIndex((post) => post.n === context.n);
    if (index < 0) return { visible: [] };
    const start2 = Math.max(0, index - context.before);
    const end2 = Math.min(posts.length, index + 1 + context.after);
    return { visible: posts.slice(start2, end2), earlier: start2, later: posts.length - end2 };
  }
  const match = postMatcher(query);
  const matches = !query.trim() && !member && !privateOnly ? posts : posts.filter(
    (post) => (!privateOnly || post.private) && (!member || post.from === member || post.to.includes(member)) && match(post)
  );
  const end = until == null ? matches.length : matches.findLastIndex((p) => p.n <= until) + 1;
  const start = Math.max(0, end - limit);
  return {
    visible: matches.slice(start, end),
    earlier: start,
    incoming: matches.length - end,
    total: matches.length
  };
}
function memberDirectory(roster, { query, status }, t) {
  const term = query.trim().toLowerCase();
  const names = /^[@＠]/.test(term);
  const matches = !term ? roster : roster.filter(
    (m) => names ? [m.id, m.group].some((value) => value?.includes(term.slice(1))) : [
      m.id,
      m.agent,
      m.group,
      m.brief,
      m.role,
      t(m.role),
      m.activeModel,
      m.model,
      m.status,
      t(m.status)
    ].join(" ").toLowerCase().includes(term)
  );
  const counts = /* @__PURE__ */ new Map([["", matches.length]]);
  for (const m of matches) counts.set(m.status, (counts.get(m.status) ?? 0) + 1);
  if (status && !counts.has(status)) counts.set(status, 0);
  const visible = status ? matches.filter((m) => m.status === status) : matches;
  return { visible, counts };
}
function approvalReader(item, load, publish) {
  const controller = new AbortController();
  let current = { page: 0, detail: item.detail };
  let busy = false;
  async function read(page) {
    if (busy || controller.signal.aborted || page < 0 || page >= item.detailPages) return;
    busy = true;
    publish({ ...current, busy });
    try {
      const { detail } = page === 0 ? item : await load({ id: item.id, page }, controller.signal);
      if (controller.signal.aborted) return;
      current = { page, detail };
      publish(current);
    } catch (error) {
      if (!controller.signal.aborted) publish({ ...current, error: error.message });
    } finally {
      busy = false;
    }
  }
  return { read, close: () => controller.abort() };
}

// src/desktop/common.jsx
var import_react = require("react");
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");

// src/journal-view.js
function reduceEvent(state, event) {
  const { type, data } = event;
  if (type === "run") Object.assign(state.run, data);
  if (type === "member") Object.assign(state.members[data.id] ??= {}, data);
  if (type === "post") state.posts.push(data);
  if (type === "request") {
    if (state.traceCounts && data.status === "resolved") delete state.requests[data.id];
    else Object.assign(state.requests[data.id] ??= {}, data);
  }
  if (type === "trace") (state.traces[data.id] ??= []).push(data);
  if (type === "trace-count") state.traceCounts[data.id] = (state.traceCounts[data.id] ?? 0) + 1;
  state.seq = event.seq;
  return state;
}
function mentionedNames(text) {
  return [...text.matchAll(/(?<![A-Za-z0-9_.+-])[@＠]([a-z][a-z0-9-]*(?![\w-])|[\p{L}\p{N}\p{M}_-]+)/gu)].map(
    (match) => match[1]
  );
}
function resolveRecipients(members, from, to, text) {
  const roster = Object.values(members);
  const recipients = /* @__PURE__ */ new Set();
  const unmatched = [];
  for (const tag of /* @__PURE__ */ new Set([...to, ...mentionedNames(text)])) {
    if (tag === "user" && from !== "user") {
      recipients.add("user");
      continue;
    }
    const matches = roster.filter((m) => tag === "all" || m.id === tag || m.group === tag);
    if (!matches.length && to.includes(tag)) throw new Error("Unknown recipient: " + tag);
    const available = matches.filter((m) => m.id !== from && m.role !== "monitor" && m.status !== "retired");
    if (!available.length) unmatched.push(tag);
    for (const member of available) recipients.add(member.id);
  }
  return { recipients: [...recipients], unmatched };
}
function publicRoute(members, text) {
  const picking = /(?<![A-Za-z0-9_.+-])[@＠]\s*$/.test(text);
  const to = picking || mentionedNames(text).length ? [] : ["coordinator"];
  const route = resolveRecipients(members, "user", to, text);
  return { to, ...route, ...picking && { picking: true } };
}
function formatDuration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1e3));
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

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
  const listen = (node2, name, handler) => node2.addEventListener(name, handler, { signal: listeners.signal });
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
    if (input.readOnly || input !== input.ownerDocument.activeElement || composing) return close();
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
function Duration({ start, end, deadline, label, title = label }) {
  const [now, setNow] = (0, import_react.useState)(Date.now);
  (0, import_react.useEffect)(() => {
    if (end != null) return;
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const timer = setInterval(tick, 1e3);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [end]);
  const ms = deadline != null ? Math.ceil((deadline - now) / 1e3) * 1e3 : (end ?? now) - start;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { title, children: [
    label,
    " ",
    formatDuration(ms)
  ] });
}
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
function useDraft(drafts, scope) {
  const draft = (0, import_react.useSyncExternalStore)(drafts.subscribe, () => drafts.read(scope));
  const edit = (0, import_react.useCallback)((value) => drafts.edit(scope, value), [drafts, scope]);
  return { ...draft, edit };
}
function Composer({ label, placeholder, submit, t, members, drafts, recipient, readOnly, paused }) {
  const scope = recipient ? "dm:" + recipient : "board";
  const { text, sending, edit } = useDraft(drafts, scope);
  const input = (0, import_react.useRef)(null);
  const id = (0, import_react.useId)();
  if (readOnly) {
    if (!text.trim()) return null;
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-compose", children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { htmlFor: id, role: "status", children: [
        label,
        recipient && " \xB7 @" + recipient,
        " \xB7 ",
        t(sending ? "sending" : "unsent")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("textarea", { id, readOnly: true, value: text, rows: 2, onFocus: (e) => e.target.select() })
    ] });
  }
  const route = !recipient && text.length <= messageLimit && text.trim() ? publicRoute(members, text) : null;
  const { valid, warning, hint, groupPreview } = deliveryFeedback(
    { text, members, route, recipient, paused },
    t
  );
  const canSend = !sending && valid;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "form",
    {
      className: "pod-compose",
      onSubmit: (event) => {
        event.preventDefault();
        if (canSend) void drafts.send(scope, (value, id2) => submit(draftPost(value, id2, route, recipient)));
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-address", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { htmlFor: id, children: [
            label,
            recipient && " \xB7 @" + recipient,
            !groupPreview && route?.recipients.length > 0 && " \xB7 " + t("notify") + " @" + route.recipients.join(", @")
          ] }),
          groupPreview && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { onToggle: revealComposer, children: [
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("summary", { id: id + "-targets", children: groupPreview.summary }),
            /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { tabIndex: 0, children: groupPreview.names })
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-mention-field", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "textarea",
            {
              ref: input,
              id,
              "aria-autocomplete": !recipient ? "list" : void 0,
              "aria-haspopup": !recipient ? "listbox" : void 0,
              "aria-keyshortcuts": "Control+Enter Meta+Enter",
              "aria-describedby": (groupPreview ? id + "-targets " : "") + id + "-hint",
              value: text,
              onChange: (e) => edit(e.target.value),
              onKeyDown: (e) => submitShortcut(e.nativeEvent),
              rows: 2,
              "aria-invalid": text.length > messageLimit || void 0,
              placeholder
            }
          ),
          !recipient && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(MentionMenu, { input, members, t, onInsert: edit })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-send-row", children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { id: id + "-hint", role: "status", "data-warning": warning, children: hint }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Action, { type: "submit", variant: "primary", disabled: !canSend, children: t(sending ? "sending" : "send") })
        ] })
      ]
    }
  );
}
var time = new Intl.DateTimeFormat([], { hour: "2-digit", minute: "2-digit", hour12: false });
var formatTime = (value) => time.format(value);
function Recipients({ post, current, openMember, t }) {
  const [open, expand] = (0, import_react.useState)(false);
  const many = post.to.length > 3;
  const names = (!many || open) && post.to.map((id, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_react.Fragment, { children: [
    i > 0 && ", ",
    id === "user" || id === current ? id : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        "data-member": id,
        "aria-label": t("openMember") + " @" + id,
        onClick: () => openMember(id, post.n),
        children: id
      }
    )
  ] }, id));
  if (!many) return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "pod-recipients", children: [
    "\u2192 ",
    names
  ] });
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("details", { className: "pod-recipients", onToggle: (e) => expand(e.currentTarget.open), children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("summary", { children: [
      "\u2192 ",
      post.to.length,
      " ",
      t("recipients")
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { children: names })
  ] });
}
var Post = (0, import_react.memo)(function Post2({ post, role, openMember, current, t, query, inspect, selected }) {
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("article", { className: "pod-post", "data-post": post.n, "aria-current": selected || void 0, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", { className: "pod-byline", children: [
      role && current !== post.from ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          type: "button",
          className: "pod-name",
          "data-member": post.from,
          "data-role": role,
          onClick: () => openMember(post.from, post.n),
          children: post.from
        }
      ) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { "data-role": role, children: post.from }),
      post.private && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("small", { children: t("direct") }),
      ["brief", "verified", "result", "question"].includes(post.kind) && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: "pod-kind", "data-kind": post.kind, children: t(post.kind) }),
      post.to.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(Recipients, { post, current, openMember, t }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("time", { dateTime: new Date(post.time).toISOString(), children: [
        "#",
        post.n,
        " \xB7 ",
        formatTime(post.time)
      ] }),
      inspect && /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
        "button",
        {
          className: "pod-context",
          type: "button",
          "aria-label": t("context") + " #" + post.n,
          onClick: () => inspect(post.n),
          children: t("context")
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: query ? matchParts(post.text, query).map((part, i) => i % 2 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("mark", { children: part }, i) : part) : post.text })
  ] });
});

// src/desktop/Board.jsx
var import_jsx_runtime2 = require("react/jsx-runtime");
function Board({ state, posts, openMember, act, t, drafts, reading, setReading, boardTop }) {
  const { query, member, until, limit, context } = reading;
  const following = until == null && !context;
  const jump = (0, import_react2.useRef)(null);
  const feed = (0, import_react2.useRef)(null);
  const priorHeight = (0, import_react2.useRef)(null);
  const { visible, incoming, earlier, later, total } = (0, import_react2.useMemo)(
    () => feedWindow(posts, reading),
    [posts, reading]
  );
  const unread = !context && member && visible.find((post) => post.n > state.members[member]?.lastRead);
  const latest = posts.at(-1)?.n ?? 0;
  const reset = (filter) => setReading({ query, member, until: null, limit: 80, ...filter });
  const inspect = (0, import_react2.useCallback)(
    (n) => {
      jump.current = { post: n };
      const top = feed.current.scrollTop;
      setReading((previous) => ({
        ...previous,
        until: previous.until ?? latest,
        context: postContext(n, top)
      }));
    },
    [latest, setReading]
  );
  function backToMatches() {
    boardTop.current = context.top;
    jump.current = { back: context.n };
    setReading({ ...reading, context: null });
  }
  (0, import_react2.useLayoutEffect)(() => {
    const node2 = feed.current;
    if (priorHeight.current !== null) {
      boardTop.current += node2.scrollHeight - priorHeight.current;
      priorHeight.current = null;
    }
    node2.scrollTop = following ? node2.scrollHeight : boardTop.current;
    if (jump.current?.post) centerPost(node2, jump.current.post);
    if (jump.current?.back)
      node2.querySelector('[data-post="' + jump.current.back + '"] .pod-context')?.focus({ preventScroll: true });
    jump.current = null;
    boardTop.current = node2.scrollTop;
  }, [following, posts, reading, unread, boardTop]);
  (0, import_react2.useLayoutEffect)(() => {
    if (!following) return;
    const node2 = feed.current;
    let width = node2.clientWidth, height = node2.clientHeight;
    const resize = new ResizeObserver(() => {
      if (node2.clientWidth === width && node2.clientHeight === height) return;
      width = node2.clientWidth;
      height = node2.clientHeight;
      if (node2.scrollTop < boardTop.current && node2.scrollTop + height < node2.scrollHeight - 12) return;
      node2.scrollTop = node2.scrollHeight;
      boardTop.current = node2.scrollTop;
    });
    resize.observe(node2);
    return () => resize.disconnect();
  }, [following, boardTop]);
  function scroll({ currentTarget: node2 }) {
    const nearEnd = node2.scrollHeight - node2.clientHeight - node2.scrollTop <= 12;
    if (following && !nearEnd) setReading({ ...reading, until: latest });
    else if (!context && !following && nearEnd && node2.scrollTop > boardTop.current) reset();
    boardTop.current = node2.scrollTop;
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
    context ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-filter-meta", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { onClick: backToMatches, children: t("backToMatches") }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { role: "status", children: [
        t("surrounding"),
        " \xB7 #",
        context.n
      ] })
    ] }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-tools", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        import_dsh_client_ui_primitives2.Input,
        {
          type: "search",
          value: query,
          "aria-label": t("search"),
          placeholder: t("search"),
          onChange: (e) => reset({ query: e.target.value })
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("select", { value: member, "aria-label": t("all"), onChange: (e) => reset({ member: e.target.value }), children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", children: t("all") }),
        Object.keys(state.members).map((id) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { children: id }, id))
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        Action,
        {
          "aria-pressed": following,
          className: incoming ? "pod-incoming" : void 0,
          onClick: () => following ? setReading({ ...reading, until: latest }) : reset(),
          children: incoming ? incoming + " " + t("incoming") : t("follow")
        }
      )
    ] }),
    !context && (query || member) && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-filter-meta", children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { role: "status", children: [
        total,
        " ",
        t("matches")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Action, { variant: "ghost", onClick: () => reset({ query: "", member: "" }), children: t("clearFilters") })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
      "div",
      {
        ref: feed,
        onScroll: scroll,
        onKeyDown: (event) => {
          if (context && event.key === "Escape") {
            event.stopPropagation();
            backToMatches();
          }
        },
        role: "region",
        "aria-label": t("posts"),
        tabIndex: 0,
        className: "pod-feed",
        children: [
          earlier > 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
            Action,
            {
              onClick: () => {
                priorHeight.current = feed.current.scrollHeight;
                setReading(
                  context ? { ...reading, context: { ...context, before: context.before + 40 } } : { ...reading, until: until ?? latest, limit: limit + 80 }
                );
              },
              children: [
                t("earlier"),
                " \xB7 ",
                earlier
              ]
            }
          ),
          !visible.length && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { className: "pod-muted", children: t("empty") }),
          visible.map((post) => /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_react2.Fragment, { children: [
            unread === post && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("div", { className: "pod-unread", children: [
              t("newFor"),
              " \xB7 ",
              member
            ] }),
            /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
              Post,
              {
                post,
                role: state.members[post.from]?.role,
                openMember,
                t,
                query,
                selected: context?.n === post.n,
                inspect: !context && (query || member) ? inspect : null
              }
            )
          ] }, post.n)),
          later > 0 && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
            Action,
            {
              onClick: () => setReading({ ...reading, context: { ...context, after: context.after + 40 } }),
              children: [
                t("later"),
                " \xB7 ",
                later
              ]
            }
          )
        ]
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      Composer,
      {
        readOnly: state.archive || state.run.status !== "active",
        paused: state.run.dispatchPaused,
        drafts,
        t,
        members: state.members,
        label: t("message"),
        placeholder: t("target"),
        submit: act
      }
    )
  ] });
}

// src/desktop/Requests.jsx
var import_react3 = require("react");
var import_jsx_runtime3 = require("react/jsx-runtime");
function ApprovalDetail({ item, request, runId, t }) {
  const [{ page, detail, busy, error }, display] = (0, import_react3.useState)({ page: 0, detail: item.detail });
  const reader = (0, import_react3.useRef)(null);
  (0, import_react3.useEffect)(() => {
    if (!item.detailPages) return;
    reader.current = approvalReader(
      item,
      (args, signal) => request("approval", { runId, ...args }, signal),
      display
    );
    return () => reader.current.close();
  }, [item, request, runId]);
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(import_jsx_runtime3.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("pre", { tabIndex: 0, "aria-busy": !!busy, children: detail }, page),
    item.detailPages ? /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "pod-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { role: "status", children: busy ? t("loadingPage") : t("toolInput") + " \xB7 " + (page + 1) + " / " + item.detailPages }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { type: "button", disabled: busy || page === 0, onClick: () => reader.current.read(page - 1), children: t("previousPage") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        Action,
        {
          type: "button",
          disabled: busy || page + 1 === item.detailPages,
          onClick: () => reader.current.read(page + 1),
          children: t("nextPage")
        }
      )
    ] }) : item.detailTruncated && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { children: t("partialDetail") }),
    error && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { role: "alert", children: error })
  ] });
}
function Request({ item, act, request, runId, t, hidden, drafts }) {
  const { text: answer, edit: setAnswer } = useDraft(drafts, "answer:" + item.id);
  const [busy, setBusy] = (0, import_react3.useState)(false);
  const warning = sizeWarning(answer, t);
  async function send(choice) {
    if (busy) return;
    setBusy(true);
    if (await act({ op: "answer", id: item.id, choice })) setAnswer("");
    else setBusy(false);
  }
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
    "form",
    {
      className: "pod-request",
      hidden,
      onSubmit: (e) => {
        e.preventDefault();
        if (item.freeText && !warning && answer.trim()) void send(answer);
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("strong", { children: [
          item.member,
          " \xB7 ",
          t("waitingFor")
        ] }),
        !hidden && item.expiresAt && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "pod-deadline", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Duration, { deadline: item.expiresAt, label: t("remaining"), title: t("deadlineHint") }) }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { className: "pod-question", children: item.title }),
        item.detail && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(ApprovalDetail, { item, request, runId, t }),
        item.freeText && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
          "textarea",
          {
            "aria-label": item.title,
            value: answer,
            readOnly: busy,
            "aria-keyshortcuts": "Control+Enter Meta+Enter",
            onKeyDown: (e) => submitShortcut(e.nativeEvent),
            onChange: (e) => setAnswer(e.target.value),
            "aria-invalid": !!warning || void 0
          }
        ),
        warning && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("span", { role: "alert", children: warning }),
        /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "pod-actions", children: [
          item.freeText && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { type: "submit", disabled: busy || !!warning || !answer.trim(), children: t("reply") }),
          item.options.map((option) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { type: "button", disabled: busy, onClick: () => send(option.id), children: option.name }, option.id)),
          /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { type: "button", disabled: busy, onClick: () => send(null), children: t("dismiss") })
        ] })
      ]
    }
  );
}
function Requests({ state, act, request, t, drafts }) {
  const [selected, select] = (0, import_react3.useState)(null);
  if (state.archive || state.run.status !== "active") return null;
  const pending = Object.values(state.requests).filter((item) => item.status === "pending");
  if (!pending.length) return null;
  const index = Math.max(
    0,
    pending.findIndex((item) => item.id === selected)
  );
  const urgent = pending.reduce(
    (due, item) => item.expiresAt < (due?.expiresAt ?? Infinity) ? item : due,
    null
  );
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("section", { className: "pod-requests", "aria-label": t("requests"), children: [
    pending.length > 1 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "pod-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { role: "status", children: [
        t("requests"),
        " \xB7 ",
        index + 1,
        " / ",
        pending.length
      ] }),
      urgent && urgent !== pending[index] && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { onClick: () => select(urgent.id), title: t("deadlineHint"), children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Duration, { deadline: urgent.expiresAt, label: "@" + urgent.member + " \xB7 " + t("remaining") }) }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { disabled: !index, onClick: () => select(pending[index - 1].id), children: t("previous") }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Action, { disabled: index === pending.length - 1, onClick: () => select(pending[index + 1].id), children: t("next") })
    ] }),
    pending.map((item, i) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      Request,
      {
        item,
        request,
        runId: state.run.id,
        hidden: i !== index,
        act,
        t,
        drafts
      },
      item.id
    ))
  ] });
}

// src/desktop/Graph.jsx
var import_react4 = require("react");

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
  const node2 = document.createElementNS(ns, name);
  for (const [key, value] of Object.entries(attrs)) node2.setAttribute(key, value);
  parent.append(node2);
  return node2;
}
function handoffIndex() {
  const active = /* @__PURE__ */ new Set();
  const paths = /* @__PURE__ */ new Map();
  let through = 0, last;
  return (members, posts, count = posts.length) => {
    if (through > count || last !== posts[through - 1]) {
      active.clear();
      paths.clear();
      through = 0;
    }
    for (; through < count; through++) {
      const post = posts[through];
      if (post.private) continue;
      active.add(post.from);
      for (const to of post.to) {
        active.add(to);
        if (!members[post.from] || !members[to]) continue;
        const key = post.from + " " + to;
        const weight = (paths.get(key)?.weight ?? 0) + 1;
        paths.delete(key);
        paths.set(key, { from: post.from, to, weight, n: post.n });
      }
    }
    last = posts[through - 1];
    const roster = Object.values(members);
    const shown = roster.filter((m) => active.has(m.id));
    if (!shown.length && roster.length) shown.push(roster[0]);
    return { shown, paths: [...paths.values()].reverse(), current: last?.n };
  };
}
function drawDiagram(root, { shown, paths, current }, compact, { open, t, suffix }) {
  const width = compact ? 250 : 580;
  const height = Math.max(compact ? 245 : 330, shown.length * (compact ? 26 : 32));
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("class", "diagram");
  svg.setAttribute("aria-label", t("directedGraph"));
  svg.setAttribute("role", "group");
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
      markerUnits: "userSpaceOnUse",
      markerWidth: compact ? 10 : 13,
      markerHeight: compact ? 10 : 13,
      refX: 7,
      refY: 4,
      orient: "auto"
    },
    defs
  );
  shape("path", { d: "M0 0 L8 4 L0 8Z", fill: "#76acaa" }, marker);
  for (const { from, to, weight, n } of paths) {
    const a = positions.get(from), b = positions.get(to), dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1, x = dx / len, y = dy / len;
    const path = shape(
      "path",
      {
        d: `M${a.x + x * 14} ${a.y + y * 14} Q${(a.x + b.x) / 2 - y * 20} ${(a.y + b.y) / 2 + x * 20} ${b.x - x * 17} ${b.y - y * 17}`,
        fill: "none",
        stroke: current === n ? "#a6efce" : "#76acaa",
        opacity: current === n ? 1 : 0.75,
        "stroke-width": Math.min(1 + 0.75 * Math.log2(weight), compact ? 3.5 : 5),
        "marker-end": "url(#arrow-" + suffix + ")"
      },
      svg
    );
    shape("title", {}, path).textContent = `${from} \u2192 ${to} \xB7 ${weight} ${t("posts")}`;
  }
  for (const m of shown) {
    const { x, y } = positions.get(m.id), color = colors[m.role];
    const group = shape(
      "g",
      { role: "button", tabindex: 0, "aria-label": t("openMember") + " @" + m.id },
      svg
    );
    group.dataset.member = m.id;
    shape("circle", { cx: x, cy: y, r: 18, fill: "transparent" }, group);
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
        x: Math.abs(y - cy) < 1 ? x + Math.sign(x - cx) * Math.max(0, Math.min(18, width * 0.19 - m.id.length * (compact ? 3.6 : 4.5))) : x,
        y: y < cy - 1 ? y - (compact ? 16 : 22) : y + (compact ? 26 : 34),
        "font-size": compact ? 11 : 14,
        "text-anchor": "middle",
        stroke: "#10212d",
        "stroke-width": 4,
        "paint-order": "stroke"
      },
      group
    );
    label.textContent = m.id;
  }
  root.replaceChildren(svg);
}
function node(tag, text) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  return item;
}
function pathList({ open, locate, t, mini }) {
  const container = node("div");
  container.className = "pod-routes";
  const toolbar = node("div");
  const title = node("span");
  const select = node("select");
  select.setAttribute("aria-label", t("all"));
  toolbar.append(title, select);
  const list = node("ol");
  list.setAttribute("aria-label", t("routes"));
  if (!mini) container.append(toolbar);
  container.append(list);
  let paths = [], limit = 40, names;
  const roles = /* @__PURE__ */ new Map();
  function member(id) {
    const button = node("button", "@" + id);
    button.dataset.member = id;
    button.dataset.role = roles.get(id);
    button.type = "button";
    button.onclick = () => open(id);
    return button;
  }
  function display() {
    const matches = paths.filter(
      (path) => !select.value || path.from === select.value || path.to === select.value
    );
    title.textContent = t("routes") + " \xB7 " + matches.length;
    const rows = [];
    for (const { from, to, weight, n } of matches.slice(0, mini ? 3 : limit)) {
      const row = node("li");
      const route = node("div");
      route.append(member(from), node("span", "\u2192"), member(to));
      const count = node("span", weight + " " + t(weight === 1 ? "onePath" : "pathCount"));
      const jump = node("button", "#" + n);
      jump.type = "button";
      jump.title = t("locatePost") + " #" + n;
      jump.setAttribute("aria-label", jump.title);
      jump.onclick = () => locate(n);
      row.append(route, count, jump);
      rows.push(row);
    }
    if (!matches.length) rows.push(node("li", t("noHand")));
    if (!mini && matches.length > limit) {
      const more = node("button", t("earlier") + " \xB7 " + (matches.length - limit));
      more.type = "button";
      more.onclick = () => {
        limit += 40;
        display();
      };
      const row = node("li");
      row.append(more);
      rows.push(row);
    }
    select.title = select.value ? "@" + select.value : t("all");
    list.replaceChildren(...rows);
  }
  select.onchange = () => {
    limit = 40;
    list.scrollTop = 0;
    display();
  };
  return ({ shown, paths: next }) => {
    paths = next;
    for (const m of shown) roles.set(m.id, m.role);
    const ids = shown.map((m) => m.id);
    if (!mini && names !== ids.join(" ")) {
      const previous = select.value;
      names = ids.join(" ");
      select.replaceChildren(new Option(t("all"), ""), ...ids.map((id) => new Option("@" + id, id)));
      if (ids.includes(previous)) select.value = previous;
    }
    display();
    return container;
  };
}
function createGraph(root, options) {
  const index = handoffIndex();
  const list = pathList(options);
  const compact = () => options.mini || root.clientWidth < 480;
  let small = compact();
  let data, last, cursor, size;
  function draw() {
    const { shown } = data;
    if (shown.length > (small ? 6 : 8) || shown.some((m) => m.id.length > (small ? 12 : 20))) {
      const table = list(data);
      if (root.firstChild !== table) root.replaceChildren(table);
    } else drawDiagram(root, data, small, options);
  }
  const resize = new ResizeObserver(() => {
    if (small === compact()) return;
    small = compact();
    if (data) draw();
  });
  resize.observe(root);
  return {
    update(members, posts, count = posts.length) {
      const total = Object.keys(members).length;
      if (data && last === posts[count - 1] && cursor === count && size === total) return;
      size = total;
      last = posts[count - 1];
      cursor = count;
      data = index(members, posts, count);
      draw();
    },
    close: () => resize.disconnect()
  };
}

// src/desktop/Graph.jsx
var import_jsx_runtime4 = require("react/jsx-runtime");
function Graph({ members, posts, openMember, t, cursor, setCursor, locate }) {
  const diagram = (0, import_react4.useRef)(null);
  const marker = (0, import_react4.useId)().replace(/[^a-z\d_-]/gi, "");
  const [playing, play] = (0, import_react4.useState)(false);
  const count = Math.min(cursor ?? posts.length, posts.length);
  const graph = (0, import_react4.useRef)(null);
  const jump = (0, import_react4.useRef)(locate);
  (0, import_react4.useLayoutEffect)(() => {
    jump.current = locate;
  }, [locate]);
  (0, import_react4.useLayoutEffect)(() => {
    graph.current = createGraph(diagram.current, {
      t,
      suffix: marker,
      open: openMember,
      locate: (n) => jump.current(n)
    });
    return () => graph.current.close();
  }, [t, marker, openMember]);
  (0, import_react4.useLayoutEffect)(() => {
    graph.current.update(members, posts, count);
  }, [members, posts, count, t, marker, openMember]);
  (0, import_react4.useEffect)(() => {
    if (!playing) return;
    if (count >= posts.length) {
      play(false);
      return;
    }
    const timer = setTimeout(() => setCursor(count + 1), 650);
    return () => clearTimeout(timer);
  }, [count, playing, posts.length]);
  const post = posts[count - 1];
  return /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("section", { className: "pod-graph", children: [
    /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("div", { ref: diagram }),
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("div", { className: "pod-playback", children: [
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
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
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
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
      /* @__PURE__ */ (0, import_jsx_runtime4.jsx)(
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
    /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)("p", { children: [
      count,
      " / ",
      posts.length,
      " \xB7",
      " ",
      post ? post.from + " \u2192 " + (post.to.join(", ") || t("board")) : t("noHand")
    ] }),
    post && /* @__PURE__ */ (0, import_jsx_runtime4.jsx)("p", { className: "pod-replay-post", children: post.text }, post.n),
    post && /* @__PURE__ */ (0, import_jsx_runtime4.jsxs)(Action, { onClick: () => locate(post.n), children: [
      t("locatePost"),
      " #",
      post.n
    ] })
  ] });
}

// src/desktop/Members.jsx
var import_react6 = require("react");
var import_dsh_client_ui_primitives3 = require("@deepseek-ai/dsh-client-ui-primitives");

// src/desktop/RuntimeCheck.jsx
var import_react5 = require("react");
var import_jsx_runtime5 = require("react/jsx-runtime");
function RuntimeCheck({ request, runId, memberId, t }) {
  const [open, expand] = (0, import_react5.useState)(false);
  const [generation, refresh] = (0, import_react5.useState)(0);
  const [{ entries, error }, display] = (0, import_react5.useState)({});
  (0, import_react5.useEffect)(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    display({});
    request("runtimes", { runId, memberId }, signal).then(
      (value) => {
        if (!signal.aborted) display({ entries: value });
      },
      (problem) => {
        if (!signal.aborted) display({ error: problem.message });
      }
    );
    return () => controller.abort();
  }, [open, generation, request, runId, memberId]);
  return /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("details", { className: "pod-runtimes", onToggle: (e) => expand(e.currentTarget.open), children: [
    /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("summary", { children: t("checkRuntimes") }),
    /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { children: t("runtimeInfo") }),
    error && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { role: "alert", children: error }),
    !entries && !error && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { role: "status", children: t("checkingRuntimes") }),
    entries?.map(({ id, protocol, isDefault, status }) => /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("div", { className: "pod-runtime", children: [
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("strong", { children: id }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsxs)("span", { children: [
        protocol,
        isDefault && " \xB7 " + t("defaultAgent")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("span", { "data-available": status === "found", children: t(status) })
    ] }, id)),
    entries?.some((r) => r.status !== "found") && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)("p", { children: t("configTip") }),
    (entries || error) && /* @__PURE__ */ (0, import_jsx_runtime5.jsx)(Action, { type: "button", onClick: () => refresh((n) => n + 1), children: t("recheck") })
  ] });
}

// src/web/trace-reader.js
function traceReader(load, publish) {
  const controller = new AbortController();
  let page, count = 0, busy = false, failed, held = false, liveUntil;
  const notify = () => publish({ ...page, busy, held, error: failed?.error });
  function sync() {
    if (controller.signal.aborted || busy || failed || held || count <= (page?.total ?? 0)) return;
    if (page && count > liveUntil) {
      held = true;
      notify();
    } else void read("live");
  }
  async function read(mode) {
    if (busy || controller.signal.aborted) return;
    const requested = count;
    busy = true;
    failed = void 0;
    notify();
    try {
      const range = mode === "earlier" ? { before: page.start } : mode === "live" && page ? { after: page.total } : {};
      const next = await load(range, controller.signal);
      if (controller.signal.aborted) return;
      count = Math.max(count, next.total);
      if (mode === "earlier") {
        page = { ...page, start: next.start, records: [...next.records, ...page.records] };
      } else if (!page || mode === "latest") {
        page = next;
        liveUntil = page.total + 40;
        held = page.total < requested;
      } else if (next.start === page.total && next.total <= liveUntil && next.total >= requested) {
        page = { ...page, total: next.total, records: [...page.records, ...next.records] };
      } else {
        held = true;
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      failed = { mode, error: error.message };
    }
    busy = false;
    notify();
    sync();
  }
  return {
    update(total) {
      count = total;
      sync();
    },
    earlier: () => read("earlier"),
    latest: () => read("latest"),
    retry: () => read(failed?.mode),
    close: () => controller.abort()
  };
}
var actionLabels = {
  post: "postAction",
  spawn: "brief",
  retire: "retire",
  switch: "switch",
  pass: "passAction",
  finish: "finishAction",
  answer: "reply",
  ask: "question",
  wait: "waiting"
};
function describeReply(text, t) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return text;
  }
  const actions = value?.op ? [value] : value?.actions;
  if (!Array.isArray(actions)) return text;
  if (!actions.length) return t("waiting");
  const lines = [];
  for (const action of actions) {
    if (typeof action?.op !== "string" || !Object.hasOwn(actionLabels, action.op)) return text;
    const names = action.op === "post" ? action.to ?? [] : action.id ? [action.id] : [];
    if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) return text;
    const target = names.map((name) => "@" + name).join(", ");
    const body = action.text || action.brief || "";
    if (typeof body !== "string") return text;
    lines.push([t(actionLabels[action.op]), target, body].filter(Boolean).join(" \xB7 "));
  }
  return lines.join("\n");
}
function tracePreview(record, t) {
  const text = record.kind === "reply" && !record.originalLength && record.text.trimStart().startsWith("{") ? describeReply(record.text, t) : record.text;
  if (text.length <= 480) return text;
  return text.slice(0, text.codePointAt(479) > 65535 ? 479 : 480).trimEnd() + "\u2026";
}

// src/desktop/Members.jsx
var import_jsx_runtime6 = require("react/jsx-runtime");
function Members({ members, openMember, t, filter, setFilter }) {
  const { visible: roster, counts } = memberDirectory(Object.values(members), filter, t);
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("section", { className: "pod-directory", children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "pod-tools", children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
        import_dsh_client_ui_primitives3.Input,
        {
          type: "search",
          value: filter.query,
          placeholder: t("searchMembers"),
          "aria-label": t("searchMembers"),
          onChange: (e) => setFilter({ ...filter, query: e.target.value })
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
        "select",
        {
          value: filter.status,
          "aria-label": t("allStatuses"),
          onChange: (e) => setFilter({ ...filter, status: e.target.value }),
          children: [...counts].map(([status, count]) => /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("option", { value: status, children: [
            t(status || "allStatuses"),
            " \xB7 ",
            count
          ] }, status))
        }
      )
    ] }),
    roster.map((m) => /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      "button",
      {
        type: "button",
        className: "pod-member",
        "data-member": m.id,
        onClick: () => openMember(m.id),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "pod-role", "data-role": m.role, children: t(m.role) }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("strong", { children: m.id }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { children: [
            m.agent,
            m.group && " \xB7 @" + m.group
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { "data-status": m.status, children: t(m.status) }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { className: "pod-member-brief", children: m.activity || m.brief })
        ]
      },
      m.id
    )),
    !roster.length && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { className: "pod-muted", children: t("noMembers") })
  ] });
}
function SwitchRuntime({ member, adapters, act, t }) {
  const [agent, select] = (0, import_react6.useState)(member.agent);
  const [model, setModel] = (0, import_react6.useState)(member.model || "");
  const choices = (0, import_react6.useId)();
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "form",
    {
      className: "pod-tools",
      onSubmit: (e) => {
        e.preventDefault();
        void act({ op: "switch", id: member.id, agent, model });
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
          "select",
          {
            value: agent,
            "aria-label": t("runtime"),
            onChange: (e) => {
              select(e.target.value);
              setModel("");
            },
            children: adapters.map((a) => /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("option", { children: a }, a))
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
          import_dsh_client_ui_primitives3.Input,
          {
            "aria-label": t("model"),
            placeholder: t("model"),
            list: choices,
            value: model,
            onChange: (e) => setModel(e.target.value)
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("datalist", { id: choices, children: agent === member.agent && member.choices?.map((c) => /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("option", { value: c.id, children: c.name }, c.id)) }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { type: "submit", children: t("switch") })
      ]
    }
  );
}
var Trace = (0, import_react6.memo)(function Trace2({ record, t }) {
  const [raw, reveal] = (0, import_react6.useState)(false);
  const preview = (0, import_react6.useMemo)(() => tracePreview(record, t), [record, t]);
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("p", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("strong", { children: [
        "#",
        record.turn,
        " \xB7 ",
        t(record.kind),
        " \xB7 ",
        formatTime(record.time)
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("br", {}),
      record.originalLength && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { className: "pod-trace-note", children: [
        t(record.kind === "reply" ? "savedTail" : "savedStart"),
        " \xB7 ",
        record.text.length,
        " /",
        " ",
        record.originalLength
      ] }),
      preview
    ] }),
    preview !== record.text && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("details", { onToggle: (e) => reveal(e.currentTarget.open), children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("summary", { children: t(record.originalLength ? "savedReply" : "rawReply") }),
      raw && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("pre", { tabIndex: 0, children: record.text })
    ] })
  ] });
});
function TurnHistory({ memberId, state, request, t }) {
  const [open, setOpen] = (0, import_react6.useState)(false);
  const [page, publish] = (0, import_react6.useState)({});
  const reader = (0, import_react6.useRef)(null);
  const runId = state.run.id;
  const total = state.traceCounts?.[memberId] ?? state.traces[memberId]?.length ?? 0;
  (0, import_react6.useEffect)(() => {
    if (!open) return;
    reader.current = traceReader(
      (range, signal) => request("traces", { runId, memberId, ...range }, signal),
      publish
    );
    return () => reader.current.close();
  }, [open, request, runId, memberId]);
  (0, import_react6.useEffect)(() => {
    if (open) reader.current.update(total);
  }, [open, total, request]);
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "details",
    {
      className: "pod-traces",
      onToggle: (e) => {
        if (e.target !== e.currentTarget) return;
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) publish({});
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("summary", { children: [
          t("history"),
          " \xB7 ",
          total
        ] }),
        open && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, { children: [
          !total && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { className: "pod-muted", children: t("noHistory") }),
          page.held && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { disabled: page.busy, onClick: () => reader.current.latest(), children: t("latestTraces") }),
          page.start > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { disabled: page.busy, onClick: () => reader.current.earlier(), children: t("earlier") }),
          page.error && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("p", { role: "alert", children: [
            page.error,
            " ",
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { onClick: () => reader.current.retry(), children: t("retry") })
          ] }),
          page.busy && !page.records && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { role: "status", children: t("loadingHistory") }),
          page.records?.map((record, i) => /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Trace, { record, t }, page.start + i))
        ] })
      ]
    }
  );
}
function Conversation({ member, state, t, openMember }) {
  const [reading, setReading] = (0, import_react6.useState)({ query: "", privateOnly: false, limit: 80 });
  const { query, privateOnly, limit, until } = reading;
  const { visible, earlier, incoming, total } = (0, import_react6.useMemo)(
    () => feedWindow(state.posts, { ...reading, member }),
    [state.posts, member, reading]
  );
  const reset = (filter) => setReading({ query, privateOnly, limit: 80, ...filter });
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("section", { className: "pod-conversation", "aria-label": t("conversation"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("h4", { children: [
      t("conversation"),
      " \xB7 ",
      total
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "pod-tools", children: [
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
        import_dsh_client_ui_primitives3.Input,
        {
          type: "search",
          "aria-label": t("searchConversation"),
          placeholder: t("searchConversation"),
          value: query,
          onChange: (e) => reset({ query: e.target.value })
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { "aria-pressed": privateOnly, onClick: () => reset({ privateOnly: !privateOnly }), children: t("privateOnly") })
    ] }),
    incoming > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(Action, { onClick: () => reset(), children: [
      incoming,
      " ",
      t("incoming")
    ] }),
    earlier > 0 && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
      Action,
      {
        onClick: () => setReading({
          ...reading,
          limit: limit + 80,
          until: until ?? visible.at(-1).n
        }),
        children: [
          t("earlier"),
          " \xB7 ",
          earlier
        ]
      }
    ),
    !total && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { className: "pod-muted", children: t("empty") }),
    visible.map((p) => /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
      Post,
      {
        post: p,
        current: member,
        role: state.members[p.from]?.role,
        openMember,
        query,
        t
      },
      p.n
    ))
  ] });
}
function MemberDetail({ member: m, state, request, act, openMember, back, t, drafts }) {
  const active = state.run.status === "active";
  const source = m.forkContext?.from;
  return /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(
    "section",
    {
      className: "pod-detail",
      onKeyDown: (e) => {
        if (e.key !== "Escape" || e.defaultPrevented || e.target.matches("textarea, input, select")) return;
        e.stopPropagation();
        back();
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { onClick: back, children: t("back") }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("h3", { tabIndex: -1, children: m.id }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "pod-meta", children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { "data-role": m.role, children: t(m.role) }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: m.agent }),
          source && Object.hasOwn(state.members, source) && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("button", { className: "pod-name", type: "button", onClick: () => openMember(source), children: [
            t("forkedFrom"),
            " @",
            source
          ] }),
          m.group && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { children: [
            t("mentionGroup"),
            " \xB7 @",
            m.group
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { children: m.activeModel || m.model || t("default") }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("span", { "data-status": m.status, children: t(m.status) }),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("span", { children: [
            t("turns"),
            " \xB7 ",
            m.turns
          ] })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { children: m.brief }),
        m.worktree && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("code", { children: m.worktree }),
        m.activity && m.activity !== m.brief && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("p", { children: [
          t("activity"),
          " \xB7 ",
          m.activity
        ] }),
        m.error && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)("div", { className: "pod-warning", role: "alert", children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { children: m.error }),
          active && m.status === "paused" && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, { children: [
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)("p", { className: "pod-retry-hint", children: t("retryHint") }),
            /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Action, { onClick: () => act({ op: "retry", id: m.id, turn: m.turns }), children: t("retryTurn") })
          ] })
        ] }),
        active && m.role !== "monitor" && ["waiting", "paused"].includes(m.status) && /* @__PURE__ */ (0, import_jsx_runtime6.jsxs)(import_jsx_runtime6.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(SwitchRuntime, { member: m, adapters: state.adapters, act, t }, m.agent + ":" + m.model),
          /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(RuntimeCheck, { request, runId: state.run.id, memberId: m.id, t })
        ] }),
        active && m.role === "worker" && m.status !== "retired" && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Confirm, { t, label: t("retire"), perform: () => act({ op: "retire", id: m.id }) }),
        m.role !== "monitor" && /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(
          Composer,
          {
            readOnly: !active || state.archive || m.status === "retired",
            drafts,
            recipient: m.id,
            members: state.members,
            paused: state.run.dispatchPaused,
            t,
            label: t("direct"),
            placeholder: "@" + m.id,
            submit: act
          }
        ),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(TurnHistory, { memberId: m.id, state, request, t }),
        /* @__PURE__ */ (0, import_jsx_runtime6.jsx)(Conversation, { state, member: m.id, t, openMember })
      ]
    }
  );
}

// src/desktop/MissionHeader.jsx
var import_react7 = require("react");
var import_jsx_runtime7 = require("react/jsx-runtime");
function MissionHeader({
  run,
  archive,
  returnToLatest,
  roster,
  posts,
  act,
  openMember,
  showMembers,
  showActivity,
  t
}) {
  const [expanded, expand] = (0, import_react7.useState)(false);
  const active = run.status === "active" && !archive;
  const paused = active && run.dispatchPaused;
  const working = roster.filter((m) => m.status === "working");
  const queued = roster.filter((m) => m.status === "queued");
  const long = run.task.length > 90 || run.task.includes("\n");
  return /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("header", { className: "pod-header", children: [
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "pod-meta", children: [
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { "data-status": paused ? "paused" : run.status, children: t(paused ? "dispatchPaused" : run.status) }),
      run.demo && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: t("demo") }),
      archive && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("span", { children: t("archive") }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("time", { title: new Date(run.started).toLocaleString(), children: formatTime(run.started) }),
      (active || run.ended != null) && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(Duration, { start: run.started, end: run.ended, label: t("elapsed") }),
      returnToLatest && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(Action, { className: "pod-schedule", onClick: returnToLatest, children: t("backToLatest") }),
      active && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        Action,
        {
          className: "pod-schedule",
          variant: paused ? "primary" : "outline",
          "aria-label": t(paused ? "resumeDispatch" : "pauseDispatch"),
          title: t("scheduleHint"),
          onClick: () => act({ op: paused ? "resume" : "pause" }),
          children: t(paused ? "resumeDispatch" : "pauseDispatch")
        }
      )
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("h2", { className: long && !expanded ? "pod-clamp" : void 0, children: run.task }),
    /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "pod-meta", children: [
      long && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)(
        "button",
        {
          type: "button",
          className: "pod-name",
          "aria-expanded": expanded,
          onClick: () => expand(!expanded),
          children: t(expanded ? "collapse" : "expandTask")
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", className: "pod-name", onClick: () => showMembers(), children: [
        roster.length,
        " ",
        t("membersCount")
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
        posts.length,
        " ",
        t("posts")
      ] }),
      active && queued.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", className: "pod-name", onClick: () => showMembers("queued"), children: [
        queued.length,
        " ",
        t("queued")
      ] })
    ] }),
    paused && /* @__PURE__ */ (0, import_jsx_runtime7.jsx)("p", { className: "pod-hold", role: "status", children: t("scheduleHint") }),
    active && showActivity && working.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("div", { className: "pod-activity", children: [
      working.slice(0, 2).map((m) => /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", "data-member": m.id, onClick: () => openMember(m.id), children: [
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("strong", { "data-role": m.role, children: [
          "@",
          m.id
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("span", { children: [
          t("working"),
          " \xB7 ",
          m.activity || m.brief
        ] })
      ] }, m.id)),
      working.length > 2 && /* @__PURE__ */ (0, import_jsx_runtime7.jsxs)("button", { type: "button", onClick: () => showMembers("working"), children: [
        t("working"),
        " \xB7 ",
        working.length,
        " ",
        t("membersCount")
      ] })
    ] })
  ] });
}

// src/desktop/History.jsx
var import_react8 = require("react");
var import_dsh_client_ui_primitives4 = require("@deepseek-ai/dsh-client-ui-primitives");

// src/report.js
function missionReport({ run, members, posts }, t) {
  const lines = [
    "# DSH Pod \xB7 " + t("report") + (run.demo ? " \xB7 " + t("demo") : ""),
    "",
    run.id,
    "",
    t(run.dispatchPaused && run.status === "active" ? "dispatchPaused" : run.status) + " \xB7 " + new Date(run.started).toISOString()
  ];
  if (run.ended != null) lines.push(" \u2192 " + new Date(run.ended).toISOString());
  function heading(title) {
    lines.push("", "## " + title, "");
  }
  function block(text) {
    lines.push(
      String(text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "").split("\n").map((line) => "    " + line).join("\n")
    );
  }
  heading(t("mission"));
  block(run.task);
  if (run.result) {
    heading(t("outcome"));
    block(run.result);
  }
  heading(t("members"));
  for (const m of Object.values(members)) {
    lines.push("- @" + m.id + " \xB7 " + t(m.role) + " \xB7 " + m.agent + " \xB7 " + t("turns") + " " + m.turns);
  }
  const shared = posts.filter(
    (p) => !p.private && ["brief", "message", "question", "verified"].includes(p.kind)
  );
  if (shared.length) {
    heading(t("publicRecord"));
    for (const p of shared) {
      const route = p.to.length ? " \u2192 " + p.to.map((id) => "@" + id).join(", ") : "";
      const kind2 = p.kind === "message" ? "" : t(p.kind) + " \xB7 ";
      lines.push("### " + kind2 + "#" + p.n + " \xB7 @" + p.from + route, "");
      block(p.text);
      lines.push("");
    }
  }
  return lines.join("\n").trimEnd() + "\n";
}

// src/desktop/History.jsx
var import_jsx_runtime8 = require("react/jsx-runtime");
function History({ request, run = {}, select, onLaunch, t }) {
  const [entries, update] = (0, import_react8.useState)(null);
  const [problem, report] = (0, import_react8.useState)("");
  const [generation, retry] = (0, import_react8.useState)(0);
  const [query, search] = (0, import_react8.useState)("");
  const [limit, show] = (0, import_react8.useState)(40);
  (0, import_react8.useEffect)(() => onLaunch?.(() => retry((n) => n + 1)), [onLaunch]);
  (0, import_react8.useEffect)(() => {
    const controller = new AbortController();
    const { signal } = controller;
    request("history", {}, signal).then(
      (items) => {
        if (!signal.aborted) {
          report("");
          update(items);
        }
      },
      (error) => {
        if (!signal.aborted) report(error.message);
      }
    );
    return () => controller.abort();
  }, [request, generation, run.status, run.dispatchPaused]);
  const result = (0, import_react8.useMemo)(() => {
    const term = query.trim().toLowerCase();
    return entries?.filter((entry) => entry.task.toLowerCase().includes(term) || entry.id.includes(term));
  }, [entries, query]);
  return /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("section", { className: "pod-directory", "aria-label": t("missions"), children: [
    /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(
      import_dsh_client_ui_primitives4.Input,
      {
        type: "search",
        value: query,
        "aria-label": t("findMission"),
        placeholder: t("findMission"),
        onChange: (event) => {
          search(event.target.value);
          show(40);
        }
      }
    ),
    problem && /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("div", { role: "alert", className: "pod-warning", children: [
      problem,
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(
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
    !result && !problem && /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("p", { role: "status", children: t("loading") }),
    !result?.length && entries && /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("p", { className: "pod-muted", children: t("noMissions") }),
    result?.slice(0, limit).map((entry) => /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)(
      "button",
      {
        type: "button",
        className: "pod-history-row",
        onClick: () => select(entry.id),
        "aria-current": entry.id === run.id ? "page" : void 0,
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("span", { className: "pod-meta", children: [
            /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { "data-status": entry.dispatchPaused ? "paused" : entry.status, children: t(entry.dispatchPaused ? "dispatchPaused" : entry.status) }),
            entry.demo && /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { children: t("demo") }),
            /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("time", { children: new Date(entry.started).toLocaleString() }),
            /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { title: entry.id, children: entry.id.slice(0, 8) }),
            entry.id === run.id && /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { children: t("currentMission") })
          ] }),
          /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("strong", { children: entry.task })
        ]
      },
      entry.id
    )),
    result?.length > limit && /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(Action, { onClick: () => show(limit + 40), children: t("earlier") })
  ] });
}
function CopyAction({ state, outcome = false, command, t }) {
  const label = t(command ? "copyCommand" : outcome ? "copyOutcome" : "copyReport");
  const [copied, done] = (0, import_react8.useState)(false);
  const [fallback, display] = (0, import_react8.useState)("");
  const manual = (0, import_react8.useRef)(null);
  (0, import_react8.useEffect)(() => {
    if (copied) {
      const timer = setTimeout(() => done(false), 2e3);
      return () => clearTimeout(timer);
    }
  }, [copied]);
  (0, import_react8.useEffect)(() => {
    if (fallback) manual.current?.select();
  }, [fallback]);
  async function copy() {
    const text = command || (outcome ? (state.run.demo ? t("demo") + "\n" : "") + state.run.result : missionReport(state, t));
    try {
      await navigator.clipboard.writeText(text);
      done(true);
    } catch {
      display(text);
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)(import_jsx_runtime8.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(Action, { "aria-label": label, title: command || outcome ? label : t("reportHint"), onClick: copy, children: /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("span", { "aria-live": "polite", children: copied ? t("copied") : label }) }),
    fallback && /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("div", { className: "pod-manual-copy", children: [
      /* @__PURE__ */ (0, import_jsx_runtime8.jsxs)("label", { children: [
        t("copyManual"),
        /* @__PURE__ */ (0, import_jsx_runtime8.jsx)("textarea", { ref: manual, readOnly: true, rows: 5, value: fallback })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime8.jsx)(Action, { onClick: () => display(""), children: t("close") })
    ] })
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
      case "trace-count":
        if (next.traceCounts === previous.traceCounts) next.traceCounts = { ...previous.traceCounts };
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
var import_jsx_runtime9 = require("react/jsx-runtime");
function useMemberNavigation(view) {
  const [member, select] = (0, import_react9.useState)(null);
  const nav = (0, import_react9.useRef)(null);
  const origin = (0, import_react9.useRef)(null);
  const openMember = (0, import_react9.useCallback)((id, post) => {
    const panel = nav.current.closest(".dsh-pod-panel");
    origin.current ??= { id, post, top: panel.scrollTop };
    select(id);
  }, []);
  (0, import_react9.useLayoutEffect)(() => {
    const panel = nav.current.closest(".dsh-pod-panel");
    const source = origin.current;
    if (member) {
      panel.scrollTop = 0;
      const heading = panel.querySelector(".pod-detail h3");
      heading?.focus({ preventScroll: true });
      if (heading && heading.getBoundingClientRect().bottom > panel.getBoundingClientRect().bottom)
        heading.scrollIntoView({ block: "center" });
    } else if (source) {
      origin.current = null;
      const post = source.post && panel.querySelector('[data-post="' + source.post + '"]');
      const memberButton = '[data-member="' + CSS.escape(source.id) + '"]';
      const target = source.post ? post?.querySelector(memberButton) || post?.querySelector(".pod-recipients summary") : panel.querySelector(memberButton);
      panel.scrollTop = source.top;
      const control = target || nav.current.querySelector("[aria-current]");
      control?.focus({ preventScroll: true });
    } else panel.scrollTop = 0;
  }, [member, view]);
  return {
    member,
    nav,
    openMember,
    back: () => select(null),
    reset: () => {
      origin.current = null;
      select(null);
    }
  };
}
function Mission({ state, request, act, t, openBoard, drafts, initialView }) {
  const [view, setView] = (0, import_react9.useState)(initialView);
  const { member, nav, openMember, back, reset } = useMemberNavigation(view);
  const [cursor, setCursor] = (0, import_react9.useState)(null);
  const [reading, setReading] = (0, import_react9.useState)({ query: "", member: "", until: null, limit: 80 });
  const boardTop = (0, import_react9.useRef)(0);
  const [memberFilter, setMemberFilter] = (0, import_react9.useState)({ query: "", status: "" });
  const posts = (0, import_react9.useMemo)(() => state.posts.filter((p) => !p.private), [state.posts]);
  const roster = Object.values(state.members);
  const blocked = roster.filter((m) => m.status === "paused");
  const { run } = state;
  function navigate(key) {
    reset();
    setView(key);
  }
  function showMembers(status = "") {
    setMemberFilter({ query: "", status });
    navigate("members");
  }
  return /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)(import_jsx_runtime9.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      MissionHeader,
      {
        run,
        archive: state.archive,
        returnToLatest: state.hasNewerMission ? () => openBoard() : void 0,
        roster,
        posts,
        act,
        t,
        showActivity: !member && view === "board",
        openMember,
        showMembers
      }
    ),
    run.status === "active" && blocked.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-warning", children: [
      t("blocked"),
      " \xB7",
      " ",
      blocked.length > 3 ? /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)(Action, { onClick: () => showMembers("paused"), children: [
        t("paused"),
        " \xB7 ",
        blocked.length,
        " ",
        t("membersCount")
      ] }) : blocked.map((m) => /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { "data-member": m.id, onClick: () => openMember(m.id), children: m.id }, m.id))
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Requests, { state, act, request, t, drafts }),
    run.result && /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("details", { className: "pod-result", children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("summary", { children: t("outcome") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("p", { children: run.result }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(CopyAction, { state, outcome: true, t })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("nav", { ref: nav, "aria-label": t("title"), className: "pod-nav", children: ["board", "members", "graph", "missions"].map((key) => /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      Action,
      {
        variant: "ghost",
        "aria-current": !member && view === key ? "page" : void 0,
        onClick: () => navigate(key),
        children: t(key)
      },
      key
    )) }),
    member && state.members[member] ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      MemberDetail,
      {
        member: state.members[member],
        state,
        request,
        drafts,
        act,
        t,
        openMember,
        back
      },
      member
    ) : view === "members" ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      Members,
      {
        members: state.members,
        openMember,
        t,
        filter: memberFilter,
        setFilter: setMemberFilter
      }
    ) : view === "missions" ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      History,
      {
        run,
        request,
        t,
        select: (id) => {
          if (id !== run.id) openBoard(id);
          navigate("board");
        }
      }
    ) : view === "graph" ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      Graph,
      {
        members: state.members,
        posts,
        openMember,
        t,
        cursor,
        setCursor,
        locate: (n) => {
          setReading({ query: "#" + n, member: "", until: null, limit: 80 });
          navigate("board");
        }
      }
    ) : /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      Board,
      {
        state,
        posts,
        openMember,
        act,
        t,
        drafts,
        reading,
        setReading,
        boardTop
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("footer", { className: "pod-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(CopyAction, { state, t }),
      run.status === "active" && /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Confirm, { t, label: t("stop"), perform: () => act({ op: "stop" }) })
    ] })
  ] });
}
function LiveMission({ request, sessionId, runId, t, openBoard, draftFor, initialView, onLaunch }) {
  const [state, publish] = (0, import_react9.useState)(null);
  const [empty, setEmpty] = (0, import_react9.useState)(false);
  const [problem, report] = (0, import_react9.useState)("");
  const [actionError, setActionError] = (0, import_react9.useState)("");
  const [generation, retry] = (0, import_react9.useState)(0);
  const [newMission, setNewMission] = (0, import_react9.useState)(null);
  (0, import_react9.useEffect)(
    () => onLaunch((id) => {
      if (runId) {
        if (id !== runId) setNewMission(id);
        return;
      }
      setEmpty(false);
      publish(null);
      report("");
      setActionError("");
      retry((n) => n + 1);
    }),
    [runId, onLaunch]
  );
  (0, import_react9.useEffect)(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let current, timer;
    let retries = 0;
    async function watch() {
      do {
        let batch;
        try {
          batch = await request("watch", { runId, cursor: current?.seq, view: "board" }, signal);
        } catch (error) {
          if (signal.aborted) return;
          if (error.status === 404 && !runId && !current) {
            setEmpty(true);
            return;
          }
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
        try {
          current = applyBatch(current, batch);
        } catch (error) {
          if (!current || batch.snapshot) throw error;
          current = void 0;
          continue;
        }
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
      setActionError("");
      return true;
    } catch (error) {
      setActionError(
        action.op === "post" && error instanceof TypeError ? t("postUnconfirmed") : error.message
      );
      return false;
    }
  }
  return /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("section", { className: "dsh-pod-panel", "aria-label": t("title"), children: [
    newMission && !state?.hasNewerMission && /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-actions", children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("span", { role: "status", children: t("newMission") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => openBoard(newMission), children: t("viewMission") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { variant: "ghost", onClick: () => setNewMission(null), children: t("dismiss") })
    ] }),
    actionError && /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-warning", role: "alert", children: [
      actionError,
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => setActionError(""), children: t("dismiss") })
    ] }),
    problem && /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-warning", role: "alert", children: [
      problem,
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
        Action,
        {
          onClick: () => {
            report("");
            retry((n) => n + 1);
          },
          children: t("retry")
        }
      ),
      !state && runId && /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => openBoard(), children: t("backToLatest") }),
      !state && /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => openBoard(void 0, "missions"), children: t("missions") })
    ] }),
    empty ? /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-welcome", children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("h2", { children: t("welcome") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("p", { children: t("firstMission") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("div", { className: "pod-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("code", { children: t("demoCommand") }),
        /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(CopyAction, { command: t("demoCommand"), t })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("p", { children: t("startGuide") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(RuntimeCheck, { request, t }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => openBoard(void 0, "missions"), children: t("missions") }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
        Action,
        {
          onClick: () => {
            setEmpty(false);
            retry((n) => n + 1);
          },
          children: t("refresh")
        }
      )
    ] }) : state ? /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
      Mission,
      {
        state,
        request,
        act,
        t,
        openBoard,
        drafts: draftFor(state.run.id),
        initialView
      },
      state.run.id
    ) : !problem && /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("p", { role: "status", children: t("loading") })
  ] });
}
function Panel({ sessionId, useTabInfo, request, t, openBoard, onLaunch }) {
  const { tab } = useTabInfo();
  const runId = tab.navigation.params?.runId;
  const initialView = tab.navigation.params?.view === "missions" ? "missions" : "board";
  const draftFor = (0, import_react9.useMemo)(() => {
    const missions = /* @__PURE__ */ new Map();
    return (id) => {
      if (!missions.has(id)) missions.set(id, createDrafts());
      return missions.get(id);
    };
  }, [sessionId]);
  if (initialView === "missions" && !runId)
    return /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("section", { className: "dsh-pod-panel", "aria-label": t("title"), children: [
      /* @__PURE__ */ (0, import_jsx_runtime9.jsxs)("header", { className: "pod-actions", children: [
        /* @__PURE__ */ (0, import_jsx_runtime9.jsx)("h2", { children: t("missions") }),
        /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(Action, { onClick: () => openBoard(), children: t("openBoard") })
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(History, { request, t, select: openBoard, onLaunch }, sessionId)
    ] });
  return /* @__PURE__ */ (0, import_jsx_runtime9.jsx)(
    LiveMission,
    {
      initialView,
      sessionId,
      runId,
      request,
      openBoard,
      onLaunch,
      draftFor,
      t
    },
    sessionId + "/" + (runId || "") + "/" + initialView
  );
}

// src/desktop/locale.js
var labels = {
  title: ["Pod war room", "\u9CB8\u7FA4\u6218\u60C5\u5BA4"],
  openBoard: ["Open war room", "\u6253\u5F00\u9CB8\u7FA4\u6218\u60C5\u5BA4"],
  guide: ["Follow the team in this conversation", "\u67E5\u770B\u5F53\u524D\u4F1A\u8BDD\u91CC\u7684\u9CB8\u7FA4\u534F\u4F5C"],
  welcome: ["Start your first mission", "\u5F00\u59CB\u672C\u4F1A\u8BDD\u7684\u7B2C\u4E00\u4E2A\u4EFB\u52A1"],
  firstMission: [
    "Send this command in the conversation to try a team review offline. No model account is needed.",
    "\u5728\u4E3B\u4F1A\u8BDD\u53D1\u9001\u4E0B\u9762\u7684\u547D\u4EE4\uFF0C\u5C31\u80FD\u79BB\u7EBF\u4F53\u9A8C\u5206\u5DE5\u3001\u8FD4\u4FEE\u548C\u590D\u6838\uFF0C\u65E0\u9700\u767B\u5F55\u6A21\u578B\u3002"
  ],
  copyCommand: ["Copy command", "\u590D\u5236\u547D\u4EE4"],
  demoCommand: ["/pod demo", "/pod demo zh"],
  startGuide: [
    "For your own task, send /pod followed by the mission. Then open the war room from the conversation.",
    "\u8981\u5904\u7406\u81EA\u5DF1\u7684\u4EFB\u52A1\uFF0C\u5728\u4E3B\u4F1A\u8BDD\u8F93\u5165 /pod \u52A0\u4EFB\u52A1\u5185\u5BB9\uFF0C\u518D\u70B9\u51FB\u300C\u6253\u5F00\u9CB8\u7FA4\u6218\u60C5\u5BA4\u300D\u3002"
  ],
  refresh: ["Refresh", "\u5237\u65B0"],
  checkRuntimes: ["Check local runtimes", "\u68C0\u67E5\u672C\u5730\u8FD0\u884C\u65F6"],
  recheck: ["Check again", "\u91CD\u65B0\u68C0\u67E5"],
  checkingRuntimes: ["Looking for commands\u2026", "\u6B63\u5728\u67E5\u627E\u53EF\u6267\u884C\u6587\u4EF6\u2026"],
  runtimeInfo: [
    "Only checks for executable files. Sign-in, models and quotas are not tested.",
    "\u53EA\u68C0\u67E5\u53EF\u6267\u884C\u6587\u4EF6\uFF0C\u4E0D\u4F1A\u542F\u52A8\u7A0B\u5E8F\u6216\u9A8C\u8BC1\u767B\u5F55\u3001\u6A21\u578B\u548C\u989D\u5EA6\u3002"
  ],
  configTip: [
    "For a missing command, set its absolute path in config.json. New missions read the updated configuration.",
    "\u627E\u4E0D\u5230\u547D\u4EE4\u65F6\uFF0C\u53EF\u5728 config.json \u4E2D\u6307\u5B9A\u53EF\u6267\u884C\u6587\u4EF6\u7684\u7EDD\u5BF9\u8DEF\u5F84\u3002\u65B0\u4EFB\u52A1\u4F1A\u8BFB\u53D6\u66F4\u65B0\u540E\u7684\u914D\u7F6E\u3002"
  ],
  found: ["Found", "\u5DF2\u627E\u5230"],
  missing: ["Missing", "\u672A\u627E\u5230"],
  needsWorkspace: ["Check in workspace", "\u9700\u5728\u5DE5\u4F5C\u533A\u68C0\u67E5"],
  notExecutable: ["Cannot execute", "\u4E0D\u53EF\u6267\u884C"],
  defaultAgent: ["Default", "\u9ED8\u8BA4"],
  board: ["Message board", "\u7559\u8A00\u677F"],
  members: ["Members", "\u6210\u5458"],
  graph: ["Handoffs", "\u4EA4\u63A5\u56FE"],
  directedGraph: ["Handoffs by direction and post count", "\u4EA4\u63A5\u65B9\u5411\u4E0E\u7559\u8A00\u6B21\u6570"],
  routes: ["Handoff paths", "\u4EA4\u63A5\u8DEF\u5F84"],
  onePath: ["post", "\u6B21\u4EA4\u63A5"],
  pathCount: ["posts", "\u6B21\u4EA4\u63A5"],
  openMember: ["Open member", "\u67E5\u770B\u6210\u5458"],
  loading: ["Opening war room\u2026", "\u6B63\u5728\u6253\u5F00\u6218\u60C5\u5BA4\u2026"],
  retry: ["Retry", "\u91CD\u8BD5"],
  demo: ["Offline demo", "\u79BB\u7EBF\u6F14\u793A"],
  live: ["Live", "\u5B9E\u65F6"],
  archive: ["Archive", "\u5B58\u6863"],
  mission: ["Mission", "\u4EFB\u52A1"],
  missions: ["Mission history", "\u5386\u53F2\u4EFB\u52A1"],
  findMission: ["Search this conversation\u2019s missions", "\u641C\u7D22\u672C\u4F1A\u8BDD\u7684\u4EFB\u52A1\u6216\u7F16\u53F7"],
  noMissions: ["No matching missions in this conversation.", "\u5F53\u524D\u4F1A\u8BDD\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u4EFB\u52A1\u3002"],
  currentMission: ["Viewing", "\u6B63\u5728\u67E5\u770B"],
  backToLatest: ["Back to latest mission", "\u8FD4\u56DE\u6700\u65B0\u4EFB\u52A1"],
  newMission: ["A new mission started.", "\u672C\u4F1A\u8BDD\u6709\u65B0\u4EFB\u52A1\u3002"],
  viewMission: ["View mission", "\u5207\u5230\u65B0\u4EFB\u52A1"],
  report: ["Mission report", "\u534F\u4F5C\u62A5\u544A"],
  publicRecord: ["Public handoffs and reviews", "\u516C\u5F00\u4EA4\u63A5\u4E0E\u590D\u6838"],
  copyReport: ["Copy report", "\u590D\u5236\u62A5\u544A"],
  copyOutcome: ["Copy outcome", "\u590D\u5236\u7ED3\u8BBA"],
  copied: ["Copied", "\u5DF2\u590D\u5236"],
  copyManual: ["Select and copy the text below.", "\u8BF7\u9009\u4E2D\u4E0B\u65B9\u6587\u672C\u590D\u5236\u3002"],
  close: ["Close", "\u5173\u95ED"],
  locatePost: ["Open post", "\u67E5\u770B\u7559\u8A00"],
  reportHint: [
    "Markdown with the mission, outcome, roster and public handoffs. Check the text before sharing.",
    "Markdown \u5305\u542B\u4EFB\u52A1\u3001\u7ED3\u8BBA\u3001\u6210\u5458\u548C\u516C\u5F00\u4EA4\u63A5\u5185\u5BB9\uFF0C\u5206\u4EAB\u524D\u8BF7\u68C0\u67E5\u6B63\u6587\u3002"
  ],
  outcome: ["Mission outcome", "\u4EFB\u52A1\u7ED3\u8BBA"],
  reconnecting: ["Reconnecting\u2026", "\u6B63\u5728\u91CD\u8FDE\u2026"],
  active: ["In session", "\u534F\u4F5C\u4E2D"],
  complete: ["Complete", "\u5DF2\u5B8C\u6210"],
  stopped: ["Stopped", "\u5DF2\u505C\u6B62"],
  interrupted: ["Interrupted", "\u5DF2\u4E2D\u65AD"],
  snapshot: ["Snapshot", "\u53EA\u8BFB\u5FEB\u7167"],
  elapsed: ["Elapsed", "\u7528\u65F6"],
  pauseDispatch: ["Pause scheduling", "\u6682\u505C\u8C03\u5EA6"],
  resumeDispatch: ["Resume scheduling", "\u6062\u590D\u8C03\u5EA6"],
  dispatchPaused: ["Scheduling paused", "\u8C03\u5EA6\u5DF2\u6682\u505C"],
  scheduleHint: [
    "Current turns can finish. Queued work waits until you resume.",
    "\u5F53\u524D\u8F6E\u6B21\u4F1A\u7EE7\u7EED\u6267\u884C\uFF0C\u6062\u590D\u8C03\u5EA6\u540E\u624D\u4F1A\u542F\u52A8\u6392\u961F\u4E2D\u7684\u5DE5\u4F5C\u3002"
  ],
  expandTask: ["Show mission", "\u5C55\u5F00\u4EFB\u52A1"],
  collapse: ["Collapse", "\u6536\u8D77"],
  retryTurn: ["Retry turn", "\u91CD\u8BD5\u672C\u8F6E"],
  retryHint: [
    "Retries include pending messages. Check for changes made before the failure.",
    "\u91CD\u8BD5\u4F1A\u4E00\u5E76\u5904\u7406\u79EF\u538B\u7684\u7559\u8A00\uFF0C\u8BF7\u5148\u6838\u5BF9\u5931\u8D25\u524D\u53EF\u80FD\u5DF2\u5B8C\u6210\u7684\u6539\u52A8\u3002"
  ],
  requests: ["Pending requests", "\u5F85\u5904\u7406\u8BF7\u6C42"],
  remaining: ["Turn time left", "\u672C\u8F6E\u5269\u4F59"],
  deadlineHint: [
    "Waiting for approval counts toward the turn timeout, even when scheduling is paused.",
    "\u7B49\u5F85\u5BA1\u6279\u8BA1\u5165\u672C\u8F6E\u65F6\u9650\u3002\u6682\u505C\u8C03\u5EA6\u65F6\uFF0C\u5F53\u524D\u8F6E\u6B21\u4ECD\u5728\u8BA1\u65F6\u3002"
  ],
  toolInput: ["Tool input", "\u5DE5\u5177\u53C2\u6570"],
  previousPage: ["Previous page", "\u4E0A\u4E00\u9875"],
  nextPage: ["Next page", "\u4E0B\u4E00\u9875"],
  loadingPage: ["Loading page\u2026", "\u6B63\u5728\u52A0\u8F7D\u2026"],
  partialDetail: [
    "Only the first 24,000 characters are shown. Review the full request before deciding.",
    "\u8FD9\u91CC\u53EA\u663E\u793A\u524D 24,000 \u4E2A\u5B57\u7B26\uFF0C\u8BF7\u6838\u5BF9\u5B8C\u6574\u8BF7\u6C42\u540E\u518D\u51B3\u5B9A\u3002"
  ],
  previous: ["Previous", "\u4E0A\u4E00\u6761"],
  next: ["Next", "\u4E0B\u4E00\u6761"],
  verified: ["Verified", "\u5DF2\u590D\u6838"],
  result: ["Outcome", "\u7ED3\u8BBA"],
  question: ["Question", "\u63D0\u95EE"],
  brief: ["Assignment", "\u5206\u5DE5"],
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
  allStatuses: ["All statuses", "\u5168\u90E8\u72B6\u6001"],
  follow: ["Follow", "\u8DDF\u968F\u6700\u65B0"],
  earlier: ["Load earlier", "\u52A0\u8F7D\u66F4\u65E9\u8BB0\u5F55"],
  later: ["Load later", "\u52A0\u8F7D\u540E\u7EED\u7559\u8A00"],
  context: ["View context", "\u67E5\u770B\u4E0A\u4E0B\u6587"],
  backToMatches: ["Back to results", "\u8FD4\u56DE\u641C\u7D22\u7ED3\u679C"],
  surrounding: ["Context", "\u524D\u540E\u7559\u8A00"],
  empty: ["No matching posts.", "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u7559\u8A00\u3002"],
  posts: ["shared posts", "\u6761\u5171\u4EAB\u7559\u8A00"],
  message: ["Post to the board", "\u516C\u5F00\u7559\u8A00"],
  mentionRecipients: ["Mention a recipient", "\u9009\u62E9\u8981\u63D0\u53CA\u7684\u6536\u4EF6\u4EBA"],
  recipients: ["recipients", "\u540D\u6536\u4EF6\u4EBA"],
  mentionGroup: ["Group", "\u6210\u5458\u7EC4"],
  forkedFrom: ["Forked from", "\u5206\u53C9\u81EA"],
  noMentions: ["No matching recipients.", "\u6CA1\u6709\u5339\u914D\u7684\u6536\u4EF6\u4EBA\u3002"],
  direct: ["Direct message", "\u79C1\u4FE1"],
  send: ["Send", "\u53D1\u9001"],
  sending: ["Sending\u2026", "\u53D1\u9001\u4E2D\u2026"],
  unsent: ["Unsent draft. Select to copy.", "\u8349\u7A3F\u672A\u53D1\u9001\uFF0C\u9009\u4E2D\u53EF\u590D\u5236\u3002"],
  postUnconfirmed: [
    "No confirmation received. Check the conversation before retrying the unchanged draft.",
    "\u672A\u6536\u5230\u53D1\u9001\u786E\u8BA4\u3002\u8BF7\u5148\u6838\u5BF9\u7559\u8A00\uFF0C\u518D\u7528\u539F\u8349\u7A3F\u91CD\u8BD5\u3002"
  ],
  notify: ["Notify", "\u901A\u77E5"],
  unmatched: ["Unavailable", "\u672A\u5339\u914D\u5230"],
  chooseTarget: ["Choose a recipient or remove the final @", "\u8BF7\u9009\u62E9\u6536\u4EF6\u4EBA\u6216\u5220\u53BB\u672B\u5C3E\u7684 @"],
  checkTarget: ["Check the handle or add @coordinator", "\u8BF7\u68C0\u67E5\u540D\u79F0\u6216\u52A0\u4E0A @coordinator"],
  sendHint: ["Ctrl or \u2318 + Enter to send", "Ctrl \u6216 \u2318 + Enter \u53D1\u9001"],
  tooLong: ["Limit 64,000. Remove at least", "\u6700\u591A 64,000 \u5B57\u7B26\uFF0C\u9700\u5220\u51CF"],
  retryOnSend: ["Sending retries the failed turn for", "\u53D1\u9001\u5C06\u91CD\u8BD5\u5931\u8D25\u8F6E\u6B21"],
  retryMany: ["Sending will retry failed turns", "\u53D1\u9001\u5C06\u91CD\u8BD5\u5931\u8D25\u8F6E\u6B21"],
  deliverOnResume: ["Queued until scheduling resumes", "\u6062\u590D\u8C03\u5EA6\u540E\u5904\u7406"],
  incoming: ["new posts", "\u6761\u65B0\u7559\u8A00"],
  clearFilters: ["Clear filters", "\u6E05\u9664\u7B5B\u9009"],
  matches: ["matches", "\u6761\u5339\u914D"],
  target: ["Message the coordinator or @mention a member", "\u53D1\u7ED9\u534F\u8C03\u8005\uFF0C\u6216 @ \u6307\u5B9A\u6210\u5458"],
  newFor: ["Unread for", "\u672A\u8BFB\u5206\u754C"],
  searchMembers: ["Find a member", "\u641C\u7D22\u6210\u5458"],
  noMembers: ["No matching members.", "\u6CA1\u6709\u7B26\u5408\u6761\u4EF6\u7684\u6210\u5458\u3002"],
  back: ["Back", "\u8FD4\u56DE"],
  turns: ["Turns", "\u8F6E\u6B21"],
  history: ["Turn history", "\u8F6E\u6B21\u8BB0\u5F55"],
  tool: ["Tool", "\u5DE5\u5177"],
  postAction: ["Post", "\u7559\u8A00"],
  passAction: ["Submit review", "\u63D0\u4EA4\u590D\u6838\u610F\u89C1"],
  finishAction: ["Submit outcome", "\u63D0\u4EA4\u7ED3\u8BBA"],
  rawReply: ["Original reply", "\u67E5\u770B\u539F\u59CB\u56DE\u590D"],
  savedReply: ["Show saved excerpt", "\u5C55\u5F00\u5DF2\u4FDD\u5B58\u7684\u7247\u6BB5"],
  savedTail: ["Reply ending only", "\u4EC5\u4FDD\u7559\u56DE\u590D\u672B\u5C3E"],
  savedStart: ["Tool title excerpt", "\u4EC5\u4FDD\u7559\u5DE5\u5177\u6807\u9898\u5F00\u5934"],
  latestTraces: ["New activity \xB7 Show latest", "\u6709\u65B0\u8BB0\u5F55 \xB7 \u67E5\u770B\u6700\u65B0"],
  loadingHistory: ["Loading history\u2026", "\u6B63\u5728\u52A0\u8F7D\u8F6E\u6B21\u8BB0\u5F55\u2026"],
  noHistory: ["No recorded activity yet.", "\u6682\u65F6\u6CA1\u6709\u8F6E\u6B21\u8BB0\u5F55\u3002"],
  conversation: ["Conversation", "\u6210\u5458\u5BF9\u8BDD"],
  searchConversation: ["Search conversation", "\u641C\u7D22\u6210\u5458\u5BF9\u8BDD"],
  privateOnly: ["Direct only", "\u4EC5\u770B\u79C1\u4FE1"],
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
var panel_default = ".dsh-pod-panel {\n  --pod-ink: #eef6f7;\n  --pod-muted: #aec1cd;\n  --pod-line: #304957;\n  --pod-bg: #0d1e2b;\n  --pod-mint: #a6efce;\n  --pod-amber: #f2ce8c;\n  --dsw-alias-label-primary: var(--pod-ink);\n  --dsw-alias-label-tertiary: var(--pod-muted);\n  --dsw-alias-label-primary-foreground: #09241d;\n  --dsw-alias-button-primary-fill: var(--pod-mint);\n  --dsw-alias-button-primary-hover: #c6f8e2;\n  --dsw-alias-interactive-bg-hover: #203846;\n  --dsw-alias-interactive-bg-active: #294653;\n  --dsw-alias-bg-layer-1: #102634;\n  --dsw-alias-border-l4: var(--pod-line);\n  --dsw-alias-border-l3: #527083;\n  --dsw-alias-state-business-primary: var(--pod-mint);\n  box-sizing: border-box;\n  display: flex;\n  flex-direction: column;\n  height: 100%;\n  width: 100%;\n  min-width: 0;\n  min-height: 0;\n  overflow: auto;\n  container-type: inline-size;\n  color-scheme: dark;\n  color: var(--pod-ink);\n  background: var(--pod-bg);\n  font-family: inherit;\n  font-size: 14px;\n  line-height: 1.55;\n  padding: 18px;\n  scrollbar-color: #466574 var(--pod-bg);\n  font-variant-numeric: tabular-nums;\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel > * {\n  flex-shrink: 0;\n  min-width: 0;\n}\n.dsh-pod-panel *,\n.dsh-pod-panel *::before,\n.dsh-pod-panel *::after {\n  box-sizing: border-box;\n}\n.dsh-pod-panel :focus-visible {\n  outline: 2px solid var(--pod-mint);\n  outline-offset: 2px;\n}\n.dsh-pod-panel ::selection {\n  color: #08251e;\n  background: var(--pod-mint);\n}\n.dsh-pod-panel :is(p, h2, h3, h4, pre) {\n  margin: 0;\n}\n.dsh-pod-panel h2 {\n  font-size: 21px;\n  line-height: 1.32;\n  letter-spacing: -0.018em;\n  white-space: pre-wrap;\n  margin: 7px 0;\n  font-weight: 620;\n}\n.dsh-pod-panel h3 {\n  font-size: 21px;\n  color: var(--pod-ink);\n}\n.dsh-pod-panel h4 {\n  font-size: 14px;\n  margin-top: 8px;\n}\n.dsh-pod-panel :is(p, pre, code) {\n  white-space: pre-wrap;\n}\n.dsh-pod-panel :is(select, textarea) {\n  font: inherit;\n  font-size: 13px;\n  color: var(--pod-ink);\n  background: #102634;\n  border: 1px solid var(--pod-line);\n  border-radius: 6px;\n  padding: 5px 8px;\n  max-width: 100%;\n}\n.dsh-pod-panel textarea {\n  display: block;\n  width: 100%;\n  resize: vertical;\n  caret-color: var(--pod-mint);\n}\n.dsh-pod-panel textarea::placeholder {\n  color: var(--pod-muted);\n}\n.dsh-pod-panel :is(.pod-meta, .pod-byline, .pod-tools, .pod-actions, .pod-playback) {\n  display: flex;\n  align-items: center;\n  gap: 7px;\n  flex-wrap: wrap;\n}\n.dsh-pod-panel .pod-meta {\n  color: var(--pod-muted);\n  font-size: 12px;\n  gap: 12px;\n  font-variant-numeric: tabular-nums;\n}\n.dsh-pod-panel .pod-welcome {\n  max-width: 36em;\n}\n.dsh-pod-panel .pod-welcome > p {\n  margin: 12px 0;\n  color: var(--pod-muted);\n}\n.dsh-pod-panel .pod-welcome code {\n  font-size: 15px;\n  color: var(--pod-mint);\n  margin-right: 8px;\n}\n.dsh-pod-panel .pod-header {\n  margin-bottom: 8px;\n}\n.dsh-pod-panel .pod-schedule {\n  margin-left: auto;\n}\n.dsh-pod-panel .pod-hold {\n  font-size: 13px;\n  margin-top: 6px;\n  color: var(--pod-amber);\n}\n.dsh-pod-panel :is(.pod-clamp, .pod-member-brief) {\n  display: -webkit-box;\n  -webkit-line-clamp: 2;\n  -webkit-box-orient: vertical;\n  overflow: hidden;\n}\n.dsh-pod-panel .pod-activity {\n  margin-top: 8px;\n}\n.dsh-pod-panel .pod-activity button {\n  appearance: none;\n  background: transparent;\n  border: 0;\n  display: flex;\n  gap: 8px;\n  width: 100%;\n  padding: 3px 0;\n  cursor: pointer;\n  font: inherit;\n  font-size: 13px;\n  color: var(--pod-muted);\n  text-align: left;\n}\n.dsh-pod-panel .pod-activity button:hover {\n  color: var(--pod-ink);\n}\n.dsh-pod-panel .pod-activity :is(strong, span) {\n  white-space: nowrap;\n  text-overflow: ellipsis;\n  overflow: hidden;\n}\n.dsh-pod-panel .pod-activity strong {\n  flex-shrink: 0;\n  max-width: 47%;\n}\n.dsh-pod-panel [data-status='complete'],\n.dsh-pod-panel [data-status='active'],\n.dsh-pod-panel [data-role='coordinator'] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel [data-status='paused'],\n.dsh-pod-panel [data-status='approval'],\n.dsh-pod-panel [data-role='monitor'] {\n  color: var(--pod-amber);\n}\n.dsh-pod-panel [data-role='worker'] {\n  color: #96d4fa;\n}\n.dsh-pod-panel [data-role='verifier'] {\n  color: #cbbcf5;\n}\n.dsh-pod-panel .pod-header [data-status] {\n  font-weight: 650;\n}\n.dsh-pod-panel .pod-header [data-status]::before {\n  content: '';\n  display: inline-block;\n  width: 7px;\n  height: 7px;\n  border-radius: 50%;\n  margin-right: 5px;\n  background: currentColor;\n}\n.dsh-pod-panel .pod-nav {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 2px;\n  border-bottom: 1px solid var(--pod-line);\n  margin: 10px 0 12px;\n}\n.dsh-pod-panel .pod-nav button {\n  border-radius: 0;\n  height: 36px;\n}\n.dsh-pod-panel .pod-nav button:last-child {\n  margin-left: auto;\n}\n.dsh-pod-panel .pod-nav [aria-current] {\n  box-shadow: inset 0 -2px var(--pod-mint);\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-tools {\n  margin: 6px 0;\n}\n.dsh-pod-panel .pod-tools > span:first-child {\n  flex: 1 1 88px;\n  min-width: 80px;\n}\n.dsh-pod-panel .pod-tools select {\n  min-width: 0;\n  max-width: 46%;\n}\n.dsh-pod-panel .pod-tools [aria-pressed='true'] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-incoming {\n  color: var(--pod-amber);\n  border-color: currentColor;\n}\n.dsh-pod-panel :is(.pod-filter-meta, .pod-send-row) {\n  display: flex;\n  justify-content: space-between;\n  align-items: center;\n  gap: 8px;\n  width: 100%;\n  color: var(--pod-muted);\n  font-size: 12px;\n}\n.dsh-pod-panel .pod-send-row [data-warning='true'] {\n  color: var(--pod-amber);\n}\n.dsh-pod-panel .pod-send-row button {\n  flex-shrink: 0;\n  white-space: nowrap;\n}\n.dsh-pod-panel .pod-feed {\n  overflow-anchor: none;\n  flex: 1 0 155px;\n  min-height: 155px;\n  overflow: auto;\n  scrollbar-gutter: stable;\n  padding-right: 6px;\n}\n.dsh-pod-panel .pod-post {\n  padding: 12px 0;\n  border-bottom: 1px solid var(--pod-line);\n}\n.dsh-pod-panel .pod-post p {\n  margin-top: 4px;\n  font-size: 14px;\n  line-height: 1.55;\n}\n.dsh-pod-panel .pod-byline {\n  font-size: 12px;\n  gap: 5px;\n  color: var(--pod-muted);\n}\n.dsh-pod-panel .pod-byline time {\n  margin-left: auto;\n  font-variant-numeric: tabular-nums;\n}\n.dsh-pod-panel .pod-name {\n  appearance: none;\n  border: 0;\n  background: none;\n  padding: 1px 0;\n  cursor: pointer;\n  font: inherit;\n  font-weight: 650;\n}\n.dsh-pod-panel .pod-name:not([data-role]) {\n  color: inherit;\n}\n.dsh-pod-panel .pod-kind:is([data-kind='verified'], [data-kind='result']) {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-kind[data-kind='question'] {\n  color: var(--pod-amber);\n}\n.dsh-pod-panel .pod-name:hover {\n  text-decoration: underline;\n}\n.dsh-pod-panel :is(.pod-unread, .pod-muted) {\n  color: var(--pod-muted);\n  font-size: 12px;\n  padding: 8px 0;\n}\n.dsh-pod-panel .pod-compose {\n  display: grid;\n  scroll-margin-block-end: 12px;\n  grid-template-columns: minmax(0, 1fr);\n  justify-items: end;\n  gap: 6px;\n  margin-top: 12px;\n}\n.dsh-pod-panel .pod-compose :is(label, [role='status']) {\n  max-height: 5em;\n  overflow: auto;\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel .pod-compose > label,\n.dsh-pod-panel .pod-address {\n  width: 100%;\n  font-size: 12px;\n  color: var(--pod-muted);\n}\n.dsh-pod-panel .pod-directory {\n  display: grid;\n  gap: 3px;\n}\n.dsh-pod-panel .pod-member {\n  width: 100%;\n  display: grid;\n  grid-template-columns: 1fr auto;\n  align-items: center;\n  gap: 2px 12px;\n  padding: 10px 0;\n  font: inherit;\n  text-align: left;\n  border: 0;\n  border-bottom: 1px solid var(--pod-line);\n  background: transparent;\n  color: var(--pod-muted);\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-member strong {\n  grid-column: 1;\n  grid-row: 1;\n  color: var(--pod-ink);\n  font-size: 15px;\n}\n.dsh-pod-panel .pod-member .pod-role {\n  grid-column: 2;\n  grid-row: 1;\n}\n.dsh-pod-panel .pod-member span {\n  font-size: 12px;\n}\n.dsh-pod-panel .pod-member [data-status] {\n  text-align: right;\n}\n.dsh-pod-panel .pod-member-brief {\n  grid-column: 1 / -1;\n  font-size: 13px;\n}\n.dsh-pod-panel .pod-member:hover {\n  background: #162e3c;\n}\n.dsh-pod-panel .pod-history-row {\n  display: grid;\n  gap: 5px;\n  appearance: none;\n  font: inherit;\n  color: var(--pod-ink);\n  background: transparent;\n  border: 0;\n  border-bottom: 1px solid var(--pod-line);\n  padding: 12px 0;\n  text-align: left;\n  cursor: pointer;\n  min-width: 0;\n}\n.dsh-pod-panel .pod-history-row:hover,\n.dsh-pod-panel .pod-history-row[aria-current] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-detail {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr);\n  gap: 9px;\n  justify-items: start;\n}\n.dsh-pod-panel .pod-detail > :is(form, .pod-conversation, details, .pod-warning) {\n  width: 100%;\n}\n.dsh-pod-panel .pod-conversation button[aria-pressed='true'] {\n  background: var(--dsw-alias-interactive-bg-active);\n  border-color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-detail .pod-warning button {\n  margin-top: 8px;\n}\n.dsh-pod-panel :is(.pod-result, .pod-traces) {\n  padding: 8px 0;\n  border-block: 1px solid var(--pod-line);\n}\n.dsh-pod-panel summary {\n  font-weight: 600;\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-result summary {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-result p {\n  margin-bottom: 10px;\n  max-height: 35vh;\n  overflow: auto;\n}\n.dsh-pod-panel .pod-manual-copy {\n  width: 100%;\n}\n.dsh-pod-panel details p {\n  margin-top: 8px;\n}\n.dsh-pod-panel :is(.pod-warning, .pod-request) {\n  color: var(--pod-amber);\n  padding: 10px;\n  background: #2a2a24;\n  border-radius: 6px;\n  margin: 7px 0;\n}\n.dsh-pod-panel .pod-request :is(textarea, pre, p, .pod-actions) {\n  margin-top: 6px;\n}\n.dsh-pod-panel .pod-requests > .pod-actions {\n  font-size: 13px;\n  color: var(--pod-amber);\n}\n.dsh-pod-panel .pod-deadline {\n  margin-top: 3px;\n  font-size: 13px;\n}\n.dsh-pod-panel .pod-requests .pod-actions button {\n  max-width: 100%;\n  height: auto;\n  white-space: normal;\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel .pod-request[hidden] {\n  display: none;\n}\n.dsh-pod-panel .pod-request button {\n  max-width: 100%;\n  height: auto;\n  white-space: normal;\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel .pod-traces details {\n  color: var(--pod-muted);\n  padding-top: 3px;\n  font-size: 13px;\n}\n.dsh-pod-panel :is(.pod-request, .pod-traces) pre {\n  white-space: pre-wrap;\n  max-height: 22vh;\n  overflow: auto;\n  overflow-wrap: anywhere;\n  font-size: 13px;\n}\n.dsh-pod-panel .pod-graph svg {\n  display: block;\n  width: 100%;\n  max-height: 47vh;\n  fill: var(--pod-ink);\n}\n.dsh-pod-panel .pod-graph svg g[role='button'] {\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-playback {\n  flex-wrap: nowrap;\n}\n.dsh-pod-panel .pod-playback input {\n  flex: 1;\n  width: 0;\n  accent-color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-graph p {\n  margin: 8px 0;\n}\n.dsh-pod-panel footer {\n  margin-top: 14px;\n  justify-content: space-between;\n}\n@container (min-width: 650px) {\n  .dsh-pod-panel .pod-member {\n    grid-template-columns: minmax(100px, 1fr) 95px 100px 110px;\n    gap: 12px;\n  }\n  .dsh-pod-panel h2 {\n    font-size: 24px;\n  }\n}\n\n.pod-chat-entry {\n  max-width: 100%;\n  min-width: 0;\n}\n.pod-chat-entry > :is(svg, span:first-of-type) {\n  flex-shrink: 0;\n}\n.pod-chat-task {\n  max-inline-size: 26ch;\n  color: var(--dsw-alias-label-secondary, inherit);\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-weight: normal;\n}\n\n.dsh-pod-panel .pod-context {\n  border: 0;\n  background: none;\n  padding: 2px 0 2px 3px;\n  color: var(--pod-mint);\n  font: inherit;\n  cursor: pointer;\n}\n.dsh-pod-panel .pod-context:hover {\n  text-decoration: underline;\n}\n.dsh-pod-panel .pod-post[aria-current] {\n  padding-inline: 10px;\n  background: #153436;\n  border-left: 3px solid var(--pod-mint);\n}\n.dsh-pod-panel .pod-post mark {\n  background: var(--pod-amber);\n  color: #252114;\n}\n\n.dsh-pod-panel .pod-runtimes {\n  margin-block: 4px 8px;\n  color: var(--pod-muted);\n  font-size: 13px;\n}\n.dsh-pod-panel .pod-runtimes summary {\n  color: var(--pod-ink);\n}\n.dsh-pod-panel .pod-runtimes p {\n  margin: 6px 0;\n}\n.dsh-pod-panel .pod-runtime {\n  display: flex;\n  align-items: baseline;\n  flex-wrap: wrap;\n  gap: 8px;\n  padding: 5px 0;\n  border-bottom: 1px solid var(--pod-line);\n  overflow-wrap: anywhere;\n}\n.dsh-pod-panel .pod-runtime strong {\n  color: var(--pod-ink);\n}\n.dsh-pod-panel .pod-runtime [data-available] {\n  color: var(--pod-amber);\n  margin-left: auto;\n}\n.dsh-pod-panel .pod-runtime [data-available='true'] {\n  color: var(--pod-mint);\n}\n.dsh-pod-panel .pod-runtimes button {\n  margin-top: 6px;\n}\n.dsh-pod-panel .pod-trace-note {\n  display: block;\n  color: var(--pod-amber);\n  font-size: 12px;\n}\n.dsh-pod-panel :is(.pod-question, .pod-replay-post, .pod-warning > p) {\n  max-height: 24vh;\n  overflow: auto;\n}\n.dsh-pod-panel .pod-retry-hint {\n  color: var(--pod-muted);\n  margin-top: 6px;\n  font-size: 13px;\n}\n";

// src/web/graph.css
var graph_default = ".pod-routes {\n  color: #aec1cd;\n  font-size: 13px;\n}\n.pod-routes > div {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px;\n}\n.pod-routes select {\n  min-width: 0;\n  max-width: 58%;\n}\n.pod-routes ol {\n  max-height: 42vh;\n  overflow: auto;\n  margin: 0;\n  padding: 0;\n  scrollbar-color: #466574 transparent;\n  list-style: none;\n}\n.pod-routes li {\n  display: flex;\n  align-items: center;\n  flex-wrap: wrap;\n  gap: 2px 12px;\n  padding: 9px 1px;\n  border-bottom: 1px solid #304957;\n}\n.pod-routes li > div {\n  display: flex;\n  align-items: baseline;\n  flex-wrap: wrap;\n  gap: 2px 6px;\n  flex: 1 1 290px;\n}\n.pod-routes li > span {\n  font-variant-numeric: tabular-nums;\n}\n.pod-routes li button {\n  min-width: 0;\n  max-width: 100%;\n  padding: 3px 0;\n  text-align: left;\n  color: #96d4fa;\n  background: transparent;\n  font: inherit;\n  line-height: 1.4;\n  overflow-wrap: anywhere;\n  white-space: normal;\n  border: 0;\n  cursor: pointer;\n}\n.pod-routes button[data-role='verifier'] {\n  color: #cbbcf5;\n}\n.pod-routes button[data-role='monitor'] {\n  color: #f2ce8c;\n}\n.pod-routes button[data-role='coordinator'],\n.pod-routes li > button {\n  color: #a6efce;\n}\n.pod-routes button:hover {\n  text-decoration: underline;\n}\n";

// src/web/mentions.css
var mentions_default = ".pod-address {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: baseline;\n  column-gap: 8px;\n}\n.pod-address details {\n  min-width: 0;\n}\n.pod-address details[open] {\n  flex-basis: 100%;\n}\n.pod-address summary {\n  cursor: pointer;\n}\n.pod-address details > div {\n  max-height: 8em;\n  overflow: auto;\n  overscroll-behavior: contain;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n.pod-mention-field {\n  position: relative;\n  width: 100%;\n  min-width: 0;\n}\n.pod-mention-menu {\n  position: absolute;\n  z-index: 3;\n  inset-inline: 0;\n  bottom: calc(100% + 5px);\n  padding: 3px;\n  color: #eef6f7;\n  background: #102634;\n  border: 1px solid #527083;\n  border-radius: 6px;\n  font-size: 13px;\n  line-height: 1.4;\n}\n.pod-mention-menu[hidden],\n.pod-mention-menu [hidden] {\n  display: none;\n}\n.pod-mention-menu [role='listbox'] {\n  position: relative;\n  max-height: min(210px, 32vh);\n  overflow-y: auto;\n  overscroll-behavior: contain;\n}\n.pod-mention-menu [role='option'] {\n  appearance: none;\n  width: 100%;\n  border: 0;\n  background: transparent;\n  color: inherit;\n  font: inherit;\n  text-align: start;\n  display: flex;\n  align-items: baseline;\n  justify-content: space-between;\n  flex-wrap: wrap;\n  gap: 2px 10px;\n  padding: 7px 9px;\n  border-radius: 4px;\n  cursor: pointer;\n  overflow-wrap: anywhere;\n}\n.pod-mention-menu [role='option']:hover {\n  background: #203846;\n}\n.pod-mention-menu [aria-selected='true'] {\n  background: #294653;\n  color: #a6efce;\n}\n.pod-mention-menu small,\n.pod-mention-menu [role='status'] {\n  font-size: 12px;\n  color: #aec1cd;\n}\n.pod-mention-menu [role='status'] {\n  padding: 7px 9px;\n}\n\n/* The same compact byline is used in the sidebar and the standalone feed. */\n.pod-recipients {\n  min-width: 0;\n  overflow-wrap: anywhere;\n}\n.pod-recipients > div {\n  max-height: 10em;\n  overflow: auto;\n  padding: 4px 3px;\n}\n.pod-recipients button[data-member],\n.post .pod-recipients button {\n  display: inline;\n  padding: 0;\n  margin: 0;\n  min-height: 0;\n  font: inherit;\n  color: inherit;\n  background: none;\n  border: 0;\n  text-align: start;\n  cursor: pointer;\n  overflow-wrap: anywhere;\n}\n.pod-recipients button:hover,\n.pod-recipients button:focus-visible {\n  text-decoration: underline;\n  text-underline-offset: 3px;\n}\n";

// src/desktop/index.jsx
var import_jsx_runtime10 = require("react/jsx-runtime");
var kind = "dsh-pod";
var commandResult = /^DSH Pod · (Mission|War room|History) · ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/;
function commandTarget(text) {
  if (text === "DSH Pod \xB7 History") return { kind: "History" };
  const match = commandResult.exec(text);
  if (match) return { kind: match[1], runId: match[2] };
}
var inject = ["commandUi", "locale", "sidebarRight", "sidebarRightTabs", "slots"];
function PodIcon() {
  return /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)(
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
        /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("path", { d: "M3 11c4 .3 6-1 9-4 3 3 5 4.3 9 4-1 5-4 7-9 7s-8-2-9-7Z" }),
        /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("path", { d: "M8 12c1 1 2.3 1.5 4 1.5s3-.5 4-1.5" })
      ]
    }
  );
}
function PodCommand({ node: node2, openBoard, t }) {
  const result = node2.outcome;
  const match = result?.kind === "success" && commandTarget(result.text ?? "");
  if (match) {
    const mission = node2.args?.trim();
    const history = match.kind === "History";
    const isBoardCommand = mission === "board" || history;
    const entry = /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)(
      Action,
      {
        className: "pod-chat-entry",
        onClick: () => openBoard(match.runId, history ? "missions" : "board"),
        children: [
          /* @__PURE__ */ (0, import_jsx_runtime10.jsx)(PodIcon, {}),
          /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("span", { children: t(history ? "missions" : "openBoard") }),
          mission && !isBoardCommand && /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("span", { className: "pod-chat-task", title: mission, children: mission })
        ]
      }
    );
    if (match.kind !== "Mission")
      return /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("details", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("summary", { children: [
          "/pod ",
          mission
        ] }),
        entry
      ] });
    return entry;
  }
  if (!result?.text) return /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("code", { children: "/pod" });
  return /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("details", { open: result.kind === "error" || node2.args?.trim() === "doctor", children: [
    /* @__PURE__ */ (0, import_jsx_runtime10.jsxs)("summary", { children: [
      "/pod ",
      node2.args
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime10.jsx)("p", { style: { whiteSpace: "pre-wrap" }, children: result.text })
  ] });
}
function apply(ctx) {
  ctx.effect(() => ctx.locale.register(kind, dictionaries), "dsh-pod labels");
  const t = ctx.locale.bind(kind);
  ctx.effect(() => {
    const sheet = document.createElement("style");
    sheet.textContent = panel_default + "\n" + mentions_default + "\n" + graph_default;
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
  const launches = /* @__PURE__ */ new Set();
  const openBoard = (sessionId, runId, view = "board") => ctx.sidebarRight.openTabIn(sessionId, kind, { params: { runId, view } });
  ctx.slots.inject(
    "sidebar.right.pane.tab",
    () => ctx.slots.register(
      {
        name: "sidebar.right.pane.tab",
        key: kind,
        locale: kind,
        inject: (sessionId) => ({
          openBoard: (runId, view) => openBoard(sessionId, runId, view),
          onLaunch(listener) {
            const notify = (id, runId) => {
              if (id === sessionId) listener(runId);
            };
            launches.add(notify);
            return () => launches.delete(notify);
          },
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
  ctx.slots.inject(
    "conversation.chat.commandview",
    () => ctx.slots.register(
      {
        name: "conversation.chat.commandview",
        key: "pod",
        locale: kind,
        inject: (sessionId) => ({ openBoard: (runId, view) => openBoard(sessionId, runId, view) })
      },
      PodCommand
    )
  );
  ctx.on("command/executed", (sessionId, command, result) => {
    if (command !== "pod" || result.kind !== "success" || typeof result.text !== "string") return;
    const match = commandTarget(result.text);
    if (match?.kind === "Mission") {
      for (const notify of launches) notify(sessionId, match.runId);
    }
    if (match?.kind === "War room") openBoard(sessionId, match.runId);
    if (match?.kind === "History") openBoard(sessionId, match.runId, "missions");
  });
}
return module.exports; } });

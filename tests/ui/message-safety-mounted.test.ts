// The conversation (2026-12-26), real MessageCenter in Chromium at 390 px: a received message is
// confirmed read only once shown (p2.1), date and time (p2.9, p8.5), a lost reply leaves no draft to
// send again (p8.o2), report a message, block and unblock a person. Every request is a fake.
import test from "node:test";
import assert from "node:assert/strict";
import { PRELUDE, skip, withScenarios } from "./phase2-lot-b-harness";

const ENTRY = `
import { createElement as h, useState } from "react";
import { createRoot } from "react-dom/client";
import { MessageCenter } from "./components/app/forms";
${PRELUDE}
const J = "d0000000-0000-4000-8000-000000000001", ME = "c0000000-0000-4000-8000-000000000001", ARTISAN = "a0000000-0000-4000-8000-000000000001";
const job = { id: J, client_id: ME, artisan_id: ARTISAN, site_id: null, category: "panel", description: "Tableau", address: "3 rue", postal_code: "97200", city: "Fort-de-France", urgency: "scheduled", status: "assigned", estimate_min_cents: 1, estimate_max_cents: 2, created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z" };
const mid = (n) => "e0000000-0000-4000-8000-" + String(n).padStart(12, "0");
const msg = (n, author = ARTISAN, body = "Message " + n) => ({ id: mid(n), intervention_id: J, author_id: author, body, created_at: new Date(Date.parse("2026-11-05T14:05:00Z") + n * 60000).toISOString() });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const context = { generation: () => 1, userId: () => ME };
let messages, read, marked, safety, commands, sends, setPreview, reply, older;
function open(initial, { spacer = 0, onSubmit = async () => true } = {}) {
  messages = initial; read = new Set(); marked = []; commands = []; sends = []; reply = null; older = null;
  safety = { writing_blocked: false, reported_messages: [], authors: [{ user_id: ARTISAN, can_block: true }], blocked: [] };
  const answer = async (url, init) => {
    const path = String(url), body = init && init.body ? JSON.parse(init.body) : null;
    if (path.startsWith("/api/messages/read-state")) {
      if (body.action === "mark_read") { marked.push(...body.message_ids); body.message_ids.forEach((id) => read.add(id)); }
      return json({ rows: body.message_ids.map((id) => ({ message_id: id, read: read.has(id) })) });
    }
    if (path.startsWith("/api/messages/safety")) {
      if (!body) return json(safety);
      commands.push(body);
      if (reply) return json({ error: reply }, 409);
      if (body.action === "report") safety = { ...safety, reported_messages: [body.message_id] };
      if (body.action === "block") safety = { ...safety, authors: [{ user_id: ARTISAN, can_block: false }], blocked: [{ user_id: ARTISAN, name: "Alain Exemple", blocked_at: "2026-12-26T10:00:00Z" }] };
      if (body.action === "unblock") safety = { ...safety, authors: [{ user_id: ARTISAN, can_block: true }], blocked: [] };
      return json({ ok: true });
    }
    if (path.startsWith("/api/messages?") && older) return path.includes("cursor=") ? json({ messages: [...older].reverse(), page: { limit: 25, has_more: false, next_cursor: null } }) : json({ messages: [...messages].reverse(), page: { limit: 25, has_more: true, next_cursor: "c1" } });
    if (path.startsWith("/api/messages?")) return json({ messages: [...messages].reverse(), page: { has_more: false, next_cursor: null } });
    return json({ error: "x" }, 503);
  };
  window.fetch = answer;
  const div = mountPoint();
  function Host() {
    const [preview, set] = useState([]);
    setPreview = set;
    // 16 px: the side margin of the real page on a phone.
    return h("div", { style: { padding: "0 16px" } }, h("div", { style: { height: spacer } }), h(MessageCenter, { interventions: [job], messages: preview, role: "client", profileId: ME, selectedId: J, busy: false, live: true, context, fetchHistory: answer, photoFetch: answer, onSubmit: async (...args) => { sends.push(args); return onSubmit(...args); } }));
  }
  createRoot(div).render(h(Host));
  return div;
}
const bubble = (div, n) => div.querySelector('[data-message-id="' + mid(n) + '"]');
window.scenarios = {
  async read() {
    const div = open(Array.from({ length: 20 }, (_, i) => msg(i + 1)));
    await until(() => bubble(div, 20));
    const list = div.querySelector(".message-history");
    window.scrollTo(0, list.getBoundingClientRect().top + window.scrollY - 100);
    await until(() => marked.length > 0, 4000);
    await tick(300);
    const first = [...marked], atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 2, button = !!btn(div, "Marquer comme lus");
    list.scrollTop = 0;
    await until(() => marked.includes(mid(1)), 4000);
    return { first, atEnd, button, later: marked.includes(mid(1)), time: txt(bubble(div, 20).querySelector("[data-message-end]")) };
  },
  async below() {
    window.scrollTo(0, 0);
    const div = open([msg(1)], { spacer: 4000 });
    await until(() => bubble(div, 1));
    await tick(1200);
    const hidden = marked.length;
    bubble(div, 1).scrollIntoView({ block: "center" });
    await until(() => marked.length > 0, 4000);
    return { hidden, shown: marked.length };
  },
  async lost() {
    const div = open([msg(1)], { onSubmit: async () => false });
    await until(() => div.querySelector("#message-body"));
    setInput(div.querySelector("#message-body"), "Le disjoncteur saute encore.");
    await tick(50);
    div.querySelector(".message-compose button[type=submit]").click();
    await until(() => sends.length === 1);
    await tick(100);
    const kept = div.querySelector("#message-body").value;
    setPreview([{ ...msg(2, ME, "Le disjoncteur saute encore."), id: sends[0][2] }]);
    await until(() => div.querySelector("#message-body").value === "");
    return { kept, after: div.querySelector("#message-body").value, note: txt(div.querySelector("[data-message-confirmed]")) };
  },
  async report() {
    const div = open([msg(1), msg(2, ME)]);
    await until(() => bubble(div, 1) && btn(bubble(div, 1), "Signaler ou bloquer"));
    const onOwn = !!btn(bubble(div, 2), "Signaler");
    btn(bubble(div, 1), "Signaler ou bloquer").click();
    await until(() => bubble(div, 1).querySelector("form"));
    const form = bubble(div, 1).querySelector("form");
    btn(form, "Envoyer le signalement").click();
    await tick(100);
    const withoutReason = commands.length;
    setInput(form.querySelector("select"), "insult");
    await tick(50);
    const width = document.documentElement.scrollWidth;
    btn(form, "Envoyer le signalement").click();
    await until(() => bubble(div, 1).querySelector("[role=status]"));
    return { onOwn, withoutReason, width, commands, text: txt(bubble(div, 1)), focused: document.activeElement === bubble(div, 1).querySelector("[role=status]") };
  },
  async block() {
    const div = open([msg(1)]);
    await until(() => bubble(div, 1) && btn(bubble(div, 1), "Signaler ou bloquer"));
    btn(bubble(div, 1), "Signaler ou bloquer").click();
    await until(() => btn(bubble(div, 1), "Bloquer cette personne"));
    btn(bubble(div, 1), "Bloquer cette personne").click();
    await until(() => bubble(div, 1).querySelector(".confirmation-review"));
    const review = bubble(div, 1).querySelector(".confirmation-review"), before = commands.length, warning = txt(review);
    reply = "Cette personne ne peut pas être bloquée.";
    btn(review, "Bloquer").click();
    await until(() => bubble(div, 1).querySelector("[role=alert]"));
    const refusal = txt(bubble(div, 1).querySelector("[role=alert]"));
    reply = null;
    if (!bubble(div, 1).querySelector(".confirmation-review")) { btn(bubble(div, 1), "Bloquer cette personne").click(); await tick(50); }
    btn(bubble(div, 1).querySelector(".confirmation-review"), "Bloquer").click();
    await until(() => div.querySelector("[data-blocked-people]"));
    const listed = txt(div.querySelector("[data-blocked-people]")), rule = div.querySelector("[data-message-rule] a").getAttribute("href"), compose = !!div.querySelector("#message-body");
    btn(div.querySelector("[data-blocked-people]"), "Débloquer").click();
    await until(() => !div.querySelector("[data-blocked-people]"));
    return { before, warning, refusal, rule, listed, compose, commands: commands.map((c) => c.action) };
  },
  async reportOnly() {
    const div = open([msg(1)]);
    safety = { ...safety, authors: [{ user_id: ARTISAN, can_block: false }] };
    await until(() => bubble(div, 1) && btn(bubble(div, 1), "Signaler ce message"));
    const wrong = !!btn(bubble(div, 1), "Signaler ou bloquer");
    btn(bubble(div, 1), "Signaler ce message").click();
    await until(() => bubble(div, 1).querySelector("form"));
    return { wrong, block: !!btn(bubble(div, 1), "Bloquer cette personne") };
  },
  async older() {
    const div = open([msg(21), msg(22)]);
    older = Array.from({ length: 12 }, (_, i) => msg(i + 1));
    await until(() => bubble(div, 22) && div.querySelector("[data-message-older]"));
    div.querySelector("[data-message-older]").click();
    await until(() => bubble(div, 1));
    await tick(200);
    const list = div.querySelector(".message-history");
    return { overflows: list.scrollHeight > list.clientHeight + 100, top: list.scrollTop };
  },
  async blockedWhileSending() {
    const div = open([msg(1)], { onSubmit: async () => { safety.writing_blocked = true; return false; } });
    await until(() => div.querySelector("#message-body"));
    setInput(div.querySelector("#message-body"), "  Texte à garder.  ");
    await tick(50);
    div.querySelector(".message-compose button[type=submit]").click();
    await until(() => div.querySelector("[data-message-writing-blocked]"));
    const draft = div.querySelector("textarea[readonly]");
    if (!draft) return null;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    btn(div, "Copier mon texte").click();
    await tick(50);
    return { text: draft.value, selected: draft.value.slice(draft.selectionStart, draft.selectionEnd), sends: sends.length, writable: !!div.querySelector("#message-body") };
  },
  async refused() {
    const div = open([msg(1)]);
    safety = { ...safety, writing_blocked: true };
    await until(() => div.querySelector("[data-message-writing-blocked]"));
    return { note: txt(div.querySelector("[data-message-writing-blocked]")), rule: !!div.querySelector("[data-message-rule]"), compose: !!div.querySelector("#message-body"), photo: !!btn(div, "Joindre une photo") };
  },
};
`;

test("the conversation: read once shown, time, lost reply, report and block", { skip }, async () => {
  await withScenarios(ENTRY, async (run, { errors }) => {
    const read = await run("read");
    assert.equal(read.atEnd, true, "opens on the latest message");
    assert.ok(read.first.includes("e0000000-0000-4000-8000-000000000020"), "latest message on screen: read");
    assert.ok(!read.first.includes("e0000000-0000-4000-8000-000000000001"), "message above the visible part: not read");
    assert.equal(read.button, true, "« Marquer comme lus » stays for the messages not shown");
    assert.equal(read.later, true, "read once scrolled to");
    assert.match(read.time, /\d{2}:\d{2}/);

    const below = await run("below");
    assert.deepEqual(below, { hidden: 0, shown: 1 });

    const lost = await run("lost");
    assert.equal(lost.kept, "Le disjoncteur saute encore.");
    assert.equal(lost.after, "");
    assert.match(lost.note, /bien parti/);

    const report = await run("report");
    assert.equal(report.onOwn, false);
    assert.equal(report.withoutReason, 0);
    assert.ok(report.width <= 390, `no horizontal overflow (${report.width})`);
    assert.deepEqual(report.commands, [{ action: "report", message_id: "e0000000-0000-4000-8000-000000000001", reason: "insult", details: "" }]);
    assert.match(report.text, /Signalement envoyé/);
    assert.equal(report.focused, true);

    const block = await run("block");
    assert.equal(block.before, 0, "nothing before the confirmation");
    assert.match(block.warning, /Le dossier continue/);
    assert.match(block.refusal, /ne peut pas être bloquée/);
    assert.match(block.listed, /Alain Exemple/);
    assert.equal(block.rule, "/mentions-legales#regles-utilisation");
    assert.equal(block.compose, true, "the blocker may still write");
    assert.deepEqual(block.commands, ["block", "block", "unblock"]);

    assert.deepEqual(await run("reportOnly"), { wrong: false, block: false }, "the button promises only what is offered");
    const older = await run("older");
    assert.equal(older.overflows, true);
    assert.ok(older.top < 50, `older messages asked for are shown, not skipped (${older.top})`);

    assert.deepEqual(await run("blockedWhileSending"), { text: "  Texte à garder.  ", selected: "  Texte à garder.  ", sends: 1, writable: false });
    const refused = await run("refused");
    assert.match(refused.note, /a bloqué vos messages/);
    assert.equal(refused.compose || refused.photo || refused.rule, false);
    assert.deepEqual(errors, []);
  });
});

/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS test harness runs a transpiled route with a fake Gmail API. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const nextServer = require("next/server");

function loadTypeScript(relativePath, requireFn) {
  const source = readFileSync(resolve(__dirname, "..", relativePath), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, console, Buffer, Response, require: requireFn });
  return exports;
}

function loadRoutes(sent, drafts = [], overrides = {}) {
  const original = overrides.original ?? {
    id: "m1",
    threadId: "t1",
    snippet: "Original snippet",
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "Subject", value: "Project update" },
        { name: "From", value: "Alex <alex@example.com>" },
        { name: "Date", value: "Mon, 9 Nov 2026 10:00:00 +0900" },
        { name: "Message-ID", value: "<abc@example.com>" },
      ],
      body: { data: Buffer.from("Original <b>text</b>", "utf8").toString("base64url") },
    },
  };
  const gmail = {
    users: {
      getProfile: async () => ({ data: { emailAddress: "me@example.com" } }),
      messages: {
        get: async () => ({ data: original }),
        attachments: { get: async ({ id }) => ({ data: { data: Buffer.from(`file ${id}`).toString("base64url") } }) },
        send: async (request) => { sent.push(request); return { data: {} }; },
      },
      drafts: {
        create: async (request) => { drafts.push(["create", request]); return { data: { id: "d1" } }; },
        update: async (request) => {
          drafts.push(["update", request]);
          if (request.id === "gone") throw Object.assign(new Error("Not Found"), { code: 404 });
          return { data: { id: request.id } };
        },
        delete: async (request) => { drafts.push(["delete", request]); return { data: {} }; },
      },
    },
  };
  const outgoingMail = loadTypeScript("src/lib/outgoing-mail.ts", (name) => {
    if (name === "node:crypto") return require("node:crypto");
    if (name === "./reply-recipients") return loadTypeScript("src/lib/reply-recipients.ts", () => { throw new Error("no imports"); });
    throw new Error(`Unexpected import: ${name}`);
  });
  const requireFn = (name) => {
    if (name === "googleapis") return { google: { gmail: () => gmail } };
    if (name === "@/lib/google") return { createGoogleOAuthClient: () => ({ setCredentials() {} }) };
    if (name === "@/lib/gmail-session") return { getGmailSession: async () => ({ access_token: "fake" }) };
    if (name === "@/lib/outgoing-mail") return outgoingMail;
    if (name === "@/lib/gmail-message") return { parseGmailMessage: () => ({ attachments: [] }) };
    throw new Error(`Unexpected import: ${name}`);
  };
  return {
    outgoingMail,
    send: loadTypeScript("src/app/api/gmail/messages/[id]/send/route.ts", requireFn),
    draft: loadTypeScript("src/app/api/gmail/messages/[id]/draft/route.ts", requireFn),
  };
}

function decodeRaw(sent) {
  return Buffer.from(sent[0].requestBody.raw, "base64url").toString("utf8");
}

function decodedParts(raw) {
  return [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n(?:[^\r\n]+\r\n)*\r\n([A-Za-z0-9+/=\r\n]+)/g)]
    .map((match) => Buffer.from(match[1].replace(/\r\n/g, ""), "base64").toString("utf8"));
}

const context = { params: Promise.resolve({ id: "m1" }) };

test("JSON replies are still sent as plain text in the original thread", async () => {
  const sent = [];
  const route = loadRoutes(sent).send;
  const request = new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", {
    method: "POST",
    headers: { cookie: "gmail_session=valid", "content-type": "application/json" },
    body: JSON.stringify({ action: "reply", body: "Thanks!" }),
  });
  const response = await route.POST(request, context);
  assert.equal(response.status, 200);
  const raw = decodeRaw(sent);
  assert.match(raw, /^To: alex@example\.com\r\n/);
  assert.match(raw, /Content-Type: text\/plain; charset=UTF-8/);
  assert.doesNotMatch(raw, /multipart/);
  assert.equal(sent[0].requestBody.threadId, "t1");
  assert.match(decodedParts(raw)[0], /^Thanks!\r\n\r\nOn .* wrote:\r\n> Original <b>text<\/b>$/);
});

test("formatted replies carry text and HTML versions plus uploaded attachments", async () => {
  const sent = [];
  const route = loadRoutes(sent).send;
  const form = new FormData();
  form.set("action", "reply");
  form.set("body", "Hello there");
  form.set("html", '<span style="font-family: Georgia, serif">Hello <b onclick="steal()">there</b></span><script>alert(1)</script>');
  form.append("files", new File(["report body"], "보고서.txt", { type: "text/plain" }));
  const request = new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", {
    method: "POST",
    headers: { cookie: "gmail_session=valid" },
    body: form,
  });
  const response = await route.POST(request, context);
  assert.equal(response.status, 200);
  const raw = decodeRaw(sent);
  assert.match(raw, /Content-Type: multipart\/mixed; boundary=/);
  assert.match(raw, /Content-Type: multipart\/alternative; boundary=/);
  assert.match(raw, new RegExp(`filename\\*=UTF-8''${encodeURIComponent("보고서.txt")}`));
  const [text, html, file] = decodedParts(raw);
  assert.match(text, /^Hello there\r\n\r\nOn /);
  assert.match(html, /font-family: Georgia, serif/);
  assert.match(html, /<b>there<\/b>/);
  assert.doesNotMatch(html, /script|onclick|alert/);
  // The quoted original is escaped, never inserted as markup.
  assert.match(html, /Original &lt;b&gt;text&lt;\/b&gt;/);
  assert.equal(file, "report body");
});

test("uploads over the size limit are rejected before anything is sent", async () => {
  const sent = [];
  const route = loadRoutes(sent).send;
  const form = new FormData();
  form.set("action", "reply");
  form.set("body", "Big file");
  form.append("files", new File([new Uint8Array(4 * 1024 * 1024 + 1)], "big.bin"));
  const request = new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", {
    method: "POST",
    headers: { cookie: "gmail_session=valid" },
    body: form,
  });
  const response = await route.POST(request, context);
  assert.equal(response.status, 413);
  assert.equal((await response.json()).error, "attachments_too_large");
  assert.equal(sent.length, 0);
});

// Turns a raw MIME message back into the nested shape the Gmail API returns.
function parseRaw(raw) {
  const parseEntity = (entity) => {
    const split = entity.indexOf("\r\n\r\n");
    const head = entity.slice(0, split);
    const body = entity.slice(split + 4);
    const headers = head.split("\r\n").map((line) => ({ name: line.slice(0, line.indexOf(":")), value: line.slice(line.indexOf(":") + 2) }));
    const type = headers.find((item) => item.name === "Content-Type")?.value ?? "text/plain";
    const boundary = type.match(/boundary="([^"]+)"/)?.[1];
    if (boundary) {
      const parts = body.split(`--${boundary}`).slice(1, -1).map((part) => parseEntity(part.replace(/^\r\n/, "").replace(/\r\n$/, "")));
      return { mimeType: type.split(";")[0], headers, parts };
    }
    return { mimeType: type.split(";")[0], headers, body: { data: Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("base64url") } };
  };
  return { id: "draft-message", payload: parseEntity(raw) };
}

function draftRequest(fields, method = "POST", query = "") {
  const init = { method, headers: { cookie: "gmail_session=valid" } };
  if (fields) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    init.body = form;
  }
  return new nextServer.NextRequest(`https://mailflow.test/api/gmail/messages/m1/draft${query}`, init);
}

test("an unfinished reply is saved as a Gmail draft in the original thread, then updated in place", async () => {
  const sent = [];
  const drafts = [];
  const routes = loadRoutes(sent, drafts);
  const route = routes.draft;
  const outgoingMailOf = () => routes.outgoingMail;

  const created = await route.POST(draftRequest({ action: "reply", body: "First thoughts", html: "<b>First</b> thoughts" }), context);
  assert.equal(created.status, 200);
  assert.equal((await created.json()).draftId, "d1");
  assert.equal(drafts[0][0], "create");
  assert.equal(drafts[0][1].requestBody.message.threadId, "t1");
  const raw = Buffer.from(drafts[0][1].requestBody.message.raw, "base64url").toString("utf8");
  assert.match(raw, /^To: alex@example\.com\r$/m);
  assert.match(raw, /Subject: Re: Project update/);
  // Drafts record what they answer so MailFlow can reopen them in the composer.
  assert.match(raw, /^X-MailFlow-Source: m1\r$/m);
  assert.match(raw, /^X-MailFlow-Action: reply\r$/m);

  // Reading the draft back returns only what the user wrote, not the quoted original.
  const content = outgoingMailOf(route).readDraftContent(parseRaw(raw));
  assert.equal(content.action, "reply");
  assert.equal(content.html, "<b>First</b> thoughts");
  assert.equal(content.text, "First thoughts");

  const updated = await route.POST(draftRequest({ action: "reply", body: "Second thoughts", draftId: "d1" }), context);
  assert.equal((await updated.json()).draftId, "d1");
  assert.deepEqual(drafts.map(([kind]) => kind), ["create", "update"]);
  assert.equal(sent.length, 0);
});

test("a forward can be saved as a draft before a recipient is entered, but not sent", async () => {
  const sent = [];
  const drafts = [];
  const routes = loadRoutes(sent, drafts);
  const saved = await routes.draft.POST(draftRequest({ action: "forward", body: "FYI" }), context);
  assert.equal(saved.status, 200);
  const raw = Buffer.from(drafts[0][1].requestBody.message.raw, "base64url").toString("utf8");
  assert.doesNotMatch(raw, /^To:/m);
  assert.match(raw, /Subject: Fwd: Project update/);
  assert.match(raw, /^X-MailFlow-Action: forward\r$/m);

  const form = new FormData();
  form.set("action", "forward");
  form.set("body", "FYI");
  const response = await routes.send.POST(new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", { method: "POST", headers: { cookie: "gmail_session=valid" }, body: form }), context);
  assert.equal(response.status, 400);
  assert.equal(sent.length, 0);
});

test("a draft deleted elsewhere is recreated, and sending removes the saved draft", async () => {
  const sent = [];
  const drafts = [];
  const routes = loadRoutes(sent, drafts);
  const recreated = await routes.draft.POST(draftRequest({ action: "reply", body: "Still writing", draftId: "gone" }), context);
  assert.equal((await recreated.json()).draftId, "d1");
  assert.deepEqual(drafts.map(([kind]) => kind), ["update", "create"]);

  const form = new FormData();
  form.set("action", "reply");
  form.set("body", "Done");
  form.set("draftId", "d1");
  const response = await routes.send.POST(new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", { method: "POST", headers: { cookie: "gmail_session=valid" }, body: form }), context);
  assert.equal(response.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(drafts.at(-1)[0], "delete");
  assert.equal(drafts.at(-1)[1].id, "d1");

  const discarded = await routes.draft.DELETE(draftRequest(null, "DELETE", "?draftId=d1"));
  assert.equal(discarded.status, 200);
  assert.equal((await discarded.json()).discarded, true);
});

const b64 = (value) => Buffer.from(value, "utf8").toString("base64url");
const sendForm = (fields) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new nextServer.NextRequest("https://mailflow.test/api/gmail/messages/m1/send", { method: "POST", headers: { cookie: "gmail_session=valid" }, body: form });
};
// A school notice the way many arrive: HTML only (no plain-text version), an inline logo by Content-ID, and a PDF.
const htmlOnlyNotice = {
  id: "m1", threadId: "t1", snippet: "Short snippet only",
  payload: {
    mimeType: "multipart/mixed",
    headers: [
      { name: "Subject", value: "Work Study Program" }, { name: "From", value: "WSP <wsp@school.example>" },
      { name: "To", value: "students@school.example" }, { name: "Date", value: "Wed, 9 Dec 2026 10:00:00 +0900" }, { name: "Message-ID", value: "<n1@school.example>" },
    ],
    parts: [
      { mimeType: "multipart/related", parts: [
        { mimeType: "text/html", body: { data: b64('<html><head><style>p{color:red}</style></head><body><p>Apply by <b>Dec 13</b>.</p><img src="cid:logo1"><script>alert(1)</script><a href="javascript:x()" onclick="y()">link</a></body></html>') } },
        { mimeType: "image/png", filename: "logo.png", headers: [{ name: "Content-ID", value: "<logo1>" }, { name: "Content-Disposition", value: "inline" }], body: { attachmentId: "img" } },
      ] },
      { mimeType: "application/pdf", filename: "guide.pdf", headers: [{ name: "Content-Disposition", value: "attachment" }], body: { attachmentId: "pdf" } },
    ],
  },
};

test("a forward of an HTML-only message carries its whole content, its inline image and its file", async () => {
  const sent = [];
  const response = await loadRoutes(sent, [], { original: htmlOnlyNotice }).send.POST(sendForm({ action: "forward", to: "friend@example.com", body: "" }), context);
  assert.equal(response.status, 200, "a forward needs no note of its own");
  const raw = decodeRaw(sent);
  assert.match(raw, /Content-Type: multipart\/related/);
  assert.match(raw, /Content-ID: <logo1>/);
  assert.equal((raw.match(/filename\*=UTF-8''logo\.png/g) ?? []).length, 1, "the inline image is not attached a second time");
  assert.match(raw, /filename\*=UTF-8''guide\.pdf/);
  assert.equal(sent[0].requestBody.threadId, "t1", "filed in the original's conversation, as Gmail does");
  assert.match(raw, /^In-Reply-To: <n1@school\.example>\r$/m);
  assert.match(raw, /^References: <n1@school\.example>\r$/m);
  const [text, html] = decodedParts(raw);
  assert.match(text, /^---------- Forwarded message ---------/);
  assert.match(text, /Apply by Dec 13\./, "the text comes from the HTML, not the snippet");
  assert.doesNotMatch(text, /Short snippet only/);
  assert.match(html, /Apply by <b>Dec 13<\/b>/);
  assert.match(html, /src="cid:logo1"/);
  assert.match(html, /From: <strong class="gmail_sendername" dir="auto">WSP<\/strong> <span dir="auto">&lt;<a href="mailto:wsp@school\.example">/, "the sender as Gmail writes it");
  assert.match(html, /Date: Wed, Dec 9, 2026 at 10:00 AM<br>/);
  assert.doesNotMatch(html, /<script|onclick|javascript:/);
});

test("a mistyped forward address is reported instead of dropped", async () => {
  const sent = [];
  const response = await loadRoutes(sent).send.POST(sendForm({ action: "forward", to: "ok@example.com, not-an-address", body: "FYI" }), context);
  assert.equal(response.status, 400);
  const result = await response.json();
  assert.equal(result.error, "invalid_recipient");
  assert.deepEqual(result.invalid, ["not-an-address"]);
  assert.equal(sent.length, 0);
});

test("replying to a message the user sent goes to its recipients, not back to the user", async () => {
  const mine = { id: "m1", threadId: "t1", snippet: "", payload: { mimeType: "text/plain", headers: [
    { name: "Subject", value: "Plan" }, { name: "From", value: "Me <me@example.com>" }, { name: "To", value: "Ann <ann@example.com>, me@example.com" },
    { name: "Cc", value: "bo@example.com" }, { name: "Date", value: "Mon, 9 Nov 2026 10:00:00 +0900" }, { name: "Message-ID", value: "<p@example.com>" },
  ], body: { data: b64("Our plan") } } };
  const sent = [];
  const routes = loadRoutes(sent, [], { original: mine });
  assert.equal((await routes.send.POST(sendForm({ action: "reply", body: "Update" }), context)).status, 200);
  assert.match(decodeRaw(sent), /^To: ann@example\.com\r\n/);
  assert.doesNotMatch(decodeRaw(sent), /^Cc:/m);
  sent.length = 0;
  assert.equal((await routes.send.POST(sendForm({ action: "replyAll", body: "Update" }), context)).status, 200);
  assert.match(decodeRaw(sent), /^To: ann@example\.com\r\nCc: bo@example\.com\r\n/);
});

test("reply all to someone else's message keeps everyone but the user, once each, To in To and Cc in Cc (as Gmail)", async () => {
  const thread = { id: "m1", threadId: "t1", snippet: "", payload: { mimeType: "text/plain", headers: [
    { name: "Subject", value: "Team" }, { name: "From", value: "Alex <alex@example.com>" }, { name: "To", value: "me@example.com, Ann <ann@example.com>" },
    { name: "Cc", value: "\"Bo, B.\" <bo@example.com>, alex@example.com, ANN@example.com" }, { name: "Date", value: "Mon, 9 Nov 2026 10:00:00 +0900" }, { name: "Message-ID", value: "<q@example.com>" },
  ], body: { data: b64("Hi team") } } };
  const sent = [];
  assert.equal((await loadRoutes(sent, [], { original: thread }).send.POST(sendForm({ action: "replyAll", body: "Sure" }), context)).status, 200);
  assert.match(decodeRaw(sent), /^To: alex@example\.com, ann@example\.com\r\nCc: bo@example\.com\r\n/);
});

test("the recipients the user edited are the ones used, with Bcc, and a mistyped one is reported", async () => {
  const sent = [];
  const routes = loadRoutes(sent);
  assert.equal((await routes.send.POST(sendForm({ action: "replyAll", to: "alex@example.com", cc: "", bcc: "boss@example.com", body: "Done" }), context)).status, 200);
  const raw = decodeRaw(sent);
  assert.match(raw, /^To: alex@example\.com\r\nBcc: boss@example\.com\r\n/, "an emptied Cc stays empty; Gmail delivers Bcc without showing it");
  const bad = await routes.send.POST(sendForm({ action: "reply", to: "alex@example", body: "Hi" }), context);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, "invalid_recipient");
  const none = await routes.send.POST(sendForm({ action: "reply", to: "", body: "Hi" }), context);
  assert.equal((await none.json()).error, "recipient_missing");
});

test("a reply draft keeps its recipient fields as typed, mistakes included", async () => {
  const sent = [];
  const drafts = [];
  const routes = loadRoutes(sent, drafts);
  assert.equal((await routes.draft.POST(draftRequest({ action: "reply", to: "alex@example.com, typo@", cc: "ann@example.com", body: "Later" }), context)).status, 200);
  const raw = Buffer.from(drafts[0][1].requestBody.message.raw, "base64url").toString("utf8");
  assert.match(raw, /^To: alex@example\.com\r$/m);
  const content = routes.outgoingMail.readDraftContent({ payload: { mimeType: "text/plain", headers: raw.split("\r\n\r\n")[0].split("\r\n").map((line) => { const at = line.indexOf(":"); return { name: line.slice(0, at), value: line.slice(at + 1).trim() }; }), body: { data: Buffer.from("Later").toString("base64url") } } });
  assert.equal(content.to, "alex@example.com, typo@");
  assert.equal(content.cc, "ann@example.com");
});

test("the quote says when the original was written the way Gmail does, in the sender's time", async () => {
  const sent = [];
  await loadRoutes(sent).send.POST(sendForm({ action: "reply", body: "Thanks" }), context);
  assert.match(decodedParts(decodeRaw(sent))[0], /On Mon, Nov 9, 2026 at 10:00 AM Alex <alex@example\.com> wrote:/);
});

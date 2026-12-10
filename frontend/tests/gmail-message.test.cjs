/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS harness transpiles the TypeScript parser in isolation. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadParser() {
  const source = readFileSync(resolve(__dirname, "../src/lib/gmail-message.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, Buffer });
  return exports.parseGmailMessage;
}

test("Gmail MIME parser exposes attachments and restores cid images", () => {
  const parseGmailMessage = loadParser();
  const html = '<p>Invitation</p><img src="cid:banner@example">';
  const message = parseGmailMessage({
    id: "message-1",
    payload: {
      mimeType: "multipart/mixed",
      headers: [{ name: "Subject", value: "Event" }],
      parts: [
        { mimeType: "text/html", body: { data: Buffer.from(html).toString("base64url") } },
        {
          partId: "2",
          mimeType: "image/png",
          filename: "banner.png",
          headers: [
            { name: "Content-ID", value: "<banner@example>" },
            { name: "Content-Disposition", value: "inline" },
          ],
          body: { attachmentId: "inline-id", size: 1200 },
        },
        {
          partId: "3",
          mimeType: "application/pdf",
          filename: "agenda.pdf",
          headers: [{ name: "Content-Disposition", value: "attachment" }],
          body: { attachmentId: "pdf-id", size: 64000 },
        },
      ],
    },
  });

  assert.equal(message.attachments.length, 2);
  assert.equal(message.attachments[0].inline, true);
  assert.equal(message.attachments[1].filename, "agenda.pdf");
  assert.equal(message.attachments[1].downloadUrl, "/api/gmail/messages/message-1/attachments/3?download=1");
  assert.match(message.html, /src="\/api\/gmail\/messages\/message-1\/attachments\/2"/);
  assert.doesNotMatch(message.html, /cid:banner@example/);
});

test("Content-ID attachments that the body does not embed stay visible (Outlook PDFs)", () => {
  const parseGmailMessage = loadParser();
  const html = '<p>Poster below</p><img src="cid:poster@sunykorea">';
  const message = parseGmailMessage({
    id: "message-2",
    payload: {
      mimeType: "multipart/mixed",
      headers: [{ name: "To", value: "SUNY <all@sunykorea.ac.kr>" }],
      parts: [
        {
          mimeType: "multipart/related",
          parts: [
            { mimeType: "text/html", body: { data: Buffer.from(html).toString("base64url") } },
            {
              partId: "0.1",
              mimeType: "image/png",
              filename: "image001.png",
              headers: [{ name: "Content-ID", value: "<poster@sunykorea>" }, { name: "Content-Disposition", value: "inline" }],
              body: { attachmentId: "img", size: 900 },
            },
          ],
        },
        {
          partId: "1",
          mimeType: "application/pdf",
          filename: "Year-End Party.pdf",
          headers: [
            { name: "Content-ID", value: "<F1A2B3@namprd.outlook.com>" },
            { name: "Content-Disposition", value: "inline; filename=\"Year-End Party.pdf\"" },
          ],
          body: { attachmentId: "pdf", size: 250000 },
        },
      ],
    },
  });

  const visible = message.attachments.filter((attachment) => !attachment.inline);
  assert.equal(visible.length, 1);
  assert.equal(visible[0].filename, "Year-End Party.pdf");
  assert.equal(message.attachments.find((a) => a.filename === "image001.png").inline, true);
  assert.equal(message.to, "SUNY <all@sunykorea.ac.kr>");
});

test("An attached .html/.txt file is never used as the message body", () => {
  const parseGmailMessage = loadParser();
  const message = parseGmailMessage({
    id: "message-3",
    payload: {
      mimeType: "multipart/mixed",
      parts: [
        { partId: "0", mimeType: "text/plain", body: { data: Buffer.from("Real body").toString("base64url") } },
        {
          partId: "1",
          mimeType: "text/html",
          filename: "report.html",
          headers: [{ name: "Content-Disposition", value: "attachment" }],
          body: { data: Buffer.from("<h1>Attached file</h1>").toString("base64url"), size: 22 },
        },
      ],
    },
  });

  assert.match(message.html, /Real body/);
  assert.doesNotMatch(message.html, /Attached file/);
  assert.equal(message.attachments.length, 1);
  assert.equal(message.attachments[0].inline, false);
});

test("List-Unsubscribe prefers the https target", () => {
  const parseGmailMessage = loadParser();
  const message = parseGmailMessage({
    id: "m4",
    payload: {
      mimeType: "text/plain",
      headers: [{ name: "List-Unsubscribe", value: "<mailto:u@list.example>, <https://list.example/u?id=1>" }],
      body: { data: Buffer.from("hi").toString("base64url") },
    },
  });
  assert.equal(message.unsubscribeUrl, "https://list.example/u?id=1");
});

test("a message's dark-mode rules never apply on MailFlow's light card", () => {
  const parseGmailMessage = loadParser();
  const html = '<style>.t{color:#202124}@media (prefers-color-scheme: dark){.t{color:#e8eaed}}@media screen and (prefers-color-scheme:dark){.t{color:#fff}}@media (max-width:600px){.t{font-size:14px}}</style><p class="t">Office hours</p>';
  const message = parseGmailMessage({ id: "m", payload: { mimeType: "text/html", headers: [], body: { data: Buffer.from(html).toString("base64url") } } });
  assert.doesNotMatch(message.html, /prefers-color-scheme\s*:\s*dark/);
  assert.match(message.html, /@media not all\{\.t\{color:#e8eaed\}\}/);
  assert.match(message.html, /@media \(max-width:600px\)/); // Other media rules are untouched.
  assert.match(message.html, /Office hours/);
});

test("parsed message carries the time Google received it", () => {
  const parseGmailMessage = loadParser();
  const message = parseGmailMessage({ id: "m", internalDate: "1796625240000", payload: { headers: [{ name: "Date", value: "Mon, 7 Dec 2026 09:06:00 +0900" }] } });
  assert.equal(message.receivedAt, 1796625240000);
  assert.equal(parseGmailMessage({ id: "n", payload: { headers: [] } }).receivedAt, 0);
});

test("relative days count calendar days like Gmail, not 24-hour blocks", () => {
  const source = readFileSync(resolve(__dirname, "../src/app/mail-detail.tsx"), "utf8");
  const start = source.indexOf("export function gmailTime");
  const end = source.indexOf("\nfunction fullDate", start);
  assert.ok(start > 0 && end > start, "gmailTime not found");
  const compiled = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, Date, Intl, Math, Number });
  const now = new Date(2026, 11, 8, 11, 4);
  // Dec 3, 4:03 PM is 4 days 19 hours earlier: Gmail says 5 days ago.
  assert.match(exports.gmailTime(new Date(2026, 11, 3, 16, 3).toISOString(), now), /\(5 days ago\)$/);
  assert.match(exports.gmailTime(new Date(2026, 11, 7, 9, 7).toISOString(), now), /\(1 day ago\)$/);
  assert.match(exports.gmailTime(new Date(2026, 11, 8, 8, 4).toISOString(), now), /\(3 hours ago\)$/);
});

test("receivedAt follows the topmost Received header, like Gmail's list", () => {
  const parseGmailMessage = loadParser();
  const headers = [
    { name: "Received", value: "by 2002:a05:6a10:1234 with SMTP id x; Wed, 9 Dec 2026 07:33:10 -0800 (PST)" },
    { name: "Received", value: "from mx.example.com by relay; Wed, 9 Dec 2026 07:06:58 -0800" },
    { name: "Date", value: "Wed, 9 Dec 2026 15:06:57 +0000" },
  ];
  const sent = Date.parse("Wed, 9 Dec 2026 15:06:57 +0000");
  assert.equal(parseGmailMessage({ id: "a", internalDate: String(sent), payload: { headers } }).receivedAt, Date.parse("Wed, 9 Dec 2026 07:33:10 -0800"));
  // No Received header, or a nonsense one: internalDate stays.
  assert.equal(parseGmailMessage({ id: "b", internalDate: String(sent), payload: { headers: headers.slice(2) } }).receivedAt, sent);
  assert.equal(parseGmailMessage({ id: "c", internalDate: String(sent), payload: { headers: [{ name: "Received", value: "by x; Thu, 1 Jan 1970 00:00:00 +0000" }] } }).receivedAt, sent);
});

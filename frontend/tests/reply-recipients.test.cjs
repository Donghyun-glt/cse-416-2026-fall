/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS test harness runs the transpiled helper. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const lib = {};
vm.runInNewContext(ts.transpileModule(readFileSync(resolve(__dirname, "../src/lib/reply-recipients.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: lib });
const fill = (source, mode, me = "me@example.com") => JSON.parse(JSON.stringify(lib.replyRecipients(source, me, mode)));

test("reply goes to Reply-To when a mailing list sets it, else to the sender", () => {
  assert.deepEqual(fill({ from: "WSP <wsp@school.example>", replyTo: "Office <office@school.example>", to: "students@school.example", cc: "" }, "reply"), { to: ["office@school.example"], cc: [] });
  assert.deepEqual(fill({ from: "Alex <alex@example.com>", to: "me@example.com", cc: "" }, "reply"), { to: ["alex@example.com"], cc: [] });
});

test("reply all adds the original To to To and keeps Cc in Cc, without the user or repeats", () => {
  assert.deepEqual(fill({ from: "Alex <alex@example.com>", to: "ME@example.com, \"Lim, Ann\" <ann@example.com>", cc: "bo@example.com, ALEX@example.com, ann@EXAMPLE.com" }, "replyAll"),
    { to: ["alex@example.com", "ann@example.com"], cc: ["bo@example.com"] });
});

test("answering a message the user sent goes to the people it went to", () => {
  assert.deepEqual(fill({ from: "Me <me@example.com>", to: "ann@example.com, me@example.com", cc: "bo@example.com" }, "replyAll"), { to: ["ann@example.com"], cc: ["bo@example.com"] });
  assert.deepEqual(fill({ from: "me@example.com", to: "me@example.com", cc: "" }, "reply"), { to: ["me@example.com"], cc: [] }, "a note to self is answered to self");
});

/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS test harness runs the transpiled limit code with a fake counter. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Objects built inside the vm have their own prototypes, so results are compared as JSON.
const same = (actual, expected, message) => assert.equal(JSON.stringify(actual), JSON.stringify(expected), message);
// countAiRequest is the database's atomic counter; here a map stands in for the table.
function loadLimit(count) {
  const exports = {};
  const source = ts.transpileModule(readFileSync(resolve(__dirname, "../src/lib/ai-limit.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { exports, require: (name) => { if (name === "./mailflow-db") return { countAiRequest: count }; throw new Error(name); }, console: { error() {} } });
  return exports;
}
function counter() {
  const counts = new Map();
  const calls = [];
  const count = async (userId, bucket, windowSeconds) => {
    calls.push({ userId, bucket, windowSeconds });
    const key = `${userId}:${bucket}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return { count: counts.get(key), remainingSeconds: 42 };
  };
  return { count, calls };
}

test("requests go through up to the limit, and the next one is refused with the time left in the window", async () => {
  const { count, calls } = counter();
  const { takeAiAllowance, AI_LIMITS } = loadLimit(count);
  for (let i = 0; i < AI_LIMITS.verify.limit; i++) assert.equal((await takeAiAllowance(7, "verify")).allowed, true);
  same(await takeAiAllowance(7, "verify"), { allowed: false, retryAfterSeconds: 42 });
  assert.equal(calls[0].windowSeconds, AI_LIMITS.verify.windowSeconds);
});

test("each user and each kind of request has its own count", async () => {
  const { count } = counter();
  const { takeAiAllowance, AI_LIMITS } = loadLimit(count);
  for (let i = 0; i < AI_LIMITS.verify.limit; i++) await takeAiAllowance(7, "verify");
  assert.equal((await takeAiAllowance(7, "verify")).allowed, false);
  assert.equal((await takeAiAllowance(8, "verify")).allowed, true, "another user is unaffected");
  assert.equal((await takeAiAllowance(7, "draft")).allowed, true, "drafts are counted apart from key checks");
});

test("normal use stays well inside the limits: a busy first visit analyses 120 emails", async () => {
  const { AI_LIMITS } = loadLimit(async () => ({ count: 1, remainingSeconds: 1 }));
  assert.ok(AI_LIMITS.analysis.limit >= 120);
  assert.ok(AI_LIMITS.analysis.perDay >= 20 * 120, "a day's cap allows many full-inbox visits");
  assert.ok(AI_LIMITS.draft.perDay >= 500);
  assert.ok(AI_LIMITS.verify.limit <= 10, "too few key checks to test a list of stolen keys");
  assert.equal(AI_LIMITS.verify.perDay, null);
});

test("analysis and drafts are also capped per day, and the wait is until that cap starts over", async () => {
  const calls = [];
  const count = async (userId, bucket, windowSeconds) => {
    calls.push({ bucket, windowSeconds });
    return bucket.endsWith(":day") ? { count: 100000, remainingSeconds: 3600 } : { count: 1, remainingSeconds: 30 };
  };
  const { takeAiAllowance } = loadLimit(count);
  same(await takeAiAllowance(7, "draft"), { allowed: false, retryAfterSeconds: 3600 });
  same(calls, [{ bucket: "draft", windowSeconds: 300 }, { bucket: "draft:day", windowSeconds: 86400 }]);
  calls.length = 0;
  await takeAiAllowance(7, "verify");
  same(calls, [{ bucket: "verify", windowSeconds: 600 }], "key checks have no day cap");
});

test("a user not linked to an account yet is not counted, and a failing counter never switches the AI off", async () => {
  const { count, calls } = counter();
  same(await loadLimit(count).takeAiAllowance(null, "draft"), { allowed: true, retryAfterSeconds: 0 });
  assert.equal(calls.length, 0);
  const broken = loadLimit(async () => { throw new Error("database down"); });
  same(await broken.takeAiAllowance(7, "analysis"), { allowed: true, retryAfterSeconds: 0 });
});

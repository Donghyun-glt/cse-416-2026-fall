/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS test harness runs the transpiled Gemini client with a fake fetch. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Each fake reply is { status, body }; the client sees them in order.
// `env` adds environment variables; `clock` ({ t }) replaces the current time so cooldowns can be aged.
function loadGemini(replies, { env = {}, clock } = {}) {
  const source = readFileSync(resolve(__dirname, "../src/lib/gemini.ts"), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const queue = [...replies];
  let calls = 0;
  const models = [];
  const FakeDate = clock && class extends Date {
    static now() { return clock.t; }
    constructor(...args) { super(...(args.length ? args : [clock.t])); }
  };
  vm.runInNewContext(compiled, {
    exports, Error, Set, Promise, JSON, AbortSignal,
    ...(FakeDate ? { Date: FakeDate } : {}),
    process: { env: { GEMINI_API_KEY: "test-key", ...env } },
    setTimeout: (callback) => setTimeout(callback, 0), // No real 1.5 s wait in tests.
    clearTimeout,
    fetch: async (url, init) => {
      calls++;
      models.push(/models\/([^:]+):/.exec(url)[1]);
      const reply = queue.shift();
      if (!reply) throw new Error("Unexpected extra Gemini request");
      // "hang": Gemini holds the request until the caller gives up, as it does when overloaded.
      // AbortSignal.timeout() does not keep Node's event loop alive, so a ref'd timer holds it open until the abort.
      if (reply === "hang") return new Promise((_, reject) => {
        const keepAlive = setInterval(() => {}, 1000);
        init.signal.addEventListener("abort", () => { clearInterval(keepAlive); reject(init.signal.reason); }, { once: true });
      });
      return { status: reply.status, ok: reply.status >= 200 && reply.status < 300, json: async () => reply.body };
    },
  });
  return { ...exports, calls: () => calls, models };
}
const answer = (text, finishReason = "STOP") => ({ status: 200, body: { candidates: [{ content: { parts: [{ text }] }, finishReason }] } });

test("an overloaded Gemini (5xx) is retried once and the second answer is used", async () => {
  const gemini = loadGemini([{ status: 503, body: { error: { message: "The model is overloaded." } } }, answer("hello")]);
  assert.equal(await gemini.generateText("prompt"), "hello");
  assert.equal(gemini.calls(), 2);
});

test("an empty answer is retried once, but a refusal is not", async () => {
  const empty = loadGemini([answer("", "MAX_TOKENS"), answer("second try")]);
  assert.equal(await empty.generateText("prompt"), "second try");
  assert.equal(empty.calls(), 2);

  const refused = loadGemini([answer("", "SAFETY")]);
  await assert.rejects(refused.generateText("prompt"), (error) => error.code === "empty_response" && error.retryable === false && /SAFETY/.test(error.message));
  assert.equal(refused.calls(), 1);
});

test("a failure that persists surfaces as retryable after exactly one retry", async () => {
  const gemini = loadGemini([{ status: 500, body: {} }, { status: 503, body: {} }]);
  await assert.rejects(gemini.generateText("prompt"), (error) => error.code === "request_failed" && error.status === 503 && error.retryable === true);
  assert.equal(gemini.calls(), 2);
});

test("rate limits and rejected requests are not retried here", async () => {
  const limited = loadGemini([{ status: 429, body: {} }]);
  await assert.rejects(limited.generateText("prompt"), (error) => error.code === "rate_limited");
  assert.equal(limited.calls(), 1);

  const rejected = loadGemini([{ status: 400, body: { error: { message: "Invalid schema" } } }]);
  await assert.rejects(rejected.generateText("prompt"), (error) => error.code === "request_failed" && error.retryable === false);
  assert.equal(rejected.calls(), 1);
});

test("a request already cancelled by its caller is not retried", async () => {
  const gemini = loadGemini([{ status: 503, body: {} }]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(gemini.generateText("prompt", { signal: controller.signal }), (error) => error.retryable === true);
  assert.equal(gemini.calls(), 1);
});

test("an attempt Gemini holds too long is cut off and retried", async () => {
  const gemini = loadGemini(["hang", answer("after retry")]);
  assert.equal(await gemini.generateText("prompt", { attemptTimeoutMs: 30, signal: AbortSignal.timeout(5000) }), "after retry");
  assert.equal(gemini.calls(), 2);
});

test("running out of the overall time ends as a temporary failure the browser can retry", async () => {
  const gemini = loadGemini(["hang", "hang"]);
  await assert.rejects(gemini.generateText("prompt", { attemptTimeoutMs: 30, signal: AbortSignal.timeout(5000) }),
    (error) => error.name === "GeminiError" && error.code === "request_failed" && error.status === 504 && error.retryable === true);
  assert.equal(gemini.calls(), 2);

  const once = loadGemini(["hang"]);
  await assert.rejects(once.generateText("prompt", { signal: AbortSignal.timeout(40) }), (error) => error.retryable === true && error.status === 504);
  assert.equal(once.calls(), 1);
});

// --- Model fallback: GEMINI_MODELS lists several models; a 429 moves on to the next one. ---
const CHAIN = { GEMINI_MODELS: "model-a, model-b ,model-c" };
const limited = (quotaId, retryDelay) => ({ status: 429, body: { error: { message: "quota", details: [{ violations: quotaId ? [{ quotaId }] : [], retryDelay }] } } });

test("GEMINI_MODELS is read in order, trimmed and de-duplicated; GEMINI_MODEL still works alone", () => {
  assert.deepEqual([...loadGemini([], { env: { GEMINI_MODELS: " a ,b,,a,c " } }).geminiModels()], ["a", "b", "c"]);
  assert.equal(loadGemini([], { env: { GEMINI_MODELS: "a,b" } }).geminiModel(), "a");
  assert.deepEqual([...loadGemini([], { env: { GEMINI_MODEL: "solo" } }).geminiModels()], ["solo"]);
  assert.deepEqual([...loadGemini([]).geminiModels()], ["gemini-3.5-flash-lite"]);
});

test("a 429 moves straight on to the next model", async () => {
  const gemini = loadGemini([{ status: 429, body: {} }, answer("from b")], { env: CHAIN });
  assert.equal(await gemini.generateText("prompt"), "from b");
  assert.deepEqual([...gemini.models], ["model-a", "model-b"]);
});

test("a temporary failure also moves on to the next model, with no wait and no cooldown", async () => {
  const gemini = loadGemini([{ status: 503, body: {} }, answer("from b"), answer("from a again")], { env: CHAIN });
  assert.equal(await gemini.generateText("prompt"), "from b");
  assert.equal(await gemini.generateText("prompt"), "from a again");
  assert.deepEqual([...gemini.models], ["model-a", "model-b", "model-a"]);
});

test("a model that answered 429 is skipped until its cooldown ends (a minute by default)", async () => {
  const clock = { t: Date.UTC(2026, 11, 3, 12, 0, 0) };
  const gemini = loadGemini([limited(), answer("b1"), answer("b2"), answer("a again")], { env: CHAIN, clock });
  assert.equal(await gemini.generateText("p"), "b1");
  clock.t += 30_000;
  assert.equal(await gemini.generateText("p"), "b2"); // model-a is still cooling down
  clock.t += 31_000;
  assert.equal(await gemini.generateText("p"), "a again");
  assert.deepEqual([...gemini.models], ["model-a", "model-b", "model-b", "model-a"]);
});

test("a per-day quota keeps the model out until the Pacific-time reset; a suggested retry delay is respected", async () => {
  // 2026-12-03 20:00 UTC = 12:00 in Los Angeles (PST), so the daily reset is 12 hours away.
  const clock = { t: Date.UTC(2026, 11, 3, 20, 0, 0) };
  const daily = loadGemini([limited("GenerateRequestsPerDayPerProjectPerModel-FreeTier"), answer("b1"), answer("b2"), answer("a after reset")], { env: CHAIN, clock });
  await daily.generateText("p");
  clock.t += 11 * 3_600_000;
  assert.equal(await daily.generateText("p"), "b2");
  clock.t += 2 * 3_600_000;
  assert.equal(await daily.generateText("p"), "a after reset");

  const delayed = loadGemini([limited("GenerateRequestsPerMinutePerProjectPerModel-FreeTier", "20s"), answer("b1"), answer("b2"), answer("a again")], { env: CHAIN, clock });
  await delayed.generateText("p");
  clock.t += 10_000;
  assert.equal(await delayed.generateText("p"), "b2");
  clock.t += 11_000;
  assert.equal(await delayed.generateText("p"), "a again");
});

test("when every model is rate limited the error is a plain 429, and cooling models are not asked again", async () => {
  const gemini = loadGemini([{ status: 429, body: {} }, { status: 429, body: {} }, { status: 429, body: {} }], { env: CHAIN });
  await assert.rejects(gemini.generateText("p"), (error) => error.code === "rate_limited" && error.status === 429 && error.retryable === false);
  assert.equal(gemini.calls(), 3);
  await assert.rejects(gemini.generateText("p"), (error) => error.code === "rate_limited");
  assert.equal(gemini.calls(), 3); // every model is cooling down: no request was made
});

test("a rejected request is final and is not tried on the other models", async () => {
  const gemini = loadGemini([{ status: 400, body: { error: { message: "Invalid schema" } } }], { env: CHAIN });
  await assert.rejects(gemini.generateText("p"), (error) => error.code === "request_failed" && error.retryable === false);
  assert.equal(gemini.calls(), 1);
});

test("a rate limit on one model plus a temporary failure on the next still gets the quick second pass", async () => {
  const gemini = loadGemini([{ status: 429, body: {} }, { status: 503, body: {} }, answer("b again"), ], { env: { GEMINI_MODELS: "model-a,model-b" } });
  assert.equal(await gemini.generateText("p"), "b again");
  assert.deepEqual([...gemini.models], ["model-a", "model-b", "model-b"]);
});

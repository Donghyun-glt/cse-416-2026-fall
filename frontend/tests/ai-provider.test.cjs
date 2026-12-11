/* eslint-disable @typescript-eslint/no-require-imports -- The CommonJS test harness runs the transpiled provider code with fake services. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function compile(file) {
  return ts.transpileModule(readFileSync(resolve(__dirname, "../src/lib", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
}
function run(file, imports, globals = {}) {
  const exports = {};
  vm.runInNewContext(compile(file), { exports, require: (name) => { if (name in imports) return imports[name]; throw new Error(`unexpected import ${name}`); }, process: { env: {} }, ...globals });
  return exports;
}

const provider = run("ai-provider.ts", {});

class GeminiError extends Error {
  constructor(message, status, code, retryable = false) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

// A stand-in for the Anthropic SDK: records each request and answers from a queue.
const seenOptions = [];
function fakeAnthropic(replies) {
  const requests = [];
  class APIError extends Error { constructor(status) { super(`status ${status}`); this.status = status; } }
  class AuthenticationError extends APIError { constructor() { super(401); } }
  class PermissionDeniedError extends APIError { constructor() { super(403); } }
  class RateLimitError extends APIError { constructor() { super(429); } }
  class BadRequestError extends APIError { constructor() { super(400); } }
  class APIConnectionError extends Error {}
  class APIUserAbortError extends Error {}
  class Anthropic {
    constructor(options) { this.options = options; seenOptions.push(options); this.beta = { messages: { create: async (body) => { requests.push(body); const next = replies.shift(); if (next instanceof Error) throw next; return next; } } }; this.models = { list: async () => { const next = replies.shift(); if (next instanceof Error) throw next; return { data: [] }; } }; }
  }
  Object.assign(Anthropic, { APIError, AuthenticationError, PermissionDeniedError, RateLimitError, BadRequestError, APIConnectionError, APIUserAbortError });
  return { Anthropic, requests };
}

// `claude` lists the SDK's answers; a function gets the fake SDK so it can build that SDK's own error classes.
function loadLlm({ claude = [], openai = [], gemini = () => "from gemini", ownGemini = [], stored = null } = {}) {
  const replies = [];
  const sdk = fakeAnthropic(replies);
  replies.push(...(typeof claude === "function" ? claude(sdk.Anthropic) : claude));
  const calls = [];
  const ownGeminiCalls = [];
  const issues = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = openai.shift();
    return { ok: next.status < 400, status: next.status, json: async () => next.body ?? {} };
  };
  const llm = run("llm.ts", {
    "@anthropic-ai/sdk": { __esModule: true, default: sdk.Anthropic },
    "./gemini": { GeminiError, generateText: async (prompt) => gemini(prompt), geminiModel: () => "gemini-test",
      generateWithKey: async (apiKey, model) => { ownGeminiCalls.push({ apiKey, model }); const next = ownGemini.shift(); if (next instanceof Error) throw next; return next; } },
    "./mailflow-db": { getAiProvider: async () => stored, recordAiProviderIssue: async (userId, kind, until) => { issues.push({ userId, kind, until }); }, clearAiProviderIssue: async (userId) => { issues.push({ userId, cleared: true }); } },
    "./ai-provider": provider,
  }, { fetch, AbortSignal, console });
  return { llm, claudeRequests: sdk.requests, fetchCalls: calls, ownGeminiCalls, issues, sdk: sdk.Anthropic };
}

const SCHEMA = { type: "object", properties: { summary: { type: "string" } } };

test("an API key must look like one for the chosen service", () => {
  assert.equal(provider.cleanApiKey("anthropic", "  sk-ant-api03-abcdefghijklmnopqrstuvwxyz  "), "sk-ant-api03-abcdefghijklmnopqrstuvwxyz");
  assert.equal(provider.cleanApiKey("openai", "sk-proj-abcdefghijklmnopqrstuvwxyz"), "sk-proj-abcdefghijklmnopqrstuvwxyz");
  assert.equal(provider.cleanApiKey("openai", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz"), null, "a Claude key is not tried on OpenAI");
  assert.equal(provider.cleanApiKey("anthropic", "sk-proj-abcdefghijklmnopqrstuvwxyz"), null);
  assert.equal(provider.cleanApiKey("anthropic", "sk-ant-short"), null);
  assert.equal(provider.cleanApiKey("anthropic", "sk-ant-api03 with spaces inside it"), null);
  assert.equal(provider.cleanApiKey("anthropic", 42), null);
  assert.equal(provider.keyHint("sk-ant-api03-abcdefghijklmnopqrstuvwxyz"), "wxyz");
  assert.equal(provider.cleanApiKey("google", "AIzaSyA-abcdefghijklmnopqrstuvwxyz0123"), "AIzaSyA-abcdefghijklmnopqrstuvwxyz0123");
  assert.equal(provider.cleanApiKey("google", "sk-proj-abcdefghijklmnopqrstuvwxyz"), null);
  assert.equal(provider.cleanApiKey("openai", "AIzaSyA-abcdefghijklmnopqrstuvwxyz0123"), null);
  assert.deepEqual([...provider.AI_PROVIDERS], ["anthropic", "openai", "google"], "exactly Claude, ChatGPT and Gemini");
});

test("without a connected service the built-in model answers", async () => {
  const { llm, claudeRequests, fetchCalls } = loadLlm({ gemini: (prompt) => `gemini saw ${prompt}` });
  assert.equal(await llm.generateText(null, "hello"), "gemini saw hello");
  assert.equal(llm.aiModel(null), "gemini-test");
  assert.equal(claudeRequests.length, 0);
  assert.equal(fetchCalls.length, 0);
});

test("Claude gets the JSON schema, the default refusal fallback and the user's key", async () => {
  const { llm, claudeRequests } = loadLlm({ claude: [{ stop_reason: "end_turn", content: [{ type: "text", text: "{\"summary\":\"ok\"}" }] }] });
  const text = await llm.generateText({ provider: "anthropic", apiKey: "sk-ant-key" }, "analyse", { maxOutputTokens: 6500, responseJsonSchema: SCHEMA });
  assert.equal(text, "{\"summary\":\"ok\"}");
  const [body] = claudeRequests;
  assert.equal(body.model, "claude-sonnet-5-5");
  assert.equal(body.fallbacks, "default");
  assert.equal(JSON.stringify(body.betas), JSON.stringify(["server-side-fallback-2026-07-01"]));
  assert.equal(JSON.stringify(body.output_config.format), JSON.stringify({ type: "json_schema", schema: SCHEMA }));
  assert.equal(body.temperature, undefined, "sampling parameters are not sent to Claude");
  assert.equal(body.output_config.effort, "low", "structured work runs at low effort to finish inside the routes' deadlines");
  assert.equal(llm.aiModel({ provider: "anthropic", apiKey: "k" }), "claude-sonnet-5-5");
  assert.equal(llm.aiModel({ provider: "openai", apiKey: "k" }), "gpt-6.1-terra");
});

test("a rejected Claude key, a rate limit and a refusal become the errors the routes already handle", async () => {
  const rejected = loadLlm({ claude: (Sdk) => [new Sdk.AuthenticationError()] });
  await assert.rejects(() => rejected.llm.generateText({ provider: "anthropic", apiKey: "bad" }, "x"), (error) => error.code === "provider_account" && error.status === 401 && !error.retryable && /Settings/.test(error.message));
  assert.equal(rejected.claudeRequests.length, 1, "a rejected key is not tried on the lighter model");
  const limited = loadLlm({ claude: (Sdk) => [new Sdk.RateLimitError(), new Sdk.RateLimitError()] });
  await assert.rejects(() => limited.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"), (error) => error.code === "rate_limited");
  const overloaded = loadLlm({ claude: (Sdk) => [new Sdk.APIError(529), new Sdk.APIError(529)] });
  await assert.rejects(() => overloaded.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"), (error) => error.code === "request_failed" && error.retryable);
  assert.equal(overloaded.claudeRequests.length, 2, "both models of the service were tried");
  const refused = loadLlm({ claude: [{ stop_reason: "refusal", content: [] }] });
  await assert.rejects(() => refused.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"), (error) => error.code === "empty_response" && !error.retryable);
});

test("reply drafts get medium effort, no credit is an account problem, and Gemini's per-attempt limit is not applied", async () => {
  const draft = loadLlm({ claude: [{ stop_reason: "end_turn", content: [{ type: "text", text: "Hi" }] }] });
  await draft.llm.generateText({ provider: "anthropic", apiKey: "k" }, "reply", { attemptTimeoutMs: 25_000 });
  assert.equal(draft.claudeRequests[0].output_config.effort, "medium");
  assert.equal(draft.claudeRequests[0].output_config.format, undefined);
  assert.equal(seenOptions.at(-1).timeout, 60_000, "the SDK gets the provider timeout, not Gemini's 25 s attempt limit");
  const broke = loadLlm({ claude: (Sdk) => { const error = new Sdk.BadRequestError(); error.message = "Your credit balance is too low to access the Anthropic API."; return [error]; } });
  await assert.rejects(() => broke.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x", { responseJsonSchema: SCHEMA }), (error) => error.code === "provider_account" && /credit/.test(error.message));
  assert.equal(broke.claudeRequests.length, 1, "no pointless retry without the schema when the account has no credit");
});

test("a schema Claude cannot take is retried once with the format from the prompt only", async () => {
  const { llm, claudeRequests } = loadLlm({ claude: (Sdk) => [new Sdk.BadRequestError(), { stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] }] });
  assert.equal(await llm.generateText({ provider: "anthropic", apiKey: "k" }, "x", { responseJsonSchema: SCHEMA }), "{}");
  assert.equal(claudeRequests.length, 2);
  assert.ok(claudeRequests[0].output_config.format);
  assert.equal(claudeRequests[1].output_config.format, undefined);
});

test("ChatGPT gets a Bearer key, the schema as response_format, and maps its errors", async () => {
  const { llm, fetchCalls } = loadLlm({ openai: [{ status: 200, body: { choices: [{ message: { content: "{\"a\":1}" } }] } }] });
  assert.equal(await llm.generateText({ provider: "openai", apiKey: "sk-proj-k" }, "x", { responseJsonSchema: SCHEMA }), "{\"a\":1}");
  const [call] = fetchCalls;
  assert.equal(call.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(call.init.headers.Authorization, "Bearer sk-proj-k");
  assert.equal(call.body.response_format.type, "json_schema");
  assert.deepEqual(call.body.response_format.json_schema.schema, SCHEMA);

  const rejected = loadLlm({ openai: [{ status: 401, body: {} }] });
  await assert.rejects(() => rejected.llm.generateText({ provider: "openai", apiKey: "bad" }, "x"), (error) => error.status === 401 && !error.retryable);
  const noCredit = loadLlm({ openai: [{ status: 429, body: { error: { code: "insufficient_quota" } } }] });
  await assert.rejects(() => noCredit.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.code === "provider_account" && /credit/.test(error.message), "no credit is not a rate limit to wait out");
  const busy = loadLlm({ openai: [{ status: 429, body: {} }, { status: 429, body: {} }] });
  await assert.rejects(() => busy.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.code === "rate_limited");
  const down = loadLlm({ openai: [{ status: 503, body: {} }, { status: 503, body: {} }] });
  await assert.rejects(() => down.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.retryable);
  assert.equal(down.fetchCalls.length, 2);
});

test("a key is checked with the provider's free model listing before it is stored", async () => {
  const good = loadLlm({ openai: [{ status: 200, body: {} }] });
  assert.equal(await good.llm.verifyApiKey("openai", "sk-proj-k"), "ok");
  assert.equal(good.fetchCalls[0].url, "https://api.openai.com/v1/models");
  const bad = loadLlm({ openai: [{ status: 401, body: {} }] });
  assert.equal(await bad.llm.verifyApiKey("openai", "sk-proj-k"), "invalid");
  const down = loadLlm({ openai: [{ status: 500, body: {} }] });
  assert.equal(await down.llm.verifyApiKey("openai", "sk-proj-k"), "unavailable");
  const claudeOk = loadLlm({ claude: [{}] });
  assert.equal(await claudeOk.llm.verifyApiKey("anthropic", "sk-ant-k"), "ok");
  const claudeBad = loadLlm({ claude: (Sdk) => [new Sdk.AuthenticationError()] });
  assert.equal(await claudeBad.llm.verifyApiKey("anthropic", "sk-ant-k"), "invalid");
  const claudeDown = loadLlm({ claude: (Sdk) => [new Sdk.APIConnectionError("offline")] });
  assert.equal(await claudeDown.llm.verifyApiKey("anthropic", "sk-ant-k"), "unavailable");
});

test("a busy or failing model hands the request to the service's lighter model on the same key", async () => {
  const claude = loadLlm({ claude: (Sdk) => [new Sdk.APIError(529), { stop_reason: "end_turn", content: [{ type: "text", text: "from haiku" }] }] });
  assert.equal(await claude.llm.generateText({ provider: "anthropic", apiKey: "sk-ant-key" }, "x"), "from haiku");
  assert.deepEqual(claude.claudeRequests.map((body) => body.model), ["claude-sonnet-5-5", "claude-haiku-5-5"]);
  assert.equal(seenOptions.at(-1).apiKey, "sk-ant-key", "the lighter model runs on the user's key");

  const openai = loadLlm({ openai: [{ status: 429, body: {} }, { status: 200, body: { choices: [{ message: { content: "from luna" } }] } }] });
  assert.equal(await openai.llm.generateText({ provider: "openai", apiKey: "sk-proj-k" }, "x"), "from luna");
  assert.deepEqual(openai.fetchCalls.map((call) => call.body.model), ["gpt-6.1-terra", "gpt-6-luna"]);
  assert.equal(openai.fetchCalls[1].init.headers.Authorization, "Bearer sk-proj-k");
});

test("with a key in use nothing ever goes to the built-in Gemini models", async () => {
  let geminiCalls = 0;
  const { llm } = loadLlm({ claude: (Sdk) => [new Sdk.APIError(529), new Sdk.APIError(529)], gemini: () => { geminiCalls++; return "gemini"; } });
  await assert.rejects(() => llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"));
  const noCredit = loadLlm({ openai: [{ status: 429, body: { error: { code: "insufficient_quota" } } }], gemini: () => { geminiCalls++; return "gemini"; } });
  await assert.rejects(() => noCredit.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.code === "provider_account" && /Built-in AI/.test(error.message));
  assert.equal(geminiCalls, 0);
});

test("a stored key switched off means the built-in models, switched on means the key", async () => {
  const off = loadLlm({ stored: { provider: "anthropic", apiKey: "sk-ant-k", keyHint: "_k", updatedAt: "", active: false } });
  assert.equal(await off.llm.aiChoiceFor(7), null);
  const on = loadLlm({ stored: { provider: "openai", apiKey: "sk-proj-k", keyHint: "_k", updatedAt: "", active: true } });
  assert.equal(JSON.stringify(await on.llm.aiChoiceFor(7)), JSON.stringify({ provider: "openai", apiKey: "sk-proj-k", userId: 7, issue: undefined }));
  assert.equal(await on.llm.aiChoiceFor(null), null);
});

test("every service is described completely, so adding one is a single registry entry", () => {
  for (const id of provider.AI_PROVIDERS) {
    const info = provider.AI_PROVIDER_INFO[id];
    for (const field of ["product", "company", "subscription", "keyUrl", "limitsUrl", "keyPrefix", "logo", "api", "model", "fallbackModel", "modelEnv", "fallbackModelEnv"]) assert.ok(info[field], `${id}.${field}`);
    if (info.api === "openai-chat") assert.match(info.baseUrl, /^https:\/\//);
  }
});

test("a user's own Gemini key runs on its own models, falls back to the lighter one, and never on MailFlow's key", async () => {
  let builtIn = 0;
  const { llm, ownGeminiCalls } = loadLlm({ ownGemini: [new GeminiError("overloaded", 503, "request_failed", true), "from flash-lite"], gemini: () => { builtIn++; return "built-in"; } });
  assert.equal(await llm.generateText({ provider: "google", apiKey: "AIza-user" }, "x"), "from flash-lite");
  assert.deepEqual(ownGeminiCalls, [{ apiKey: "AIza-user", model: "gemini-3.8-flash" }, { apiKey: "AIza-user", model: "gemini-3.5-flash-lite" }]);
  assert.equal(builtIn, 0);
  assert.equal(llm.aiModel({ provider: "google", apiKey: "k" }), "gemini-3.8-flash");

  const bad = loadLlm({ ownGemini: [new GeminiError("API key not valid. Please pass a valid API key.", 400, "request_failed")] });
  await assert.rejects(() => bad.llm.generateText({ provider: "google", apiKey: "AIza-bad" }, "x"), (error) => error.code === "provider_account" && /Gemini API key was rejected/.test(error.message));
  assert.equal(bad.ownGeminiCalls.length, 1, "a rejected key is not tried on the lighter model");
});

test("a Gemini key is checked with Google's model listing", async () => {
  const good = loadLlm({ openai: [{ status: 200, body: {} }] });
  assert.equal(await good.llm.verifyApiKey("google", "AIza-k"), "ok");
  assert.equal(good.fetchCalls[0].url, "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1");
  assert.equal(good.fetchCalls[0].init.headers["x-goog-api-key"], "AIza-k");
  const bad = loadLlm({ openai: [{ status: 400, body: {} }] });
  assert.equal(await bad.llm.verifyApiKey("google", "AIza-k"), "invalid");
});

const future = () => new Date(Date.now() + 3_600_000).toISOString();

test("a key problem is recorded for the user, each kind with its own retry time", async () => {
  const noCredit = loadLlm({ openai: [{ status: 429, body: { error: { code: "insufficient_quota" } } }] });
  await assert.rejects(() => noCredit.llm.generateText({ provider: "openai", apiKey: "k", userId: 7 }, "x"), (error) => error.issue === "no_credit");
  assert.equal(noCredit.issues[0].kind, "no_credit");
  assert.ok(noCredit.issues[0].until.getTime() > Date.now(), "out of credit is tried again later by itself");

  const rejected = loadLlm({ claude: (Sdk) => [new Sdk.AuthenticationError()] });
  await assert.rejects(() => rejected.llm.generateText({ provider: "anthropic", apiKey: "k", userId: 7 }, "x"));
  assert.equal(JSON.stringify(rejected.issues), JSON.stringify([{ userId: 7, kind: "key_rejected", until: null }]), "a rejected key waits for the user");
});

test("while a problem stands nothing is sent, and a key that works again clears it", async () => {
  const blocked = loadLlm({ claude: [{ stop_reason: "end_turn", content: [{ type: "text", text: "never" }] }] });
  await assert.rejects(() => blocked.llm.generateText({ provider: "anthropic", apiKey: "k", userId: 7, issue: { kind: "no_credit", until: future() } }, "x"), (error) => error.code === "provider_account" && error.issue === "no_credit");
  assert.equal(blocked.claudeRequests.length, 0);
  const stuck = loadLlm({ claude: [] });
  await assert.rejects(() => stuck.llm.generateText({ provider: "anthropic", apiKey: "k", userId: 7, issue: { kind: "key_rejected", until: null } }, "x"), (error) => error.issue === "key_rejected");
  assert.equal(stuck.claudeRequests.length, 0);

  const expired = loadLlm({ claude: [{ stop_reason: "end_turn", content: [{ type: "text", text: "back" }] }] });
  assert.equal(await expired.llm.generateText({ provider: "anthropic", apiKey: "k", userId: 7, issue: { kind: "no_credit", until: new Date(Date.now() - 1000).toISOString() } }, "x"), "back");
  assert.equal(JSON.stringify(expired.issues), JSON.stringify([{ userId: 7, cleared: true }]));
});

test("a Gemini key's daily quota is tried on the lighter model, and reported only when both are used up", async () => {
  const daily = () => { const error = new GeminiError("quota", 429, "rate_limited"); error.cooldownMs = 5 * 3_600_000; return error; };
  const lighterWorks = loadLlm({ ownGemini: [daily(), "from flash-lite"] });
  assert.equal(await lighterWorks.llm.generateText({ provider: "google", apiKey: "AIza-k", userId: 7 }, "x"), "from flash-lite");
  assert.equal(lighterWorks.issues.length, 0);

  const bothUsed = loadLlm({ ownGemini: [daily(), daily()] });
  await assert.rejects(() => bothUsed.llm.generateText({ provider: "google", apiKey: "AIza-k", userId: 7 }, "x"), (error) => error.issue === "daily_quota" && error.code === "provider_account");
  assert.equal(bothUsed.issues[0].kind, "daily_quota");
  assert.ok(bothUsed.issues[0].until.getTime() > Date.now() + 4 * 3_600_000, "until Google's daily reset");

  const busyMinute = () => { const error = new GeminiError("busy", 429, "rate_limited"); error.cooldownMs = 60_000; return error; };
  const busy = loadLlm({ ownGemini: [busyMinute(), busyMinute()] });
  await assert.rejects(() => busy.llm.generateText({ provider: "google", apiKey: "AIza-k", userId: 7 }, "x"), (error) => error.code === "rate_limited");
  assert.equal(busy.issues.length, 0, "a per-minute limit is not a key problem");
});

test("each service warns in its own words and points to its own fix", () => {
  const credit = provider.AI_PROVIDERS.map((id) => provider.aiIssueWarning(id, "no_credit"));
  assert.equal(new Set(credit.map((warning) => warning.text)).size, 3);
  assert.match(credit[0].text, /Anthropic/); assert.match(credit[1].text, /OpenAI/); assert.match(credit[2].text, /Gemini|Google/);
  assert.equal(credit[0].fixUrl, provider.AI_PROVIDER_INFO.anthropic.billingUrl);
  assert.match(provider.aiIssueWarning("anthropic", "key_rejected").text, /Anthropic rejected your Claude API key/);
  assert.match(provider.aiIssueWarning("google", "daily_quota", "5:00 PM").text, /5:00 PM/);
  assert.equal(provider.issueStands({ kind: "key_rejected", until: null }), true);
  assert.equal(provider.issueStands({ kind: "no_credit", until: new Date(Date.now() - 1).toISOString() }), false);
});

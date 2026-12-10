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
function loadLlm({ claude = [], openai = [], gemini = () => "from gemini" } = {}) {
  const replies = [];
  const sdk = fakeAnthropic(replies);
  replies.push(...(typeof claude === "function" ? claude(sdk.Anthropic) : claude));
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = openai.shift();
    return { ok: next.status < 400, status: next.status, json: async () => next.body ?? {} };
  };
  const llm = run("llm.ts", {
    "@anthropic-ai/sdk": { __esModule: true, default: sdk.Anthropic },
    "./gemini": { GeminiError, generateText: async (prompt) => gemini(prompt), geminiModel: () => "gemini-test" },
    "./mailflow-db": { getAiProvider: async () => null },
  }, { fetch, AbortSignal, console });
  return { llm, claudeRequests: sdk.requests, fetchCalls: calls, sdk: sdk.Anthropic };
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
  const limited = loadLlm({ claude: (Sdk) => [new Sdk.RateLimitError()] });
  await assert.rejects(() => limited.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"), (error) => error.code === "rate_limited");
  const overloaded = loadLlm({ claude: (Sdk) => [new Sdk.APIError(529)] });
  await assert.rejects(() => overloaded.llm.generateText({ provider: "anthropic", apiKey: "k" }, "x"), (error) => error.code === "request_failed" && error.retryable);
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
  const busy = loadLlm({ openai: [{ status: 429, body: {} }] });
  await assert.rejects(() => busy.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.code === "rate_limited");
  const down = loadLlm({ openai: [{ status: 503, body: {} }] });
  await assert.rejects(() => down.llm.generateText({ provider: "openai", apiKey: "k" }, "x"), (error) => error.retryable);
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

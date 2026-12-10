/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test harness loads transpiled route modules. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { createHash } = require("node:crypto");
const vm = require("node:vm");
const ts = require("typescript");
const { NextRequest } = require("next/server");

// The real scope helpers from lib/google.ts (googleapis stubbed out), so the routes see the
// same Gmail/Calendar scope rules in tests as in production.
function googleHelpers() {
  const source = readFileSync(resolve(__dirname, "../src/lib/google.ts"), "utf8");
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { exports, process: { env: {} }, require: (name) => name === "googleapis" ? { google: {} } : require(name) });
  return exports;
}

// Run the real route handlers with a fake Google service. No credentials or
// network calls are needed, and tokens never leave the test process.
function handler(route, configured = true, options = {}) {
  const sessions = new Map();
  const revoked = [];
  let authorization;
  const kept = options.kept ?? new Map(); // user id -> refresh token (google_grants)
  const client = {
    setCredentials() {},
    async getAccessToken() {
      if (options.keptValid === false) throw new Error("invalid_grant");
      return { token: "from-kept" };
    },
    async verifyIdToken({ idToken }) {
      return { getPayload: () => ({ email: idToken }) };
    },
    generateAuthUrl(options) {
      authorization = options;
      return "https://accounts.google.com/o/oauth2/v2/auth";
    },
    async revokeToken(token) {
      if (options.revoke) return options.revoke(token);
      revoked.push(token);
    },
    async getToken(code) {
      assert.equal(code, "valid-code");
      return { tokens: {
        access_token: "fake-access",
        ...(options.noRefresh ? {} : { refresh_token: "fake-refresh" }),
        ...(options.tokenScope ? { scope: options.tokenScope } : {}),
        ...(options.email ? { id_token: options.email } : {}),
      } };
    },
  };
  const source = readFileSync(resolve(__dirname, `../src/app/api/google/${route}/route.ts`), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, URL, console: options.console ?? console,
    process: { env: configured ? {
      NODE_ENV: "production", GOOGLE_CLIENT_ID: "app-client",
      GOOGLE_CLIENT_SECRET: "app-secret", GOOGLE_REDIRECT_URI: "https://mailflow.test/api/google/callback",
      DATABASE_URL: "postgresql://example.test/db", SESSION_SECRET: "test-secret",
    } : {} },
    require(name) {
      if (name === "@/lib/google") return { ...googleHelpers(), createGoogleOAuthClient: () => client };
      if (name === "@/lib/gmail-session") return {
        createGmailSession: async (tokens) => {
          const sealed = `sealed-${sessions.size}`;
          sessions.set(sealed, tokens);
          return sealed;
        },
        getGmailSession: async (sessionId) => sessions.get(sessionId),
        getGmailSessionWithUser: async (sessionId) => sessions.has(sessionId) ? { tokens: sessions.get(sessionId), userId: 7 } : undefined,
        attachGmailSessionToUser: async () => {},
        deleteGmailSession: async (sessionId) => {
          if (options.failDelete) throw new Error("Database unavailable");
          sessions.delete(sessionId);
        },
      };
      if (name === "@/lib/mailflow-db") return { upsertUser: async () => 7 };
      if (name === "@/lib/google-grant") return {
        saveRefreshToken: async (userId, token) => { kept.set(userId, token); },
        loadRefreshToken: async (userId) => kept.get(userId) ?? null,
        deleteRefreshToken: async (userId) => { kept.delete(userId); },
      };
      return require(name);
    },
  });
  return { GET: exports.GET, POST: exports.POST, sessions, revoked, kept, authorization: () => authorization };
}

function request(path, cookie = "", init = {}) {
  return new NextRequest(`https://mailflow.test${path}`, { ...init, headers: { cookie, ...init.headers } });
}

test("plain sign-in shows only the account chooser and brings back earlier choices", async () => {
  const route = handler("connect");
  const response = await route.GET(request("/api/google/connect"));
  assert.equal(response.status, 307);
  assert.equal(response.headers.get("location"), "https://accounts.google.com/o/oauth2/v2/auth");
  const options = route.authorization();
  assert.equal(options.prompt, "select_account");
  assert.equal(options.access_type, "offline");
  assert.equal(options.include_granted_scopes, true);
  assert.equal(options.scope.join(" "), "openid email profile");
  assert.equal(response.cookies.get("gmail_oauth_services").value, "");
  assert.equal(response.cookies.get("gmail_oauth_state").value, options.state);
  assert.match(response.headers.get("set-cookie"), /HttpOnly/);
  assert.match(response.headers.get("set-cookie"), /Secure/);
});

test("unconfigured server returns a recoverable login error", async () => {
  const route = handler("connect", false);
  const response = await route.GET(request("/api/google/connect"));
  assert.equal(response.headers.get("location"), "https://mailflow.test/?error=oauth_not_configured");
});

test("successful login creates an individual server session and returns to the app", async () => {
  const route = handler("callback");
  const response = await route.GET(request("/api/google/callback?state=expected&code=valid-code", "gmail_oauth_state=expected"));
  assert.equal(response.headers.get("location"), "https://mailflow.test/");
  const session = response.cookies.get("gmail_session").value;
  assert.equal(route.sessions.get(session).refresh_token, "fake-refresh");
  assert.equal(route.sessions.size, 1);
  assert.equal(response.cookies.get("gmail_oauth_state").value, "");
  assert.ok(!response.headers.get("location").includes("fake-access"));
});

test("mismatched state cannot create a session", async () => {
  const route = handler("callback");
  const response = await route.GET(request("/api/google/callback?state=wrong&code=valid-code", "gmail_oauth_state=expected"));
  assert.equal(response.headers.get("location"), "https://mailflow.test/?error=invalid_oauth_state");
  assert.equal(route.sessions.size, 0);
});

test("denied consent returns an error and clears the OAuth attempt", async () => {
  const route = handler("callback");
  const response = await route.GET(request("/api/google/callback?state=expected&error=access_denied", "gmail_oauth_state=expected"));
  assert.equal(response.headers.get("location"), "https://mailflow.test/?error=access_denied");
  assert.equal(response.cookies.get("gmail_oauth_state").value, "");
  assert.equal(route.sessions.size, 0);
});

// data-vault.ts as the session module sees it: same server secret, loaded the same way.
function vaultModule(secret) {
  const source = readFileSync(resolve(__dirname, "../src/lib/data-vault.ts"), "utf8");
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText,
    { exports, Buffer, JSON, process: { env: { SESSION_SECRET: secret } }, require });
  return exports;
}

function sessionModule(secret, query = async () => ({ rows: [] })) {
  const source = readFileSync(resolve(__dirname, "../src/lib/gmail-session.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, {
    exports, Buffer, JSON, process: { env: { SESSION_SECRET: secret } },
    require(name) {
      if (name === "./postgres") return { query };
      if (name === "./data-vault") return vaultModule(secret);
      if (name === "./google") return { createGoogleOAuthClient: () => { throw new Error("no Google calls in these tests"); } };
      return require(name);
    },
  });
  return exports;
}

test("OAuth token encryption round-trips without exposing plaintext", () => {
  const { sealGmailTokens, openGmailTokens } = sessionModule("test-secret");
  const sealed = sealGmailTokens({ access_token: "fake-access", refresh_token: "fake-refresh", id_token: "large" }, "cookie-a");
  assert.ok(!sealed.includes("fake"));
  const tokens = openGmailTokens(sealed, "cookie-a");
  assert.equal(tokens.refresh_token, "fake-refresh");
  assert.equal(tokens.id_token, undefined);
});

test("tampered or foreign session cookies are rejected", () => {
  const { sealGmailTokens, openGmailTokens } = sessionModule("test-secret");
  const sealed = sealGmailTokens({ refresh_token: "fake-refresh" }, "cookie-a");
  const tampered = `${sealed.slice(0, -2)}${sealed.endsWith("A") ? "B" : "A"}A`;
  assert.equal(openGmailTokens(tampered, "cookie-a"), undefined);
  assert.equal(openGmailTokens("not-a-session", "cookie-a"), undefined);
  assert.equal(sessionModule("other-secret").openGmailTokens(sealed, "cookie-a"), undefined);
});

test("logout ends only the current session and expires its cookies on every retry", async () => {
  const route = handler("logout");
  route.sessions.set("current", {});
  route.sessions.set("another-device", {});
  const post = () => route.POST(request("/api/google/logout", "gmail_session=current; mailflow_theme=dark", {
    method: "POST", headers: { "sec-fetch-site": "same-origin" },
  }));

  for (const response of [await post(), await post()]) {
    assert.equal(response.status, 204);
    for (const name of ["gmail_session", "gmail_oauth_state"]) {
      assert.equal(response.cookies.get(name).maxAge, 0);
      assert.equal(response.cookies.get(name).path, "/");
    }
    assert.equal(response.cookies.get("mailflow_theme"), undefined);
  }
  assert.deepEqual([...route.sessions.keys()], ["another-device"]);
});

test("logout preserves the session on cross-origin requests and database failures", async () => {
  const route = handler("logout", true, { failDelete: true, console: { error() {} } });
  route.sessions.set("current", {});
  for (const [fetchSite, status] of [["same-site", 403], ["same-origin", 503]]) {
    const response = await route.POST(request("/api/google/logout", "gmail_session=current", {
      method: "POST", headers: { "sec-fetch-site": fetchSite },
    }));
    assert.equal(response.status, status);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.ok(route.sessions.has("current"));
  }
});

test("session deletion targets the stored hash of the opaque session ID", async () => {
  let queryCalls = 0;
  const { deleteGmailSession } = sessionModule("test-secret", async (sql, params) => {
    queryCalls += 1;
    assert.equal(sql, "DELETE FROM oauth_sessions WHERE session_hash = $1");
    assert.equal(params.length, 1);
    assert.equal(params[0], createHash("sha256").update("opaque-session").digest("hex"));
  });
  await deleteGmailSession("opaque-session");
  assert.equal(queryCalls, 1);
});

test("stored tokens are bound to the session cookie, not only to the server secret", () => {
  const { sealGmailTokens, openGmailTokens } = sessionModule("test-secret");
  const sealed = sealGmailTokens({ refresh_token: "fake-refresh" }, "cookie-a");
  assert.equal(openGmailTokens(sealed, "cookie-a").refresh_token, "fake-refresh");
  assert.equal(openGmailTokens(sealed, "cookie-b"), undefined);
  assert.equal(openGmailTokens(sealed, ""), undefined); // The server secret alone is not enough.
});

test("a value sealed for a user's data cannot be opened as a session, and the reverse", () => {
  const { sealGmailTokens, openGmailTokens } = sessionModule("test-secret");
  const vault = vaultModule("test-secret");
  assert.equal(openGmailTokens(vault.seal(1, "oauth_sessions.token_ciphertext", JSON.stringify({ refresh_token: "x" })), "cookie-a"), undefined);
  assert.equal(vault.open(1, "oauth_sessions.token_ciphertext", sealGmailTokens({ refresh_token: "x" }, "cookie-a")), null);
});

test("connect can ask for only some services, and keeps what was granted before", async () => {
  const route = handler("connect");
  await route.GET(request("/api/google/connect?services=calendar"));
  const options = route.authorization();
  assert.ok(options.scope.includes("https://www.googleapis.com/auth/calendar.events"));
  assert.ok(!options.scope.includes("https://www.googleapis.com/auth/gmail.modify"));
  assert.ok(options.scope.includes("email"));
  assert.equal(options.include_granted_scopes, true);
  await route.GET(request("/api/google/connect?services=nonsense,gmail"));
  assert.ok(route.authorization().scope.includes("https://www.googleapis.com/auth/gmail.modify"));
  assert.ok(!route.authorization().scope.includes("https://www.googleapis.com/auth/calendar.events"));
});

const disconnect = (route, fetchSite = "same-origin") => route.POST(request("/api/google/disconnect", "gmail_session=current", {
  method: "POST", headers: { "sec-fetch-site": fetchSite },
}));

test("Change Google access revokes everything, forgets the kept token, and asks for both services afresh", async () => {
  const route = handler("disconnect", true, { kept: new Map([[7, "r"]]) });
  route.sessions.set("current", { access_token: "a", refresh_token: "r" });
  const response = await disconnect(route);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).next, "/api/google/connect?services=gmail,calendar");
  assert.deepEqual(route.revoked, ["r"]);
  assert.equal(route.sessions.size, 0);
  assert.equal(route.kept.size, 0);
  assert.equal(response.cookies.get("gmail_session").maxAge, 0);
});

test("an already revoked grant is not an error", async () => {
  const route = handler("disconnect", true, { revoke: async () => { throw Object.assign(new Error("invalid_token"), { response: { status: 400 } }); } });
  route.sessions.set("current", { access_token: "a" });
  assert.equal((await disconnect(route)).status, 200);
  assert.equal(route.sessions.size, 0);
});

test("if Google cannot be reached nothing changes, and other sites cannot reset access", async () => {
  const route = handler("disconnect", true, { kept: new Map([[7, "r"]]), console: { error() {} }, revoke: async () => { throw new Error("ECONNRESET"); } });
  route.sessions.set("current", { refresh_token: "r" });
  const failed = await disconnect(route);
  assert.equal(failed.status, 502);
  assert.equal(failed.headers.get("set-cookie"), null);
  assert.ok(route.sessions.has("current"));
  assert.ok(route.kept.has(7));
  assert.equal((await disconnect(route, "cross-site")).status, 403);
});

const callback = (route, services) => route.GET(request("/api/google/callback?state=expected&code=valid-code",
  `gmail_oauth_state=expected${services === undefined ? "" : `; gmail_oauth_services=${services}`}`));
const BOTH = "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events openid email profile";

test("a new user's plain sign-in goes on to choose Gmail and Calendar", async () => {
  const route = handler("callback", true, { email: "alex@example.com", noRefresh: true, tokenScope: "openid email profile" });
  const response = await callback(route);
  assert.equal(response.headers.get("location"), "https://mailflow.test/api/google/connect?services=gmail%2Ccalendar&hint=alex%40example.com");
  assert.equal(route.sessions.size, 0);
});

test("after sign-out, a plain sign-in reuses the kept token and skips the consent page", async () => {
  const route = handler("callback", true, { email: "alex@example.com", noRefresh: true, tokenScope: BOTH, kept: new Map([[7, "kept-refresh"]]) });
  const response = await callback(route);
  assert.equal(response.headers.get("location"), "https://mailflow.test/");
  assert.equal([...route.sessions.values()][0].refresh_token, "kept-refresh");
});

test("a kept token that no longer works sends the user to consent for what they had", async () => {
  const route = handler("callback", true, { email: "alex@example.com", noRefresh: true, keptValid: false, tokenScope: "https://www.googleapis.com/auth/calendar.events openid", kept: new Map([[7, "dead"]]) });
  const response = await callback(route);
  assert.equal(response.headers.get("location"), "https://mailflow.test/api/google/connect?services=calendar&hint=alex%40example.com");
  assert.equal(route.kept.size, 0);
});

test("the consent page's refresh token is kept for the next sign-in", async () => {
  const route = handler("callback", true, { email: "alex@example.com", tokenScope: BOTH });
  await callback(route, "gmail,calendar");
  assert.equal(route.kept.get(7), "fake-refresh");
});

test("a service left unticked on Google's page is reported after sign-in", async () => {
  const connect = handler("connect");
  const asked = await connect.GET(request("/api/google/connect?services=gmail,calendar"));
  assert.equal(asked.cookies.get("gmail_oauth_services").value, "gmail,calendar");

  const route = handler("callback", true, { tokenScope: "https://www.googleapis.com/auth/calendar.events openid email profile" });
  const response = await callback(route, "gmail,calendar");
  assert.equal(response.headers.get("location"), "https://mailflow.test/?missed=gmail");
  assert.equal(route.sessions.size, 1); // still signed in with what was granted
  assert.equal(response.cookies.get("gmail_oauth_services").value, "");

  const all = handler("callback", true, { tokenScope: "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events" });
  const ok = await all.GET(request("/api/google/callback?state=expected&code=valid-code", "gmail_oauth_state=expected; gmail_oauth_services=gmail,calendar"));
  assert.equal(ok.headers.get("location"), "https://mailflow.test/");
});

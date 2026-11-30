/* eslint-disable @typescript-eslint/no-require-imports */
const loadTodo = () => { const e = {}; require('node:vm').runInNewContext(require('typescript').transpileModule(require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../src/lib/summary-todo.ts'), 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText, { exports: e, require: (name) => require(name === './calendar-suggestion' ? '../src/lib/calendar-suggestion.ts' : name === './user-about' ? '../src/lib/user-about.ts' : name) }); return e; };
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { NextRequest } = require('next/server');
function load(file, imports) {
 const exported = {};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: exported, require: (name) => imports[name] ?? require(name), console, AbortSignal });
 return exported;
}
class GeminiError extends Error { constructor(message, status, code, retryable = false) { super(message); this.status = status; this.code = code; this.retryable = retryable; } }
function handler({ signedOut = false, superseded = false, geminiFailure = null, labels = ['INBOX'], db = { insights: new Map(), states: new Map(), todos: new Map() } } = {}) {
 let generations = 0, saved, gmailReads = 0;
 const source = 'Your account is locked. Reset your access now.';
 const raw = { relevance: 'recipient_action', stakes: 'high', reason: 'Access is blocked and requires action.', reasonEvidence: 'Your account is locked.', activeBlocker: true, blockerEvidence: 'Your account is locked.', keyPoints: [{ kind: 'action', text: 'Reset your access now.', evidence: 'Reset your access now.', owner: 'recipient', importance: 'critical', date: null, dateEvidence: '' }], candidates: [] };
 const analysis = load('lib/mail-analysis.ts', { './calendar-suggestion': require('../src/lib/calendar-suggestion.ts'), './summary-todo': loadTodo() });
 const route = load('app/api/gmail/messages/[id]/calendar-suggestions/route.ts', {
  '@/lib/google': { createGoogleOAuthClient: () => ({ setCredentials() {} }) },
  '@/lib/gmail-session': { getGmailSessionWithUser: async () => signedOut ? undefined : { tokens: {}, userId: 1 }, attachGmailSessionToUser: async () => {} },
  googleapis: { google: { gmail: () => ({ users: { messages: { get: async () => { gmailReads++; return ({ data: { id: 'm1', threadId: 't1', labelIds: labels } }); } }, threads: { get: async () => ({ data: { messages: [{ id: superseded ? 'm2' : 'm1', internalDate: '2' }] } }) }, getProfile: async () => ({ data: { emailAddress: 'me@example.com' } }) } }), calendar: () => { throw new Error('Analysis must never write to Calendar'); } } },
  '@/lib/gmail-message': { parseGmailMessage: () => ({ subject: 'Notice', html: source, unsubscribeUrl: 'https://example.com/unsubscribe', date: '2026-11-14T00:00:00Z', from: 'noreply@example.com', to: 'me@example.com', cc: '' }) },
  '@/lib/reply-draft': { emailBodyToText: (body) => body },
  '@/lib/gemini': { generateText: async () => { generations++; if (geminiFailure) throw geminiFailure; return JSON.stringify(raw); }, GeminiError, geminiModel: () => 'test' },
  '@/lib/mail-analysis': analysis,
  '@/lib/calendar-suggestion': require('../src/lib/calendar-suggestion.ts'),
  '@/lib/summary-todo': loadTodo(),
  '@/lib/mailflow-db': {
   getUserAbout: async () => null, listSummaryAnswers: async () => [], createTodoItem: async (item) => { db.todos.set(item.gmailMessageId, { ...item, status: 'open' }); }, getTodoItem: async (user, id) => db.todos.get(id) ?? null,
   upsertUser: async () => 1, recordPriority: async (input) => { saved = input; return 'low'; },
   getMessageInsight: async (user, id) => db.insights.get(`${user}:${id}`) ?? null,
   saveMessageInsight: async ({ userId, gmailMessageId, analysis: value }) => { const key = `${userId}:${gmailMessageId}`; if (db.insights.has(key)) return false; db.insights.set(key, JSON.parse(JSON.stringify(value))); return true; },
   getCalendarEventStates: async (user, id) => db.states.get(`${user}:${id}`) ?? {},
  },
 });
 return { ...route, generations: () => generations, saved: () => saved, gmailReads: () => gmailReads, db };
}
const request = () => new NextRequest('https://mailflow.test/api/gmail/messages/m1/calendar-suggestions', { method: 'POST', headers: { cookie: 'gmail_session=session', 'Content-Type': 'application/json' }, body: JSON.stringify({ timeZone: 'Asia/Seoul' }) });
test('bulk/automated email gets full content analysis, cached per user, without overwriting manual UI priority', async () => {
 const route = handler();
 const response = await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 const data = await response.json();
 assert.equal(response.status, 200); assert.equal(data.analysis.importance, 'high'); assert.equal(data.analysis.priority, 'urgent'); assert.equal(data.priority, 'low'); assert.equal(data.analysis.keyPoints.length, 1);
 assert.equal(route.saved().source, 'automatic'); assert.doesNotMatch(route.saved().reason, /account is locked/);
 await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 assert.equal(route.generations(), 1);
});
test('a superseded message retains important content and warns about newer context', async () => {
 const route = handler({ superseded: true });
 const data = await (await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
 assert.equal(data.analysis.keyPoints.length, 1); assert.match(data.analysis.reviewNotes[0], /newer/);
});
test('analysis requires a valid session and performs no work while signed out', async () => {
 const route = handler({ signedOut: true });
 assert.equal((await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).status, 401);
 assert.equal(route.generations(), 0);
});
test('a message is decided once: later opens return the stored insight and never touch its priority again', async () => {
 const first = handler();
 const fresh = await (await first.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
 assert.equal(fresh.prioritySaved, true); assert.equal(first.db.insights.size, 1);
 first.db.states.set('1:m1', { 'k': { status: 'dismissed', details: {} } });
 // A new server instance (empty memory cache) with the same database.
 const later = handler({ db: first.db });
 const stored = await (await later.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
 assert.equal(later.generations(), 0); assert.equal(later.gmailReads(), 0); assert.equal(later.saved(), undefined);
 assert.equal(stored.stored, true); assert.equal(stored.prioritySaved, false);
 assert.equal(stored.analysis.reason, fresh.analysis.reason); assert.equal(stored.analysis.keyPoints.length, 0);
 assert.equal(stored.eventStates.k.status, 'dismissed');
});
test('a briefly unavailable AI answers 503 with Retry-After so the browser asks again; a permanent failure does not', async () => {
 const call = (failure) => handler({ geminiFailure: failure }).POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 const overloaded = await call(new GeminiError('The model is overloaded.', 503, 'request_failed', true));
 assert.equal(overloaded.status, 503); assert.equal(overloaded.headers.get('Retry-After'), '5'); assert.equal((await overloaded.json()).error, 'request_failed');
 const limited = await call(new GeminiError('Rate limit', 429, 'rate_limited'));
 assert.equal(limited.status, 429); assert.equal(limited.headers.get('Retry-After'), '15');
 const missingKey = await call(new GeminiError('GEMINI_API_KEY is not configured.', 500, 'not_configured'));
 assert.equal(missingKey.status, 503); assert.equal(missingKey.headers.get('Retry-After'), null);
 const rejected = await call(new GeminiError('Invalid schema', 400, 'request_failed'));
 assert.equal(rejected.status, 502); assert.equal(rejected.headers.get('Retry-After'), null);
});

test('mail sent to yourself (SENT and INBOX) is analysed; mail sent only to others is not', async () => {
 const selfSent = handler({ labels: ['SENT', 'INBOX'] });
 const analysed = await (await selfSent.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
 assert.equal(analysed.analysis.priority, 'urgent'); assert.equal(selfSent.generations(), 1);
 const sentToOthers = handler({ labels: ['SENT'] });
 const skipped = await (await sentToOthers.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
 assert.match(skipped.note, /not eligible/); assert.equal(sentToOthers.generations(), 0);
});

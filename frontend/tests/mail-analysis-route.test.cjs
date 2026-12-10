/* eslint-disable @typescript-eslint/no-require-imports */
const loadTodo = () => { const e = {}; require('node:vm').runInNewContext(require('typescript').transpileModule(require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../src/lib/summary-todo.ts'), 'utf8'), { compilerOptions: { module: 1, target: 9 } }).outputText, { exports: e, Date, require: (name) => require(name === './calendar-suggestion' ? '../src/lib/calendar-suggestion.ts' : name === './user-about' ? '../src/lib/user-about.ts' : name) }); return e; };
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { NextRequest } = require('next/server');
function load(file, imports) {
 const exported = {};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, { exports: exported, Date, require: (name) => imports[name] ?? require(name), console, AbortSignal });
 return exported;
}
class GeminiError extends Error { constructor(message, status, code, retryable = false) { super(message); this.status = status; this.code = code; this.retryable = retryable; } }
// `thread`: the other messages of the conversation, as Gmail lists them. `mail` and `todo` replace the
// email and the model's Summary answer; `version` is the analysis version this server runs.
function handler({ signedOut = false, limited = false, superseded = false, thread = superseded ? [{ id: 'm2', internalDate: '2' }] : [], geminiFailure = null, labels = ['INBOX'], mail = null, todo = undefined, version = undefined, db = { insights: new Map(), versions: new Map(), states: new Map(), todos: new Map() } } = {}) {
 let generations = 0, saved, gmailReads = 0;
 const source = mail?.html ?? 'Your account is locked. Reset your access now.';
 const raw = mail
  ? { relevance: 'recipient_action', stakes: 'routine', summary: '', reason: 'A meeting is confirmed.', reasonEvidence: mail.quote, activeBlocker: false, blockerEvidence: '', keyPoints: [{ kind: 'logistics', text: 'A meeting is confirmed.', evidence: mail.quote, owner: 'recipient', importance: 'important', date: null, dateEvidence: '' }], candidates: mail.candidates ?? [], todo }
  : { relevance: 'recipient_action', stakes: 'high', reason: 'Access is blocked and requires action.', reasonEvidence: 'Your account is locked.', activeBlocker: true, blockerEvidence: 'Your account is locked.', keyPoints: [{ kind: 'action', text: 'Reset your access now.', evidence: 'Reset your access now.', owner: 'recipient', importance: 'critical', date: null, dateEvidence: '' }], candidates: [] };
 const analysis = { ...load('lib/mail-analysis.ts', { './calendar-suggestion': require('../src/lib/calendar-suggestion.ts'), './summary-todo': loadTodo() }) };
 if (version) analysis.ANALYSIS_VERSION = version;
 // What mailflow-db's REDO_ANALYSIS says in SQL: stored under another version, and the user has not acted on the message.
 const redo = (key, id) => db.insights.has(key) && db.versions.get(key) !== analysis.ANALYSIS_VERSION && !db.todos.has(id) && !db.states.has(key);
 const route = load('app/api/gmail/messages/[id]/calendar-suggestions/route.ts', {
  '@/lib/google': { createGoogleOAuthClient: () => ({ setCredentials() {} }) },
  '@/lib/gmail-session': { getGmailSessionWithUser: async () => signedOut ? undefined : { tokens: {}, userId: 1 }, attachGmailSessionToUser: async () => {} },
  googleapis: { google: { gmail: () => ({ users: { messages: { get: async () => { gmailReads++; return ({ data: { id: 'm1', threadId: 't1', labelIds: labels, internalDate: '1' } }); } }, threads: { get: async () => ({ data: { messages: [{ id: 'm1', internalDate: '1', labelIds: labels }, ...thread] } }) }, getProfile: async () => ({ data: { emailAddress: 'me@example.com' } }) } }), calendar: () => { throw new Error('Analysis must never write to Calendar'); } } },
  '@/lib/gmail-message': { parseGmailMessage: () => mail ? ({ subject: 'Meeting', html: source, date: mail.date, from: 'Professor <prof@example.edu>', to: 'me@example.com', cc: '' }) : ({ subject: 'Notice', html: source, unsubscribeUrl: 'https://example.com/unsubscribe', date: '2026-11-14T00:00:00Z', from: 'noreply@example.com', to: 'me@example.com', cc: '' }) },
  '@/lib/reply-draft': { emailBodyToText: (body) => body },
  '@/lib/gemini': { GeminiError },
  // No AI service connected in Settings: the built-in model answers.
  '@/lib/llm': { generateText: async () => { generations++; if (geminiFailure) throw geminiFailure; return JSON.stringify(raw); }, aiChoiceFor: async () => null, aiModel: () => 'test' },
  // The per-user AI limit: open unless the test says this user has used it up.
  '@/lib/ai-limit': { takeAiAllowance: async () => ({ allowed: !limited, retryAfterSeconds: limited ? 120 : 0 }) },
  '@/lib/mail-analysis': analysis,
  '@/lib/calendar-suggestion': require('../src/lib/calendar-suggestion.ts'),
  '@/lib/summary-todo': loadTodo(),
  '@/lib/mailflow-db': {
   getUserAbout: async () => null, listSummaryAnswers: async () => [], createTodoItem: async (item) => { db.todos.set(item.gmailMessageId, { ...item, status: 'open' }); }, getTodoItem: async (user, id) => db.todos.get(id) ?? null,
   upsertUser: async () => 1, recordPriority: async (input) => { saved = input; return 'low'; },
   getMessageInsight: async (user, id) => db.insights.get(`${user}:${id}`) ?? null,
   getCurrentMessageInsight: async (user, id, current) => { assert.equal(current, analysis.ANALYSIS_VERSION); return redo(`${user}:${id}`, id) ? null : db.insights.get(`${user}:${id}`) ?? null; },
   saveMessageInsight: async ({ userId, gmailMessageId, version: stamp, analysis: value }) => {
    const key = `${userId}:${gmailMessageId}`, existed = db.insights.has(key);
    if (existed && !redo(key, gmailMessageId)) return null;
    db.insights.set(key, JSON.parse(JSON.stringify(value))); db.versions.set(key, stamp);
    return existed ? 'replaced' : 'new';
   },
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
test('past the per-user AI limit nothing is sent to the AI, and the browser is told to stop rather than retry', async () => {
 const route = handler({ limited: true });
 const response = await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 assert.equal(response.status, 429);
 assert.equal((await response.json()).error, 'user_limit');
 assert.equal(response.headers.get('Retry-After'), null, 'no Retry-After: retrying at once would only hit the limit again');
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

// The Zoom-interview case: the professor confirms a meeting, the user answers "thank you",
// and only afterwards is the confirmation analysed.
const meeting = {
 html: '임동현 학생,\n\n네 그럼 12월 1일 화요일 오전 9시반에 줌미팅을 진행하겠습니다. 가능 여부를 회신해 주세요.\n\nTime: Dec 1, 2026 09:30 AM Seoul',
 quote: '네 그럼 12월 1일 화요일 오전 9시반에 줌미팅을 진행하겠습니다.', date: '2026-11-26T13:59:00Z',
 candidates: [{ title: 'Intern interview', kind: 'appointment', date: '2026-12-01', dateEvidence: 'Time: Dec 1, 2026 09:30 AM Seoul', startTime: '09:30', timeEvidence: '09:30 AM', endTime: null, endTimeEvidence: '', timeZone: null, timeZoneEvidence: '', location: '', locationEvidence: '', evidence: '네 그럼 12월 1일 화요일 오전 9시반에 줌미팅을 진행하겠습니다.', reason: 'Confirmed interview', confirmed: true, personallyRelevant: true, relevance: 'required', status: 'confirmed', notes: [] }],
};
const meetingTodo = { ask: 'attendance', task: 'Attend the Zoom interview.', taskEvidence: meeting.quote, dueDate: '2026-12-01', dueEvidence: '12월 1일 화요일 오전 9시반', needsReply: true, replyEvidence: '가능 여부를 회신해 주세요.', mailKind: 'Professor interview scheduling', audience: '', audienceEvidence: '', audienceScope: 'personal', audienceFit: 'not_stated', profileEvidence: '', interestMatch: false, interestEvidence: '', pastAnswerId: '' };
const analyse = async (route) => (await route.POST(request(), { params: Promise.resolve({ id: 'm1' }) })).json();
const { mock } = require('node:test');
// The route and its helpers run in vm contexts that have their own Date, so the mocked clock is handed to them explicitly (see `load`).
const at = (iso, work) => async () => { mock.timers.enable({ apis: ['Date'], now: new Date(iso) }); try { await work(); } finally { mock.timers.reset(); } };

test("the user's own reply does not supersede a message: its appointment stays, only the wait for a reply is over", at('2026-11-27T01:00:00Z', async () => {
 const unanswered = await analyse(handler({ mail: meeting, todo: meetingTodo }));
 assert.deepEqual(unanswered.todo.reasons, ['task', 'reply', 'event']); assert.equal(unanswered.candidates.length, 1);
 const route = handler({ mail: meeting, todo: meetingTodo, thread: [{ id: 'm2', internalDate: '2', labelIds: ['SENT'] }] });
 const data = await analyse(route);
 assert.equal(data.candidates.length, 1); assert.equal(data.candidates[0].date, '2026-12-01');
 assert.ok(!data.analysis.reviewNotes.some((note) => /newer message/.test(note)));
 assert.equal(data.todo.dueDate, '2026-12-01'); assert.deepEqual(data.todo.reasons, ['task', 'event']); assert.equal(data.todo.task, 'Attend the Zoom interview.');
 // Answered, and nothing but the answer was asked: no longer listed.
 const onlyReply = await analyse(handler({ mail: meeting, todo: { ...meetingTodo, ask: 'none', task: '', taskEvidence: '', dueDate: null, dueEvidence: '' }, thread: [{ id: 'm2', internalDate: '2', labelIds: ['SENT'] }] }));
 assert.equal(onlyReply.todo, null);
}));

test('a later message from somebody else still supersedes, whether or not the user also replied; a draft or an earlier message does not', at('2026-11-27T01:00:00Z', async () => {
 for (const thread of [[{ id: 'm3', internalDate: '3', labelIds: ['INBOX'] }], [{ id: 'm2', internalDate: '2', labelIds: ['SENT'] }, { id: 'm3', internalDate: '3', labelIds: ['INBOX'] }], [{ id: 'm3', internalDate: '3' }]]) {
  const data = await analyse(handler({ mail: meeting, todo: meetingTodo, thread }));
  assert.equal(data.todo, null); assert.equal(data.candidates.length, 0); assert.match(data.analysis.reviewNotes[0], /newer message/);
 }
 for (const thread of [[{ id: 'm0', internalDate: '0', labelIds: ['INBOX'] }], [{ id: 'm2', internalDate: '2', labelIds: ['DRAFT'] }]]) {
  const data = await analyse(handler({ mail: meeting, todo: meetingTodo, thread }));
  assert.deepEqual(data.todo.reasons, ['task', 'reply', 'event']); assert.equal(data.candidates.length, 1);
 }
}));

test('an analysis made under an earlier version is redone once, keeps its priority label, and is left alone once the user acted on the message', at('2026-11-27T01:00:00Z', async () => {
 // First read under the old rules, when the user's reply made the message "superseded": nothing listed.
 const reply = [{ id: 'm2', internalDate: '2', labelIds: ['SENT'] }];
 const old = handler({ mail: meeting, todo: undefined, thread: reply, version: 'content-old' });
 const before = await analyse(old);
 assert.equal(before.todo, null); assert.equal(before.prioritySaved, true); assert.equal(old.db.versions.get('1:m1'), 'content-old');
 // Same database, current rules: analysed again, now listed; the priority is not recorded a second time.
 const current = handler({ mail: meeting, todo: meetingTodo, thread: reply, db: old.db });
 const redone = await analyse(current);
 assert.equal(current.generations(), 1); assert.equal(current.saved(), undefined);
 assert.equal(redone.stored, true); assert.equal(redone.prioritySaved, false); assert.equal(redone.priority, undefined);
 assert.equal(redone.todo.dueDate, '2026-12-01'); assert.equal(redone.candidates.length, 1);
 assert.notEqual(old.db.versions.get('1:m1'), 'content-old');
 // Decided under the current version: every later open reads the stored result.
 const again = handler({ mail: meeting, todo: meetingTodo, thread: reply, db: old.db });
 assert.equal((await analyse(again)).stored, true); assert.equal(again.generations(), 0); assert.equal(again.gmailReads(), 0);
 // An old analysis of a message the user already has a Summary item or an event decision for is never redone.
 for (const touch of [(db) => db.todos.set('m1', { gmailMessageId: 'm1', status: 'done' }), (db) => db.states.set('1:m1', { k: { status: 'dismissed', details: {} } })]) {
  const first = handler({ mail: meeting, todo: undefined, thread: reply, version: 'content-old' });
  await analyse(first); touch(first.db);
  const later = handler({ mail: meeting, todo: meetingTodo, thread: reply, db: first.db });
  const kept = await analyse(later);
  assert.equal(later.generations(), 0); assert.equal(kept.stored, true); assert.equal(first.db.versions.get('1:m1'), 'content-old');
 }
}));

test('a redo that cannot be done keeps the earlier analysis; a temporary AI failure is still retried', at('2026-11-27T01:00:00Z', async () => {
 const seed = async () => { const old = handler({ mail: meeting, version: 'content-old' }); await analyse(old); return old.db; };
 // The AI refuses for good: the stored analysis is shown and stays due for another try.
 let db = await seed();
 const refused = await handler({ mail: meeting, db, geminiFailure: new GeminiError('refused', 502, 'empty_response') }).POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 assert.equal(refused.status, 200); assert.equal((await refused.json()).stored, true); assert.equal(db.versions.get('1:m1'), 'content-old');
 // Rate limited: the browser is told to ask again, exactly as for a first analysis.
 db = await seed();
 const limited = await handler({ mail: meeting, db, geminiFailure: new GeminiError('slow down', 429, 'rate_limited') }).POST(request(), { params: Promise.resolve({ id: 'm1' }) });
 assert.equal(limited.status, 429); assert.equal(limited.headers.get('retry-after'), '15');
 // Since moved to Trash: not analysed again, the stored analysis still shows.
 db = await seed();
 const trashed = handler({ mail: meeting, db, labels: ['TRASH'] });
 const kept = await analyse(trashed);
 assert.equal(kept.stored, true); assert.equal(trashed.generations(), 0);
 // Never analysed and in Trash: as before.
 assert.match((await analyse(handler({ mail: meeting, labels: ['TRASH'] }))).note, /not eligible/);
}));


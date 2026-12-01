/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const rules = import(pathToFileURL(resolve(__dirname, '../src/lib/calendar-suggestion.ts')).href);
const times = import(pathToFileURL(resolve(__dirname, '../src/lib/calendar-time.ts')).href);
const now = new Date('2026-11-14T00:00:00Z');
const sent = '2026-11-14T10:00:00+09:00';
const evidence = 'Your appointment is confirmed for November 20, 2026 at 2 PM KST.';
const candidate = { title: 'Appointment', kind: 'appointment', date: '2026-11-20', dateEvidence: 'November 20, 2026', startTime: '14:00', endTime: null, timeZone: 'Asia/Seoul', location: '', evidence, reason: 'Confirmed appointment', confirmed: true, personallyRelevant: true, status: 'confirmed', relevance: 'required' };

test('extracts a grounded appointment without inventing an end time', async () => {
  const { validateSuggestions } = await rules;
  const result = validateSuggestions({ candidates: [candidate] }, evidence, sent, now);
  assert.equal(result.length, 1); assert.equal(result[0].startTime, '14:00'); assert.equal(result[0].endTime, null); assert.equal(result[0].timeZone, 'Asia/Seoul');
});

for (const [name, change, source] of [
  ['invented quote', { evidence: 'A fabricated appointment on November 20, 2026.' }, evidence],
  ['incorrect date', { date: '2026-11-21' }, evidence],
  ['invalid date', { date: '2026-02-30', dateEvidence: 'February 30, 2026', evidence: 'Confirmed appointment on February 30, 2026.' }, 'Confirmed appointment on February 30, 2026.'],
  ['tentative plan', { confirmed: false }, evidence],
  ['irrelevant event', { personallyRelevant: false }, evidence],
  ['cancelled commitment', { status: 'cancelled' }, `${evidence} The appointment was cancelled.`],
  ['optional promotion', { relevance: 'optional' }, `${evidence} Flash sale!`],
  ['numeric date the model read as day/month', { date: '2026-12-11', dateEvidence: '11/12/2026', evidence: 'Confirmed appointment on 11/12/2026.' }, 'Confirmed appointment on 11/12/2026.'],
  ['weekday normalized to the wrong week', { date: '2026-11-27', dateEvidence: 'next Friday', evidence: 'Confirmed appointment next Friday at 2 PM.' }, 'Confirmed appointment next Friday at 2 PM.'],
  ['relative date normalized to the wrong day', { dateEvidence: 'tomorrow', evidence: 'Confirmed appointment tomorrow at 2 PM.' }, 'Confirmed appointment tomorrow at 2 PM.'],
]) test(`withholds ${name}`, async () => {
  const { validateSuggestions } = await rules;
  assert.equal(validateSuggestions({ candidates: [{ ...candidate, ...change }] }, source, sent, now).length, 0);
});

test('does not prefill unsupported times, zones, or locations', async () => {
  const { validateSuggestions } = await rules;
  const result = validateSuggestions({ candidates: [{ ...candidate, startTime: '15:00', endTime: '16:00', timeZone: 'America/New_York', location: 'Invented room' }] }, evidence, sent, now)[0];
  assert.equal(result.startTime, null); assert.equal(result.endTime, null); assert.equal(result.timeZone, null); assert.equal(result.location, '');
});

test('removes quoted reply history and ignores past events', async () => {
  const { latestEmailText, validateSuggestions } = await rules;
  assert.equal(latestEmailText('Thanks!\nOn Friday, Alex wrote:\n' + evidence), 'Thanks!');
  assert.equal(validateSuggestions({ candidates: [candidate] }, evidence, sent, new Date('2027-01-01')).length, 0);
});

test('resolves explicit time zones and rejects DST gaps and ambiguous times', async () => {
  const { calendarInstant } = await times;
  assert.equal(calendarInstant('2026-11-20T14:00', 'Asia/Seoul'), '2026-11-20T05:00:00.000Z');
  assert.throws(() => calendarInstant('2026-03-08T02:30', 'America/New_York'), /does not exist/);
  assert.throws(() => calendarInstant('2026-11-01T01:30', 'America/New_York'), /ambiguous/);
});

for (const [phrase, expected] of [
 ['2026.11.20(금)', '2026-11-20'], ['2026/11/20', '2026-11-20'],
 ['2026년 11월 20일', '2026-11-20'], ['11월 20일', '2026-11-20'],
 ['20 November 2026', '2026-11-20'], ['November 20, 2026', '2026-11-20'],
 ['20/11/2026', '2026-11-20'], ['11/20/2026', '2026-11-20'],
 ['내일', '2026-11-15'], ['tomorrow', '2026-11-15'], ['in 3 days', '2026-11-17'],
 ['2026.02.30', null],
 // Month/day when nothing says otherwise; a weekday beside the date settles it.
 ['03/04/2027', '2027-03-04'], ['12/2', '2026-12-02'], ['this Wednesday (12/2), 12:30 PM', '2026-12-02'], ['12/2(수)', '2026-12-02'], ['2/12 (Wed)', '2026-12-02'], ['1/5', '2027-01-05'],
]) test(`date grounding: ${phrase}`, async () => {
  const { resolveEmailDate } = await rules;
  assert.equal(resolveEmailDate(phrase, sent, 'Asia/Seoul').date, expected);
});
// Weekdays with no written date, counted from the day the email was sent. `sent` is Saturday
// 14 November 2026: its week is Mon 9 to Sun 15, next week Mon 16 to Sun 22.
for (const [phrase, expected] of [
 ['다음주 월요일날', '2026-11-16'], ['다음 주 금요일', '2026-11-20'], ['차주 수요일', '2026-11-18'], ['이번 주 일요일', '2026-11-15'], ['이번주 수요일', '2026-11-11'],
 ['다다음 주 화요일', '2026-11-24'], ['오는 토요일', '2026-11-21'], ['토요일', '2026-11-14'], ['금요일까지', '2026-11-20'], ['다음 금요일', '2026-11-20'],
 ['next Monday', '2026-11-16'], ['next Friday', '2026-11-20'], ['Monday next week', '2026-11-16'], ['next week on Tuesday', '2026-11-17'], ['Sunday of this week', '2026-11-15'],
 ['the week after next on Thursday', '2026-11-26'], ['this Friday', '2026-11-20'], ['on Friday', '2026-11-20'], ['this coming Saturday', '2026-11-21'], ['next Wed', '2026-11-18'],
 // Not one future day: past, repeating, several days, a week counted from something else, or no weekday at all.
 ['지난 금요일', null], ['지난주 금요일', null], ['매주 월요일', null], ['금요일마다', null], ['월요일이나 화요일', null], ['첫째 주 월요일', null], ['그 다음 주 월요일', null], ['다음 주에', null],
 ['last Friday', null], ['every Monday', null], ['Mondays', null], ['Monday or Tuesday', null], ['the following Monday', null], ['next week', null], ['by Fri', null],
 // A written date beside the weekday is what counts.
 ['Friday, November 27', '2026-11-27'], ['tomorrow (Sunday)', '2026-11-15'],
]) test(`weekday grounding: ${phrase}`, async () => {
  const { resolveEmailDate } = await rules;
  assert.equal(resolveEmailDate(phrase, sent, 'Asia/Seoul').date, expected);
});
test('weekdays follow Monday-to-Sunday weeks from the email date, and say when "next" was a judgement call', async () => {
  const { resolveEmailDate, weekTable } = await rules;
  // Sent Monday 30 November 2026, 03:03 in Seoul (still Sunday in UTC).
  const monday = '2026-11-29T18:03:00Z';
  assert.deepEqual(weekTable(monday, 'Asia/Seoul'), {
    emailDay: 'Mon 2026-11-30',
    thisWeek: 'Mon 2026-11-30, Tue 2026-12-01, Wed 2026-12-02, Thu 2026-12-03, Fri 2026-12-04, Sat 2026-12-05, Sun 2026-12-06',
    nextWeek: 'Mon 2026-12-07, Tue 2026-12-08, Wed 2026-12-09, Thu 2026-12-10, Fri 2026-12-11, Sat 2026-12-12, Sun 2026-12-13',
    weekAfterNext: 'Mon 2026-12-14, Tue 2026-12-15, Wed 2026-12-16, Thu 2026-12-17, Fri 2026-12-18, Sat 2026-12-19, Sun 2026-12-20',
  });
  assert.equal(weekTable('not a date', 'Asia/Seoul'), null);
  assert.equal(resolveEmailDate('다음주 월요일날', monday, 'Asia/Seoul').date, '2026-12-07');
  assert.equal(resolveEmailDate('next Monday', monday, 'Asia/Seoul').date, '2026-12-07');
  // "next Friday" on a Monday: read as Friday of next week, with a warning that a nearer Friday exists.
  const friday = resolveEmailDate('next Friday', monday, 'Asia/Seoul');
  assert.equal(friday.date, '2026-12-11'); assert.ok(friday.warnings.some((warning) => /next week/.test(warning)));
  assert.ok(!resolveEmailDate('다음 주 금요일', monday, 'Asia/Seoul').warnings.some((warning) => /nearest/.test(warning)));
  // Across the year end.
  assert.equal(resolveEmailDate('다음 주 금요일', '2026-12-27T03:00:00Z', 'Asia/Seoul').date, '2027-01-01');
  // "12/2" alone is read as month/day and says so; with its weekday there is nothing to confirm.
  assert.ok(resolveEmailDate('12/2', monday, 'Asia/Seoul').warnings.some((warning) => /month\/day/.test(warning)));
  assert.ok(!resolveEmailDate('Wednesday (12/2)', monday, 'Asia/Seoul').warnings.some((warning) => /month\/day/.test(warning)));
});
test('an appointment named only by weekday becomes a suggestion when the date matches the email week', async () => {
  const { validateSuggestions } = await rules;
  const source = '교수님 면담은 다음 주 월요일 오후 2시에 진행합니다.';
  const event = { ...candidate, date: '2026-11-16', dateEvidence: '다음 주 월요일', startTime: '14:00', timeEvidence: '오후 2시', timeZone: null, evidence: source };
  const result = validateSuggestions({ candidates: [event] }, source, sent, now, 'Asia/Seoul');
  assert.equal(result.length, 1); assert.equal(result[0].date, '2026-11-16'); assert.equal(result[0].startTime, '14:00');
  assert.ok(result[0].warnings.some((warning) => /Weekday resolved/.test(warning)));
  assert.equal(validateSuggestions({ candidates: [{ ...event, date: '2026-11-23' }] }, source, sent, now, 'Asia/Seoul').length, 0);
});
for (const [phrase, expected] of [
 ['오전 8시50분', '08:50'], ['오후 2시 반', '14:30'], ['오후 12시', '12:00'],
 ['오전 12시', '00:00'], ['2:30 PM', '14:30'], ['14:30', '14:30'],
]) test(`time grounding: ${phrase}`, async () => {
  const { supportedEmailTime } = await rules;
  assert.equal(supportedEmailTime(expected, phrase), true);
});
test('independent evidence for date, start, arrival and documents survives promotional/cancellation boilerplate', async () => {
 const { validateSuggestions } = await rules;
 const source = 'Your mandatory safety assessment is confirmed. Date: 2026.11.20. Start: 오전 8시50분. Check in by 8:40. Bring photo ID. Cancellation policy: fees apply. Newsletter preferences below.';
 const result = validateSuggestions({ candidates: [{ ...candidate, dateEvidence: '2026.11.20', evidence: 'Your mandatory safety assessment is confirmed.', startTime: '08:50', timeEvidence: '오전 8시50분', timeZone: null, notes: [{ text: 'Arrive by 8:40', evidence: 'Check in by 8:40.' }, { text: 'Bring photo ID', evidence: 'Bring photo ID.' }] }] }, source, sent, now);
 assert.equal(result.length, 1); assert.equal(result[0].startTime, '08:50'); assert.equal(result[0].notes.length, 2);
});
test('relative dates use message date in the reference zone, not analysis date', async () => {
 const { resolveEmailDate } = await rules;
 assert.equal(resolveEmailDate('tomorrow', '2026-11-14T23:30:00Z', 'Asia/Seoul').date, '2026-11-16');
 assert.equal(resolveEmailDate('January 3', '2026-12-30T09:00:00Z', 'UTC').date, '2027-01-03');
});

test('keeps existing keys and separates suggestions that share a date, time and kind', async () => {
  const { candidateKeys } = await rules;
  const one = { date: '2026-11-20', startTime: '14:00', kind: 'appointment', title: 'Appointment' };
  assert.deepEqual(candidateKeys([one]), ['2026-11-20:14:00:appointment']);
  const keys = candidateKeys([{ date: '2026-11-20', startTime: null, kind: 'deadline', title: 'Essay  due' }, { date: '2026-11-20', startTime: null, kind: 'deadline', title: 'Form due' }, one]);
  assert.deepEqual(keys, ['2026-11-20::deadline:essay due', '2026-11-20::deadline:form due', '2026-11-20:14:00:appointment']);
});

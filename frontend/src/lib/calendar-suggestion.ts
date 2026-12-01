export type CalendarSuggestion = {
  title: string; kind: "appointment" | "deadline"; date: string;
  startTime: string | null; endTime: string | null; timeZone: string | null;
  location: string; evidence: string; reason: string;
  supportingEvidence?: string[]; warnings?: string[]; notes?: string[];
};

/**
 * Stable per-message keys used for the saved/dismissed state and the Google event ID.
 * The base key stays `date:startTime:kind` so existing saved events keep their IDs;
 * the title is appended only when two suggestions in one email would otherwise collide
 * (for example two untimed deadlines on the same day).
 */
export function candidateKeys(candidates: Pick<CalendarSuggestion, "date" | "startTime" | "kind" | "title">[]): string[] {
  const base = candidates.map((candidate) => `${candidate.date}:${candidate.startTime ?? ""}:${candidate.kind}`);
  return base.map((key, index) => base.indexOf(key) === base.lastIndexOf(key) ? key
    : `${key}:${candidates[index].title.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase()}`);
}

export function grounded(quote: unknown, source: string): quote is string {
  const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim();
  return typeof quote === "string" && normalize(quote).length >= 2 && normalize(source).includes(normalize(quote));
}

export const candidateProperties = {
  title: { type: "string" }, kind: { type: "string", enum: ["appointment", "deadline"] },
  date: { type: "string" }, dateEvidence: { type: "string" },
  startTime: { type: ["string", "null"] }, timeEvidence: { type: "string" },
  endTime: { type: ["string", "null"] }, endTimeEvidence: { type: "string" },
  timeZone: { type: ["string", "null"] }, timeZoneEvidence: { type: "string" },
  location: { type: "string" }, locationEvidence: { type: "string" },
  evidence: { type: "string" }, reason: { type: "string" },
  confirmed: { type: "boolean" }, personallyRelevant: { type: "boolean" },
  relevance: { type: "string", enum: ["required", "optional", "unrelated", "unclear"] },
  status: { type: "string", enum: ["confirmed", "tentative", "cancelled", "changed"] },
  notes: { type: "array", items: { type: "object", properties: { text: { type: "string" }, evidence: { type: "string" } }, required: ["text", "evidence"] } },
};
export const candidateSchema = { type: "object", properties: candidateProperties, required: Object.keys(candidateProperties), additionalProperties: false };
export const suggestionSchema = { type: "object", properties: { candidates: { type: "array", items: candidateSchema } }, required: ["candidates"], additionalProperties: false };

// Retain forwarded material when the new message consists of a forwarding note;
// quoted history is context only and must never override the latest instructions.
export function latestEmailText(text: string) {
  return text.split(/\n(?:On .{0,250}wrote:|[-_]{3,}\s*Original Message|보낸 사람:)/i)[0]
    .split("\n").filter((line) => !/^\s*>/.test(line)).join("\n").slice(0, 40000);
}

export function validDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const dateString = (year: number, month: number, day: number) => `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

// Weekdays, in English and Korean. A week runs Monday (0) to Sunday (6), so "next week" and
// "다음 주" mean the same seven days in both languages.
const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const KOREAN_WEEKDAYS = "월화수목금토일";
const addDays = (day: string, count: number) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + count); return date.toISOString().slice(0, 10); };
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

/** The calendar day an email was sent, in the reader's time zone (UTC when none is given), or null for an unreadable date. */
export function emailDay(sentAt: string, referenceZone?: string): string | null {
  const reference = new Date(sentAt);
  if (!Number.isFinite(reference.getTime())) return null;
  if (!referenceZone) return reference.toISOString().slice(0, 10);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: referenceZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(reference).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * The email's own week and the two after it, each day with its date ("Mon 2026-11-30"). Given
 * to the model so it looks a weekday up instead of calculating it; resolveEmailDate below
 * follows the same Monday-to-Sunday weeks.
 */
export function weekTable(sentAt: string, referenceZone?: string) {
  const day = emailDay(sentAt, referenceZone);
  if (!day) return null;
  const monday = addDays(day, -weekdayOf(day));
  const week = (index: number) => WEEKDAYS.map((name, offset) => `${name[0].toUpperCase()}${name.slice(1)} ${addDays(monday, index * 7 + offset)}`).join(", ");
  return { emailDay: `${WEEKDAYS[weekdayOf(day)][0].toUpperCase()}${WEEKDAYS[weekdayOf(day)].slice(1)} ${day}`, thisWeek: week(0), nextWeek: week(1), weekAfterNext: week(2) };
}

type WeekdayMention = { day: number; before: string; after: string; korean: boolean; /** Spelled out ("Monday", "월요일"), not "Mon" or "(월)". */ full: boolean };
function weekdayMentions(text: string): WeekdayMention[] {
  const mentions: WeekdayMention[] = [];
  const add = (match: RegExpMatchArray, day: number, korean: boolean, full: boolean) => mentions.push({ day, korean, full, before: text.slice(0, match.index).trimEnd().toLowerCase(), after: text.slice(match.index! + match[0].length).toLowerCase() });
  for (const match of text.matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)(day|sday|nesday|rsday|urday|s|r|rs)?\b/gi)) {
    const name = match[0].toLowerCase();
    const full = name.endsWith("day");
    // Short forms count only when capitalised ("Sat", "Wed"); "sat", "sun" and "wed" are ordinary words too.
    if (!full && (!["mon", "tue", "tues", "wed", "thu", "thur", "thurs", "fri", "sat", "sun"].includes(name) || match[0][0] !== match[0][0].toUpperCase())) continue;
    add(match, WEEKDAYS.indexOf(name.slice(0, 3)), false, full);
  }
  for (const match of text.matchAll(/([월화수목금토일])(?:요일|욜)/g)) add(match, KOREAN_WEEKDAYS.indexOf(match[1]), true, true);
  for (const match of text.matchAll(/\(\s*([월화수목금토일])\s*\)/g)) add(match, KOREAN_WEEKDAYS.indexOf(match[1]), true, false);
  return mentions;
}
/** The one weekday a phrase names, or null when it names none or several different ones. */
function singleWeekday(text: string) {
  const days = new Set(weekdayMentions(text).map((mention) => mention.day));
  return days.size === 1 ? [...days][0] : null;
}

/**
 * A weekday with no written date ("next Monday", "this Friday", "다음 주 월요일", "오는 금요일"),
 * counted from the day the email was sent. Null when the phrase names several days, a past or
 * repeating one ("last", "지난", "every", "매주"), or a week this does not know ("첫째 주").
 * `assumed` marks "next Friday" / "다음 금요일" read as the Friday of next week although a
 * nearer Friday exists.
 */
function resolveWeekday(text: string, referenceDay: string): { date: string; assumed: boolean } | null {
  const mentions = weekdayMentions(text);
  if (mentions.length === 0 || new Set(mentions.map((mention) => mention.day)).size !== 1) return null;
  if (/\b(?:every|each|weekly|last|previous|following)\b/i.test(text) || /매주|격주|마다|지난|저번|그\s*다음/.test(text)) return null;
  const today = weekdayOf(referenceDay), monday = addDays(referenceDay, -today), day = mentions[0].day;
  const inWeek = (index: number) => addDays(monday, index * 7 + day);
  const ahead = (strictly: boolean) => addDays(referenceDay, ((day - today + 7) % 7) || (strictly ? 7 : 0));
  const dates = new Set<string>();
  let assumed = false, bare = false;
  for (const { before, after, korean, full } of mentions) {
    if (korean) {
      if (/(?:다다음|다담)\s*주(?:의)?$/.test(before)) dates.add(inWeek(2));
      else if (/(?:^|[^가-힣])(?:다음\s*주|담주|차주|내주)(?:의)?$/.test(before)) dates.add(inWeek(1));
      else if (/(?:^|[^가-힣])(?:이번\s*주|금주)(?:의)?$/.test(before)) dates.add(inWeek(0));
      else if (/주(?:의|에)?$/.test(before)) return null;
      else if (/(?:^|[^가-힣])다음$/.test(before)) { dates.add(inWeek(1)); assumed ||= inWeek(1) !== ahead(true); }
      else if (/오는$/.test(before)) dates.add(ahead(true));
      else if (/(?:^|[^가-힣])이번$/.test(before) || full) bare = true;
    } else if (/\bweek\s+after\s+next(?:\s+on)?$/.test(before) || /^,?\s*(?:of\s+)?(?:the\s+)?week\s+after\s+next\b/.test(after)) dates.add(inWeek(2));
    else if (/^\s+after\s+next\b/.test(after)) return null;
    else if (/\bnext\s+week(?:\s+on|,)?$/.test(before) || /^,?\s*(?:of\s+)?next\s+week\b/.test(after)) dates.add(inWeek(1));
    else if (/\bthis\s+week(?:\s+on|,)?$/.test(before) || /^,?\s*(?:of\s+)?this\s+week\b/.test(after)) dates.add(inWeek(0));
    else if (/\bnext$/.test(before)) { dates.add(inWeek(1)); assumed ||= inWeek(1) !== ahead(true); }
    else if (/\b(?:coming|upcoming)$/.test(before)) dates.add(ahead(true));
    else if (/\bthis$/.test(before) || full) bare = true;
  }
  if (dates.size > 1) return null;
  if (dates.size === 1) return { date: [...dates][0], assumed };
  return bare ? { date: ahead(false), assumed: false } : null;
}

export function resolveEmailDate(phrase: string, sentAt: string, referenceZone?: string): { date: string | null; warnings: string[] } {
  const text = phrase.normalize("NFKC").trim();
  const referenceDay = emailDay(sentAt, referenceZone);
  if (!referenceDay) return { date: null, warnings: ["The email's reference date could not be established."] };
  const year = Number(referenceDay.slice(0, 4));
  const warnings: string[] = [];
  if (/\b\d{1,2}[/.]\d{1,2}[/.]\d{2}\b/.test(text)) return { date: null, warnings: ["A two-digit year needs manual confirmation."] };
  let date: string | null = null;
  let inferredYear = false;
  let match = text.match(/\b(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})(?!\d)/);
  if (match) date = dateString(+match[1], +match[2], +match[3]);
  if (!date && (match = text.match(/(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일?/))) {
    date = dateString(+(match[1] || year), +match[2], +match[3]); inferredYear = !match[1];
  }
  if (!date) {
    const monthPattern = '(Jan\\w*|Feb\\w*|Mar\\w*|Apr\\w*|May|Jun\\w*|Jul\\w*|Aug\\w*|Sep\\w*|Oct\\w*|Nov\\w*|Dec\\w*)';
    match = text.match(new RegExp(`\\b${monthPattern}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'));
    if (match) { date = dateString(+(match[3] || year), months.indexOf(match[1].slice(0, 3).toLowerCase()) + 1, +match[2]); inferredYear = !match[3]; }
    if (!date) {
      match = text.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${monthPattern}(?:,?\\s+(\\d{4}))?\\b`, 'i'));
      if (match) { date = dateString(+(match[3] || year), months.indexOf(match[2].slice(0, 3).toLowerCase()) + 1, +match[1]); inferredYear = !match[3]; }
    }
  }
  if (!date && (match = text.match(/\b(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?\b/))) {
    const first = +match[1], second = +match[2];
    // With no year written, a date more than 180 days back belongs to next year (as below).
    const reading = (month: number, day: number) => {
      const value = dateString(+(match![3] || year), month, day);
      return !match![3] && validDate(value) && Date.parse(referenceDay) - Date.parse(value) > 180 * 86400000 ? dateString(year + 1, month, day) : value;
    };
    const monthFirst = reading(first, second);
    if (first > 12) date = reading(second, first);
    else if (second > 12 || first === second) date = monthFirst;
    else {
      // "12/2" can be December 2 or 2 December. A weekday written with it settles it when
      // only one reading falls on that day; otherwise it is read as month/day.
      const weekday = singleWeekday(text);
      const fitting = weekday === null ? [] : [monthFirst, reading(second, first)].filter((value) => validDate(value) && weekdayOf(value) === weekday);
      date = fitting.length === 1 ? fitting[0] : monthFirst;
      if (fitting.length !== 1) warnings.push("Numeric date read as month/day; please confirm.");
    }
    inferredYear = !match[3];
  }
  if (!date) {
    const relative = /\bday after tomorrow\b|모레/i.test(text) ? 2 : /\btomorrow\b|내일/i.test(text) ? 1 : /\btoday\b|오늘/i.test(text) ? 0 : null;
    const inDays = text.match(/\bin\s+(\d{1,2})\s+days?\b|(\d{1,2})일\s*후/i);
    const offset = relative ?? (inDays ? Number(inDays[1] ?? inDays[2]) : null);
    if (offset !== null) {
      const resolved = new Date(`${referenceDay}T00:00:00Z`); resolved.setUTCDate(resolved.getUTCDate() + offset);
      date = resolved.toISOString().slice(0, 10);
      warnings.push(`Relative date resolved from the email date (${referenceDay}, ${referenceZone ?? "UTC"}); please confirm.`);
    }
  }
  if (!date) {
    const weekday = resolveWeekday(text, referenceDay);
    if (weekday) {
      date = weekday.date;
      warnings.push(`Weekday resolved from the email date (${referenceDay}, ${referenceZone ?? "UTC"}); please confirm.`);
      if (weekday.assumed) warnings.push("'Next' was read as next week (Monday to Sunday), not the nearest such day.");
    }
  }
  if (date && inferredYear) {
    if (validDate(date) && Date.parse(referenceDay) - Date.parse(date) > 180 * 86400000) date = dateString(year + 1, Number(date.slice(5, 7)), Number(date.slice(8, 10)));
    warnings.push("Year inferred from the email date; please confirm.");
  }
  return { date: date && validDate(date) ? date : null, warnings: date ? warnings : ["The date needs manual clarification."] };
}

export function supportedEmailTime(time: unknown, evidence: string): time is string {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return false;
  const text = evidence.normalize("NFKC");
  const [hour, minute] = time.split(":").map(Number);
  if (hour === 12 && minute === 0 && /\bnoon\b|정오/i.test(text)) return true;
  if (hour === 0 && minute === 0 && /\bmidnight\b|자정/i.test(text)) return true;
  for (const match of text.matchAll(/(오전|오후)\s*(\d{1,2})(?:\s*시\s*(?:(\d{1,2})\s*분|(반))?|:(\d{2}))/g)) {
    const h = (+match[2] % 12) + (match[1] === "오후" ? 12 : 0);
    if (+match[2] <= 12 && h === hour && Number(match[3] ?? (match[4] ? 30 : match[5] ?? 0)) === minute) return true;
  }
  for (const match of text.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/gi)) {
    if (+match[1] <= 12 && (+match[1] % 12) + (/^p/i.test(match[3]) ? 12 : 0) === hour && Number(match[2] ?? 0) === minute) return true;
  }
  // Bare 1–12 o'clock lacks AM/PM; do not silently select one half of the day.
  if (hour > 12 || hour === 0 || !/\b(am|pm|a\.m|p\.m)\b|오전|오후/i.test(text)) {
    for (const match of text.matchAll(/(?:^|[^\d])(\d{1,2}):(\d{2})(?!\d)/g)) {
      if (+match[1] === hour && +match[2] === minute && (+match[1] > 12 || +match[1] === 0 || /^0\d$/.test(match[1]))) return true;
    }
  }
  // Korean 24-hour notation: 14시 30분. Values 1–12 still need an explicit meridiem.
  return [...text.matchAll(/(\d{1,2})\s*시\s*(?:(\d{1,2})\s*분)?/g)].some((match) => +match[1] > 12 && +match[1] === hour && Number(match[2] ?? 0) === minute);
}

export function validateSuggestions(input: unknown, source: string, sentAt: string, now = new Date(), referenceZone?: string): CalendarSuggestion[] {
  if (!input || typeof input !== "object" || !Array.isArray((input as { candidates?: unknown }).candidates)) throw new Error("Invalid calendar analysis response.");
  const result: CalendarSuggestion[] = [];
  for (const value of (input as { candidates: unknown[] }).candidates.slice(0, 5)) {
    if (!value || typeof value !== "object") continue;
    const item = value as Record<string, unknown>;
    if (item.confirmed !== true || item.personallyRelevant !== true || !["appointment", "deadline"].includes(String(item.kind))) continue;
    if (item.relevance !== "required" || item.status !== "confirmed") continue;
    if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 200 || !grounded(item.evidence, source) || item.evidence.length > 1600 || !grounded(item.dateEvidence, source)) continue;
    const resolved = resolveEmailDate(item.dateEvidence, sentAt, referenceZone);
    if (!resolved.date || resolved.date !== item.date) continue;
    const timestamp = Date.parse(resolved.date);
    // Keep today's early appointments visible with a warning, rather than silently
    // dropping the entire message because the reader opened it later that day.
    if (timestamp < now.getTime() - 36 * 3600000 || timestamp > now.getTime() + 2 * 366 * 86400000) continue;
    const warnings = [...resolved.warnings];
    const timeEvidence = grounded(item.timeEvidence, source) ? item.timeEvidence : item.evidence;
    const endEvidence = grounded(item.endTimeEvidence, source) ? item.endTimeEvidence : item.evidence;
    const startTime = supportedEmailTime(item.startTime, timeEvidence) ? item.startTime : null;
    const endTime = supportedEmailTime(item.endTime, endEvidence) && startTime && item.endTime > startTime ? item.endTime : null;
    if (!startTime) warnings.push(item.kind === "deadline" ? "No exact deadline time was established." : "Start time needs confirmation.");
    if (!endTime && item.kind === "appointment") warnings.push("End time is not specified; no duration has been assumed.");
    if (timestamp < Date.parse(now.toISOString().slice(0, 10))) warnings.push("This date may already have passed. Check before saving.");
    else if (resolved.date === now.toISOString().slice(0, 10) && startTime) warnings.push("Check whether this start time has already passed today.");
    let timeZone: string | null = null;
    const zoneEvidence = grounded(item.timeZoneEvidence, source) ? item.timeZoneEvidence : item.evidence;
    if (typeof item.timeZone === "string") {
      const aliases: Record<string, string> = { KST: "Asia/Seoul", UTC: "UTC", GMT: "UTC", JST: "Asia/Tokyo", 한국시간: "Asia/Seoul", 한국표준시: "Asia/Seoul" };
      const verified = zoneEvidence.includes(item.timeZone) || Object.entries(aliases).some(([name, zone]) => zone === item.timeZone && zoneEvidence.includes(name));
      try { if (verified) { new Intl.DateTimeFormat("en", { timeZone: item.timeZone }); timeZone = item.timeZone; } } catch { /* Review required. */ }
    }
    if (!timeZone) warnings.push("Time zone is not stated. Choose it explicitly before saving.");
    const supportingEvidence = [item.dateEvidence, timeEvidence, endEvidence, zoneEvidence].filter((quote, index, all) => quote && quote !== item.evidence && all.indexOf(quote) === index);
    const notes = Array.isArray(item.notes) ? item.notes.filter((note) => note && typeof note === "object" && grounded(note.evidence, source) && typeof note.text === "string").slice(0, 6).map((note) => `${note.text.slice(0, 300)} — ${note.evidence.slice(0, 500)}`) : [];
    const location = typeof item.location === "string" && item.location.length <= 500 && grounded(item.locationEvidence, source) && item.locationEvidence.includes(item.location) ? item.location : "";
    if (result.some((prior) => prior.date === item.date && prior.startTime === startTime && prior.title === item.title)) continue;
    result.push({ title: item.title.trim(), kind: item.kind as CalendarSuggestion["kind"], date: resolved.date, startTime, endTime, timeZone, location, evidence: item.evidence, supportingEvidence, warnings, notes, reason: typeof item.reason === "string" ? item.reason.slice(0, 300) : "A dated commitment was found in this message." });
  }
  return result;
}

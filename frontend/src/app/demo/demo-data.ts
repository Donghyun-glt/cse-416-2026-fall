// Sample mailbox for the /demo page. Everything here is made up: people use example.edu
// addresses, attachments are generated in the browser, and dates are placed around the
// day the demo is opened so the Daily Briefing, Summary and Calendar always have content.
import type { GmailAttachment } from "@/lib/gmail-message";
import type { Priority } from "@/lib/mail-priority";
import type { CalendarSuggestion } from "@/lib/calendar-suggestion";

export const DEMO_USER = { name: "Alex Lee", email: "alex.lee@example.edu" };
export const ME = `${DEMO_USER.name} <${DEMO_USER.email}>`;

export type Mailbox = "inbox" | "sent" | "draft" | "spam" | "trash";

/** What the (pretend) AI analysis says about a message, decided up front for the demo. */
export type DemoAnalysis = {
  /** Step 2's label; the list starts with step 1's keyword label and moves when this arrives. */
  priority: Priority;
  importance: "high" | "normal" | "low";
  relevance: "recipient_action" | "recipient_info" | "optional" | "unrelated" | "unclear";
  summary: string;
  reason: string;
  candidates: CalendarSuggestion[];
  todo?: { task: string; dueDate: string | null; dueIsEvent?: boolean; reasons: string[]; confirmAudience: boolean; audience?: string };
  /** What "Write with AI" / the suggested reply answers, in one sentence. */
  replyCore?: string;
};

export type DemoMessage = {
  id: string;
  box: Mailbox;
  from: string;
  to: string;
  cc: string;
  subject: string;
  text: string;
  receivedAt: number;
  unread: boolean;
  starred: boolean;
  unsubscribeUrl: string;
  attachments: GmailAttachment[];
  analysis?: DemoAnalysis;
  /** For a draft that answers another message. */
  replyTo?: string;
};

// ---------------------------------------------------------------- dates around today

const DAY = 86_400_000;
function startOfDay(offset = 0) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset).getTime();
}
/** YYYY-MM-DD of today + offset (device time). */
export function dayKey(offset = 0) {
  const date = new Date(startOfDay(offset));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
const weekday = (offset: number) => new Date(startOfDay(offset)).toLocaleDateString("en-US", { weekday: "long" });
const monthDay = (offset: number) => new Date(startOfDay(offset)).toLocaleDateString("en-US", { month: "long", day: "numeric" });
/** Today's mail arrives "minutes ago", but never before midnight, so it stays in today's briefing. */
function today(minutesAgo: number, order: number) {
  const now = Date.now();
  return Math.max(now - minutesAgo * 60_000, startOfDay() + (order + 1) * 60_000);
}
const daysAgo = (days: number, hour: number, minute = 0) => startOfDay(-days) + (hour * 60 + minute) * 60_000;

// ---------------------------------------------------------------- generated attachments

function pdfDataUrl(title: string, lines: string[]) {
  const escape = (value: string) => value.replace(/[\\()]/g, (char) => `\\${char}`);
  const text = [`BT /F1 20 Tf 72 720 Td (${escape(title)}) Tj ET`, ...lines.map((line, index) => `BT /F1 12 Tf 72 ${684 - index * 20} Td (${escape(line)}) Tj ET`)].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return { url: `data:application/pdf;base64,${btoa(body)}`, size: body.length };
}

function wireframePng() {
  const canvas = document.createElement("canvas");
  canvas.width = 960; canvas.height = 600;
  const g = canvas.getContext("2d");
  if (!g) return { url: "", size: 0 };
  g.fillStyle = "#f6f5fb"; g.fillRect(0, 0, 960, 600);
  g.fillStyle = "#ffffff"; g.strokeStyle = "#c9b8ff"; g.lineWidth = 3;
  const box = (x: number, y: number, w: number, h: number) => { g.fillRect(x, y, w, h); g.strokeRect(x, y, w, h); };
  box(40, 40, 880, 70);
  [0, 1, 2, 3].forEach((i) => box(40 + i * 224, 140, 200, 110));
  [0, 1, 2].forEach((i) => box(40 + i * 296, 280, 272, 270));
  g.fillStyle = "#5944d8"; g.font = "bold 28px Arial"; g.fillText("Daily Briefing - wireframe v3", 64, 86);
  g.fillStyle = "#8a83a6"; g.font = "18px Arial";
  ["Urgent", "FYI", "Low"].forEach((label, i) => g.fillText(label, 64 + i * 296, 312));
  const url = canvas.toDataURL("image/png");
  return { url, size: Math.round((url.length - 22) * 0.75) };
}

function attachment(partId: string, filename: string, mimeType: string, file: { url: string; size: number }): GmailAttachment {
  return { partId, filename, mimeType, size: file.size, inline: false, previewUrl: file.url, downloadUrl: file.url };
}

// ---------------------------------------------------------------- the mailbox

const person = (name: string, email: string) => `${name} <${email}>`;

export function buildMailbox(): DemoMessage[] {
  const review = pdfDataUrl("Project milestone review", ["Bring the main user flows and the data design.", "Each team presents for 10 minutes, then 5 minutes of questions.", "Room: CS 120"]);
  const wireframe = wireframePng();
  const base = { cc: "", unsubscribeUrl: "", attachments: [] as GmailAttachment[], starred: false };

  return [
    // ----- today
    {
      ...base, id: "demo-hold", box: "inbox", from: person("Registrar", "no-reply@registrar.example.edu"), to: ME, unread: true, receivedAt: today(18, 0),
      subject: "Registration hold on your account",
      text: `A hold has been placed on your account. Clear it by ${weekday(2)} to register for spring classes.\n\nYou can review the hold on the student portal under Account > Holds.`,
      analysis: {
        priority: "urgent", importance: "high", relevance: "recipient_action",
        summary: `A hold blocks your spring registration; clear it by ${weekday(2)}.`,
        reason: "The registrar placed a hold that blocks registration and must be cleared soon.",
        candidates: [{ title: "Clear registration hold", kind: "deadline", date: dayKey(2), startTime: null, endTime: null, timeZone: null, location: "", evidence: `Clear it by ${weekday(2)} to register for spring classes.`, reason: "Deadline for clearing the hold" }],
        todo: { task: "Clear the registration hold.", dueDate: dayKey(2), reasons: ["task", "event"], confirmAudience: false },
      },
    },
    {
      ...base, id: "demo-review", box: "inbox", from: person("Professor Kim", "prof.kim@example.edu"), to: ME, unread: true, starred: true, receivedAt: today(42, 1),
      subject: "Project milestone review",
      text: `Hi Alex,\n\nPlease share your team prototype before our review on ${weekday(1)}, ${monthDay(1)} at 2:00 PM in CS 120. I would like to see the main flows and the data design.\n\nCould you confirm that your team can make it?\n\nBest,\nProfessor Kim`,
      attachments: [attachment("1", "Project-review-notes.pdf", "application/pdf", review)],
      analysis: {
        priority: "urgent", importance: "high", relevance: "recipient_action",
        summary: `Share the prototype before ${weekday(1)}'s 2 PM review in CS 120 and confirm attendance.`,
        reason: "The professor asks you to share the prototype and confirm attendance before a review tomorrow.",
        candidates: [{ title: "Project milestone review", kind: "appointment", date: dayKey(1), startTime: "14:00", endTime: null, timeZone: null, location: "CS 120", evidence: `before our review on ${weekday(1)}, ${monthDay(1)} at 2:00 PM in CS 120`, reason: "Review meeting with the professor", notes: ["Bring the main flows and the data design."] }],
        todo: { task: "Share the team prototype before the review.", dueDate: dayKey(1), reasons: ["task", "reply", "event"], confirmAudience: false },
        replyCore: `our team will share the prototype before ${weekday(1)} and we will be at the review at 2:00 PM in CS 120`,
      },
    },
    {
      ...base, id: "demo-wireframes", box: "inbox", from: person("Jordan Park", "jordan.park@example.edu"), to: ME, unread: true, receivedAt: today(65, 2),
      subject: "Updated wireframes for MailFlow",
      text: "Hey Alex,\n\nI updated the Daily Briefing wireframes. The three priority lanes now sit side by side, and each card shows the AI summary.\n\nCould you take a look and reply with feedback by tonight?\n\nThanks,\nJordan",
      attachments: [attachment("1", "briefing-wireframe-v3.png", "image/png", wireframe)],
      analysis: {
        priority: "urgent", importance: "high", relevance: "recipient_action",
        summary: "Jordan updated the Daily Briefing wireframes and wants your feedback tonight.",
        reason: "A teammate asks for your feedback on the new wireframes by tonight.",
        candidates: [],
        todo: { task: "Send feedback on the updated wireframes.", dueDate: dayKey(0), reasons: ["task", "reply"], confirmAudience: false },
        replyCore: "the side-by-side lanes look great, and I will send detailed comments on the card layout tonight",
      },
    },
    {
      ...base, id: "demo-internship", box: "inbox", from: person("Career Center", "careercenter@example.edu"), to: ME, unread: true, receivedAt: today(95, 3),
      subject: "Winter internship applications are open",
      text: `Hello students,\n\nApplications for the winter internship program close on ${monthDay(5)} at 5:00 PM. Submit your resume and a short statement through the career portal.\n\nCareer Center`,
      analysis: {
        priority: "fyi", importance: "normal", relevance: "optional",
        summary: `Winter internship applications close ${monthDay(5)} at 5 PM.`,
        reason: "An optional internship program with an application deadline.",
        candidates: [{ title: "Winter internship application deadline", kind: "deadline", date: dayKey(5), startTime: "17:00", endTime: null, timeZone: null, location: "", evidence: `close on ${monthDay(5)} at 5:00 PM`, reason: "Application deadline" }],
        todo: { task: "Submit the winter internship application.", dueDate: dayKey(5), reasons: ["task", "event"], confirmAudience: true, audience: "students applying for internships" },
      },
    },
    {
      ...base, id: "demo-symposium", box: "inbox", from: person("Computer Science Department", "cs-office@example.edu"), to: ME, unread: false, receivedAt: today(130, 4),
      subject: "Register for the AI Symposium",
      text: `Dear Computer Science students,\n\nThe department's AI Symposium takes place on ${weekday(6)}, ${monthDay(6)}, from 10:00 AM to 4:00 PM in the Building B auditorium. Please register in advance; seats are limited.\n\nComputer Science Department`,
      analysis: {
        priority: "fyi", importance: "normal", relevance: "optional",
        summary: `AI Symposium on ${monthDay(6)}, 10 AM to 4 PM in Building B; registration required.`,
        reason: "An optional department event that needs registration.",
        candidates: [{ title: "AI Symposium", kind: "appointment", date: dayKey(6), startTime: "10:00", endTime: "16:00", timeZone: null, location: "Building B auditorium", evidence: `on ${weekday(6)}, ${monthDay(6)}, from 10:00 AM to 4:00 PM in the Building B auditorium`, reason: "Department event" }],
        todo: { task: "Register in advance for the AI Symposium.", dueDate: dayKey(6), dueIsEvent: true, reasons: ["task", "event"], confirmAudience: true, audience: "Computer Science students" },
      },
    },
    {
      ...base, id: "demo-library", box: "inbox", from: person("Library Services", "library@example.edu"), to: ME, unread: false, receivedAt: today(170, 5),
      subject: "Extended library hours this week",
      text: "Hello,\n\nThe main library stays open until midnight this week. Study rooms can be reserved online.\n\nLibrary Services",
      analysis: { priority: "fyi", importance: "normal", relevance: "recipient_info", summary: "The main library is open until midnight this week.", reason: "Useful information, no action needed.", candidates: [] },
    },
    {
      ...base, id: "demo-dining", box: "inbox", from: person("Campus Dining", "newsletter@dining.example.edu"), to: ME, unread: false, receivedAt: today(210, 6), unsubscribeUrl: "https://dining.example.edu/unsubscribe",
      subject: "This week's dining specials",
      text: "Hi,\n\nTry this week's seasonal menu at every campus dining hall.\n\nCampus Dining\n\nUnsubscribe from this newsletter.",
      analysis: { priority: "low", importance: "low", relevance: "optional", summary: "Weekly dining menu newsletter.", reason: "A newsletter with no personal action.", candidates: [] },
    },
    {
      ...base, id: "demo-promo", box: "inbox", from: person("Study Tools", "deals@studytools.example.com"), to: ME, unread: true, receivedAt: today(250, 7), unsubscribeUrl: "https://studytools.example.com/unsubscribe",
      subject: "Cyber week: 50% off premium plans",
      text: "Limited offer: get 50% off premium plans this week only. Shop now.\n\nUnsubscribe",
      analysis: { priority: "low", importance: "low", relevance: "unrelated", summary: "A discount offer on premium study plans.", reason: "A promotion; nothing for you to do.", candidates: [] },
    },
    {
      ...base, id: "demo-build", box: "inbox", from: person("Build Bot", "notifications@ci.example.com"), to: ME, unread: false, receivedAt: today(300, 8),
      subject: "Build passed: mailflow / main",
      text: "All 267 checks passed on the main branch.\n\nYou are receiving this because you watch this repository.",
      analysis: { priority: "low", importance: "low", relevance: "recipient_info", summary: "The latest build on main passed.", reason: "An automated status notification.", candidates: [] },
    },

    // ----- earlier
    {
      ...base, id: "demo-slides", box: "inbox", from: person("Professor Kim", "prof.kim@example.edu"), to: ME, unread: false, receivedAt: daysAgo(1, 16, 20),
      subject: "Lecture slides for week 12",
      text: "Hi all,\n\nThe slides for this week's lecture are now on the course page.\n\nProfessor Kim",
      analysis: { priority: "fyi", importance: "normal", relevance: "recipient_info", summary: "Week 12 lecture slides are on the course page.", reason: "Course information, no action needed.", candidates: [], replyCore: "thank you for sharing the slides" },
    },
    {
      ...base, id: "demo-housing", box: "inbox", from: person("Housing Office", "housing@example.edu"), to: ME, unread: false, receivedAt: daysAgo(2, 11, 5),
      subject: "Room inspection next week",
      text: `Hello residents,\n\nRoom inspections take place on ${weekday(4)}, ${monthDay(4)}, between 10:00 AM and noon. You do not need to be present.\n\nHousing Office`,
      analysis: {
        priority: "fyi", importance: "normal", relevance: "recipient_info",
        summary: `Room inspection on ${monthDay(4)}, 10 AM to noon; you need not be present.`,
        reason: "An upcoming inspection in your residence.",
        candidates: [{ title: "Room inspection", kind: "appointment", date: dayKey(4), startTime: "10:00", endTime: "12:00", timeZone: null, location: "", evidence: `on ${weekday(4)}, ${monthDay(4)}, between 10:00 AM and noon`, reason: "Inspection window" }],
      },
    },
    {
      ...base, id: "demo-notes", box: "inbox", from: person("Jordan Park", "jordan.park@example.edu"), to: ME, unread: false, starred: true, receivedAt: daysAgo(3, 19, 40),
      subject: "Meeting notes: data design",
      text: "Hi Alex,\n\nHere are the notes from today's meeting:\n- Keep priority labels in their own table\n- Encrypt AI summaries before saving\n- Next meeting on Monday\n\nJordan",
      analysis: { priority: "fyi", importance: "normal", relevance: "recipient_info", summary: "Notes from the data design meeting; next meeting Monday.", reason: "Meeting notes for your team.", candidates: [], replyCore: "thanks for the notes, they match what I wrote down" },
    },
    {
      ...base, id: "demo-evaluation", box: "inbox", from: person("Academic Affairs", "no-reply@academics.example.edu"), to: ME, unread: false, receivedAt: daysAgo(6, 9, 0),
      subject: "Reminder: complete your course evaluations",
      text: `Course evaluations close on ${monthDay(8)}. Please complete one for each course you are taking this semester.`,
      analysis: {
        priority: "fyi", importance: "normal", relevance: "recipient_action",
        summary: `Course evaluations close ${monthDay(8)}.`,
        reason: "A school request with a deadline next week.",
        candidates: [],
        todo: { task: "Complete your course evaluations.", dueDate: dayKey(8), reasons: ["task"], confirmAudience: false },
      },
    },

    // ----- sent, drafts, spam, trash
    {
      ...base, id: "demo-sent-ta", box: "sent", from: ME, to: person("Sam Choi", "sam.choi@example.edu"), unread: false, receivedAt: daysAgo(1, 13, 10),
      subject: "Question about assignment 4", text: "Hi Sam,\n\nIs the second part of assignment 4 due with the first part, or a week later?\n\nThanks,\nAlex",
    },
    {
      ...base, id: "demo-sent-notes", box: "sent", from: ME, to: person("Jordan Park", "jordan.park@example.edu"), unread: false, receivedAt: daysAgo(3, 20, 5),
      subject: "Re: Meeting notes: data design", text: "Thanks Jordan! I'll draft the table layout before Monday.\n\nAlex",
    },
    {
      ...base, id: "demo-draft-budget", box: "draft", from: ME, to: person("Robin Yoon", "robin.yoon@example.edu"), unread: false, receivedAt: daysAgo(0, 0, 30),
      subject: "Club budget proposal", text: "Hi Robin,\n\nHere is a first version of next semester's budget proposal. The biggest change is",
    },
    {
      ...base, id: "demo-spam", box: "spam", from: person("Prize Center", "winner@lucky-prizes.example.net"), to: ME, unread: true, receivedAt: daysAgo(1, 3, 12),
      subject: "You won a $500 gift card!!!", text: "Click the link within 24 hours to claim your prize.",
    },
    {
      ...base, id: "demo-trash", box: "trash", from: person("Campus Dining", "newsletter@dining.example.edu"), to: ME, unread: false, receivedAt: daysAgo(8, 8, 0), unsubscribeUrl: "https://dining.example.edu/unsubscribe",
      subject: "Last week's dining specials", text: "Last week's seasonal menu.",
    },
  ] satisfies DemoMessage[];
}

/** Recurring and one-off events already on the demo calendar. */
export function calendarSeed() {
  const at = (offset: number, hour: number, minute = 0) => new Date(startOfDay(offset) + (hour * 60 + minute) * 60_000).toISOString();
  const events: { id: string; title: string; start: string; end: string; allDay: boolean; location: string; url: string }[] = [];
  // Weekly team meeting (Wednesdays) and office hours (Fridays) for three months around today.
  for (let offset = -45; offset <= 75; offset++) {
    const day = new Date(startOfDay(offset)).getDay();
    if (day === 3) events.push({ id: `team-${offset}`, title: "MailFlow team meeting", start: at(offset, 15), end: at(offset, 16), allDay: false, location: "CS 120", url: "" });
    if (day === 5) events.push({ id: `office-${offset}`, title: "Office hours", start: at(offset, 13), end: at(offset, 14), allDay: false, location: "Room 214", url: "" });
  }
  events.push({ id: "gym", title: "Badminton club", start: at(2, 19), end: at(2, 21), allDay: false, location: "Sports center", url: "" });
  events.push({ id: "break", title: "Winter break begins", start: dayKey(12), end: dayKey(13), allDay: true, location: "", url: "" });
  return events;
}

export const DAY_MS = DAY;

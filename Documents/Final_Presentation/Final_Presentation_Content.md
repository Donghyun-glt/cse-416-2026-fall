# MailFlow AI — Final Release & Presentation: Content Brief

CSE 416 · Fall 2026 · Team: Donghyun Lim, Seunghoon Jang

This file collects everything the final presentation (about 30 minutes, in class, pitched "as if the audience were a potential customer") and the final submission need. It is source material for the slides, not the slides themselves.

Every fact here was checked against the repository on 2026-11-30 (code, `README.md`, `USER_MANUAL.md`, `Documents/`). Items marked **[CHECK]** could not be verified from the repository and must be confirmed by the team before they go on a slide.

---

## 0. Before the presentation: things to fix or confirm

The assignment has requirements the current state does not fully meet yet. Deal with these first.

| # | Requirement (from the assignment) | Current state | Action |
| --- | --- | --- | --- |
| 1 | "Any audience member should be able to signup and begin using it during your final presentation." | The Google OAuth app is in **Testing mode** (README, User Manual). Only accounts on the test-user list can sign in. Google caps Testing-mode apps at 100 test users. Publishing the app would need Google's verification, because `gmail.modify` is a restricted scope. | **[CHECK]** Collect the audience's Gmail addresses before class and add them as test users in Google Cloud Console, or prepare a way to let them try it (e.g. a shared test account). Mention the restriction openly in the talk. |
| 2 | "Make sure that your homepage has instructions and information for newcomers." | The signed-out home page shows only the logo, "Welcome to MailFlow AI", one sentence ("Connect Gmail to open your daily briefing and see new messages from today."), and the login button. The User Manual exists, but it is not linked from that page. | Add a short "How it works" section and links to the User Manual, Privacy Policy, and Terms to the signed-out home page. |
| 3 | "README file should be up to date with instructions for setting up … building, testing, and deploying." | README covers setup, build, run, and test. Two gaps: it has **no deployment section** (how to deploy to Vercel, which environment variables to set there, registering the production callback URL), and its environment-variable table **omits `DATA_ENCRYPTION_KEY`**, which `.env.example` lists and `src/lib/data-vault.ts` uses (it falls back to `SESSION_SECRET`). | Add a "Deploying" section and the missing variable. |
| 4 | "Any changes that reduce the scope of your project should be done only with instructor approval." | Milestone 4 lists Hardening as partly complete: "end-to-end tests and monitoring remain". | **[CHECK]** Either finish them, or confirm that dropping them was approved, and say so in the report. |
| 5 | "If there are any known issues, these should be noted and updated to the bug report." | Bugs are tracked in GitHub Issues (https://github.com/Donghyun-glt/cse-416-2026-fall/issues). The issue list could not be read for this brief. | **[CHECK]** Triage the issues: close the fixed ones, and list the open ones in section 11 of this file and in the final report. |
| 6 | "The final source code … should be in the main branch." | On 2026-11-30 the latest changes (suggested-event key hashing, analysis of self-sent mail, this file) were not yet committed. | **[CHECK]** Commit them, push to GitHub, run `scripts/hash-calendar-keys.mjs --apply` against the production database, confirm the Vercel production deployment is built from the final commit, and re-run `npm test`, `npm run lint`, `npm run build` on it. |
| 7 | Architecture diagrams | `Documents/UML_Diagrams/MailFlowAI-Architecture-Current.png`, `-DataModel-Current.png` and `-Deployment-Tentative.png` were made for the Software Design Document when the app still used SQLite and had no AI or Calendar features. | Redraw them for the slides from sections 6–7 below. |
| 8 | Special accounts | MailFlow has no admin or special accounts. | Nothing to email the instructor. Say so in the report. |
| 9 | Privacy claims must match the product (section 8) | The Privacy Policy, README, and User Manual now describe the Gemini free plan and Google's policy for it (2026-12-07). Still open: no in-app account deletion; event keys stored before they were hashed must be converted (`scripts/hash-calendar-keys.mjs --apply`). | **[CHECK]** Confirm `hash-calendar-keys.mjs --apply` was run on production; present the email-based deletion process clearly. |

---

## 1. How the grading criteria map to this presentation

| Grading criterion (assignment) | Where to show it |
| --- | --- |
| A great product that is usable and useful | Live demo (section 4), feature tour (section 5) |
| Technical implementation: quality code, modular architecture that is easy to extend | Architecture (section 6), engineering quality (section 9) |
| Code follows the conventions in the Software Design Document | Conventions table (section 9.2) |
| Meeting the bar set for the semester | Planned vs. delivered (section 10) |
| "Above and beyond": thoughtful features, streamlined, professional design | Differentiators (section 5.3), polish (section 5.2) |
| Clarity of presentation and documentation | Documentation list (section 12) |

---

## 2. Suggested 30-minute flow

| Time | Part | Content |
| --- | --- | --- |
| 0:00–3:00 | The problem | Section 3.1 |
| 3:00–5:00 | Our product in one sentence | Section 3.2 |
| 5:00–17:00 | Live demo | Section 4 |
| 17:00–19:00 | What makes it different | Section 5.3 |
| 19:00–23:00 | Your data: what we store and how we protect it | Section 8 |
| 23:00–25:00 | How it is built | Sections 6, 7, 9 (short) |
| 25:00–27:00 | How we worked, what changed, what's next | Sections 10, 13 |
| 27:00–30:00 | Q&A | Section 14 |

Have the audience open the live site during the problem slides, so they can follow along during the demo.

---

## 3. Pitch

### 3.1 Problem

- People spend too much time sorting crowded inboxes, finding the important information in each message, and writing repetitive replies.
- As a result, urgent messages and deadlines are easily overlooked when routine notifications dominate the inbox.

### 3.2 Solution

**MailFlow AI is a focused email assistant for Gmail.** It sorts mail by priority, summarizes it, lists what still needs you, drafts replies, and turns dates in emails into Google Calendar events.

Principle: **the user approves everything.** MailFlow never sends an email or creates a calendar event until the user clicks the button.

- Live site: **https://cse-416-2026-fall.vercel.app**
- Repository: https://github.com/Donghyun-glt/cse-416-2026-fall

### 3.3 Who it is for

Anyone with a busy Gmail inbox, for example students who receive course, club, and career-center mail alongside personal messages.

---

## 4. Live demo script

Use a test account that has a realistic mix of mail (a newsletter, a message with a deadline, a message from a person that asks a question, an email with an event date and an image). Sign in before the talk in a second browser profile as a fallback, and keep screenshots in the slides in case the network or Gemini fails.

1. **Sign in.** Click **Log in with Google**. The same tab goes to Google's account chooser and comes back signed in, landing on the Daily Briefing.
2. **Daily Briefing.** Today's mail in **Urgent / FYI / Low Priority** groups. Each card has the sender, subject, and a short AI summary, and shows when the email contains an event that could go on the calendar.
3. **Summary (to-do list).** Emails that still need something from the user, grouped into **Today**, **Next 7 days or more**, **Reply needed**, and **Added by you**. Show **Done** (and **Undo** under "Done recently"), and the **"Is this for you? Yes / No"** question.
4. **Open an email.** Message on the left, AI panel on the right:
   - **Email insights → At a glance:** AI summary.
   - **Suggested events:** click **Edit & add**, check title/date/time/location, save to Google Calendar. Then open the **Calendar** page to show the event.
   - **Suggested reply:** move the **Tone** (Casual → Formal) and **Length** (Short → Detailed) sliders, type a request such as "write this in Korean" in **Ask AI to change this reply**, then **Send reply**.
   - Change the **priority** from the menu next to the subject; the choice is kept.
5. **Images in a newsletter.** Click a photo in an HTML newsletter: it opens in a full-screen viewer (arrow keys move between photos, Esc closes). Linked images open their link in a new tab, as in Gmail.
6. **Reply with Write with AI.** Click **Reply**, open **Write with AI**, describe the reply, choose tone and length, **Write draft**, then **Revise** ("make it shorter"). The server reads the original email, so the draft answers it.
7. **Compose.** Click **Compose** in the dock. Type a few letters in **To**: recipient suggestions from the user's own mail history appear. Use **Write with AI** for a new message. Show "Saved to Drafts".
8. **Mailboxes.** Inbox, search (Gmail operators such as `from:` work), the **Has attachment** / **Is unread** filters, selecting several emails and archiving them at once.
9. **Settings.** Light/dark appearance; **About you** details; **Personalization history**; **Delete profile and personalization history**.
10. **Phone layout.** Resize the window or open the site on a phone: bottom tab bar with four pages and **More**.

---

## 5. Product features

### 5.1 Core features (README "Core Features")

| Feature | What it does |
| --- | --- |
| **Daily Briefing** | Collects the mail received today, summarizes it, and sorts it into Urgent, FYI, and Low Priority. |
| **Mailboxes** | Inbox, Starred, Sent, Drafts, All Emails, Spam, Trash, imported directly from Gmail, with search, filters, and actions on several messages at once (archive, report spam, delete, mark read/unread). |
| **AI summary and reply** | A short AI summary of an opened email; a suggested reply with tone and length controls and an "ask AI to change this" box; the draft is editable and is only sent when the user clicks Send. |
| **Email-to-Calendar** | Detects dates, deadlines, appointments, and meetings; previews title, date, time, and location for the user to check and edit; adds the approved event to Google Calendar. |
| **Summary (to-do list)** | Emails that still need the user (a task with a date, or a person waiting for a reply), with Done/Undo; uses optional "About you" details and "Is this for you?" answers to leave out mail meant for other people. |
| **Compose** | New email with recipients, rich-text formatting, attachments (up to 4 MB in total), automatic saving to Gmail Drafts, and **Write with AI**. |
| **Calendar** | Google Calendar view; pick a day to see its events or create a new one. |
| **Settings** | Light/dark appearance, About you details, personalization history, deletion of everything MailFlow saved about the user. |

Also implemented: reply, reply all, and forward (with formatting and attachments, autosaved to Drafts); attachment preview and download; star; manual priority override; phone layout; Privacy Policy (`/privacy`) and Terms (`/terms`) pages; a sample-data UI preview at `/demo`.

### 5.2 Final-release polish (after Milestone 4)

| Improvement | Detail |
| --- | --- |
| Recipient autocomplete | To/Cc/Bcc suggest people as the user types. Built from the user's own mail (recipients of the last 200 sent messages count 3×, senders of the last 150 received messages 1×, recent mail counts more), so no extra Google permission is needed. No-reply addresses are left out. |
| Write with AI in replies | The same Write with AI panel as Compose, inside the reply composer; uses the original email as context. Prompts stay in the box so they can be tweaked and re-sent. |
| Image viewer for HTML mail | Photos inside an email open in a full-screen viewer with previous/next; links that lead nowhere no longer load the app inside the email frame. |
| Same-tab Google login | Login goes to Google and back in the same tab instead of a popup window. |
| Self-sent mail | Mail the user sends to themselves gets the AI panel and full analysis like any received mail. |
| Privacy hardening | The key that identifies a suggested event (its date, time, and sometimes title) is now stored only as a keyed hash; a one-time script converts older rows. |
| Interface details | Dock icons each have their own hover animation (e.g. Sent's paper plane flies off and returns); sticky toolbars blend into the page until content scrolls under them; notifications appear centered above the dock; the logo returns to the Daily Briefing; hand cursor on every clickable control. |

### 5.3 What makes it different

| Point | What it means for the user |
| --- | --- |
| **Human approval** | Replies and calendar events stay suggestions until the user confirms them. |
| **Personalization the user controls** | MailFlow asks instead of guessing ("About you", "Is this for you?"), and the user can see and delete everything it remembered. |
| **Calendar awareness** | Dates in email become ready-to-check calendar events instead of manual entry. |
| **Flexible reply controls** | Tone and length sliders plus free-text instructions ("write it in Korean"). |
| **Minimal interface** | Only the information and actions the user needs; light/dark; works on phones. |
| **Gmail stays the source of truth** | Read, star, archive, delete, and drafts made in MailFlow appear in Gmail too. |

---

## 6. Architecture

### 6.1 Overview

Figure: `figures/system-architecture.pdf` (vector, for the report) and `figures/system-architecture.png` (600 dpi, for slides); the editable source is `figures/system-architecture.svg`.

> **Fig. 1. System architecture of MailFlow AI.** The browser holds only an opaque, HttpOnly session ID; Google tokens and encryption keys never leave the server's trust boundary (dashed). Requests flow through API routes, service modules, and gateways. Key-handling blocks (shaded) seal OAuth tokens with a key bound to the user's cookie, and seal stored content with a per-user key (HKDF-SHA256, AES-256-GCM, HMAC lookup tokens), so PostgreSQL receives only ciphertext or hashes for content. Dataflow for opening an email: ① request with the session cookie; ② the cookie's hash selects the sealed token, which is opened; ③ the message is fetched from Gmail; ④ its text is sent to the LLM; ⑤ results are stored encrypted; ⑥ JSON is returned to the UI; ⑦ mail is sent or an event created only after the user's explicit approval.

MailFlow AI is **one Next.js application** under `frontend/`: the React interface and the backend API (Next.js route handlers) share one TypeScript codebase and one deployment.

```
Browser (React 19 UI)
   │  JSON / redirects, HttpOnly session cookie
   ▼
Next.js 16 route handlers  (src/app/api/**)          ← hosted on Vercel
   │            │                 │              │
   ▼            ▼                 ▼              ▼
Gmail API v1  Google Calendar   Google Gemini   PostgreSQL (Neon)
(messages,    API v3 (events)   API (summary,   sessions, priorities,
 labels,                        insights,       insights, drafts cache,
 drafts)                        reply drafts)   to-dos, personalization
```

- **Gmail is the source of truth** for messages and labels; the database holds MailFlow's own data (priorities, AI results, to-dos, personalization, sessions).
- **Route boundary:** OAuth credentials, Google calls, and AI calls run only on the server.
- **Service modules** in `src/lib/` each own one responsibility (e.g. `gmail-session.ts`, `gmail-message.ts`, `mail-priority.ts`, `mail-analysis.ts`, `reply-draft.ts`, `compose-draft.ts`, `calendar-suggestion.ts`, `summary-todo.ts`, `data-vault.ts`, `mailflow-db.ts`). Prompt building and response checking are pure functions without I/O, so they are unit-tested offline.

### 6.2 Technology stack

| Layer | Choice |
| --- | --- |
| Interface | React 19.2.8, Tailwind CSS 4 |
| Framework and backend API | Next.js 16.3.5 route handlers, TypeScript (strict) |
| Runtime | Node.js 22 LTS |
| Database | PostgreSQL (managed: Neon) via `pg` |
| Google integration | `googleapis` 181: OAuth 2.0, Gmail API v1, Google Calendar API v3 |
| AI | Google Gemini API, default model `gemini-3.5-flash-lite`; a free-tier fallback chain of three models (`GEMINI_MODELS`: `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` → `gemini-3.8-flash`) |
| Hosting | Vercel |

### 6.3 API surface (25 route handlers)

| Area | Routes |
| --- | --- |
| Auth | `GET /api/google/connect`, `GET /api/google/callback`, `GET /api/google/profile`, `POST /api/google/logout` |
| Mail | `/api/gmail/messages` (lists, Daily Briefing, Summary), `/messages/changes`, `/messages/insights`, `/messages/[id]` (read, modify, trash), `/[id]/send`, `/[id]/draft`, `/[id]/reply-draft`, `/[id]/reply-state`, `/[id]/todo`, `/[id]/calendar-suggestions` (+ `/state`), `/[id]/attachments/[partId]` |
| Compose | `/api/gmail/compose`, `/compose/draft`, `/compose/ai-draft`, `/api/gmail/contacts` |
| Calendar | `/api/calendar/events` |
| Profile | `/api/profile/about`, `/api/profile/answers` |
| Experimental | `/api/naver/imap-test` (+ `/seoul`): Naver IMAP connection check, not part of the product |

Full reference: `Documents/API_Design/API.md`.

---

## 7. Data design

PostgreSQL schema built by 10 migrations (`frontend/db/migrations/001`–`010`), applied with `scripts/migrate-db.mjs` (safe to re-run).

| Table | Purpose |
| --- | --- |
| `users` | One row per Gmail account |
| `oauth_sessions` | Server sessions with encrypted Google tokens |
| `message_priorities` | Current priority of each message |
| `priority_events` | Append-only history of priority changes |
| `message_insights` | AI analysis of a message (summary, key points, priority) |
| `calendar_event_states` | Which suggested events were added or dismissed |
| `reply_drafts` | Cache of AI reply drafts, so reopening a message does not call the model again |
| `reply_panel_states` | The reply panel as the user left it (draft, sliders) |
| `todo_items` | Summary to-do items |
| `user_about` | Optional "About you" details |
| `summary_answers` | "Is this for you?" answers |
| `schema_migrations` | Applied migrations |

---

## 8. Your data: what MailFlow stores and how it is protected

This is what clients care about most, so give it its own part of the talk (about 4 minutes, section 2). Everything below was checked line by line against the database migrations (`frontend/db/migrations/`), the code that writes to the database (`src/lib/mailflow-db.ts`, `src/lib/gmail-session.ts`, `src/lib/data-vault.ts`), and the AI routes.

### 8.1 The one-slide answer

- **Your mailbox stays in Gmail.** MailFlow does **not** keep copies of your emails: no full message bodies and no attachments are stored. Mail is fetched from Gmail when you open the app.
- **MailFlow stores only its own results**: priorities, AI summaries and suggested events, reply drafts, your Summary to-dos, and optional personalization.
- **Anything that contains content is encrypted with a key unique to your account**, kept outside the database; the few values that must be matched in queries are stored only as a keyed hash. Developers who can read the database see only ciphertext or hashes for them.
- **Only lookup data is readable** in the database: your email address and name, Gmail message IDs, priority labels, dates, and statuses.
- **Nothing is sent and no event is created without your click.**

### 8.2 Exactly what is stored, field by field

Legend: **Encrypted** = AES-256-GCM with the user's own key. **Hashed** = keyed HMAC (cannot be read back, only matched). **Plain** = stored readable.

| What | Table | Form | Notes |
| --- | --- | --- | --- |
| Email address | `users` | Plain | Identifies the account. |
| Display name (from the Google profile) | `users` | Plain | |
| Google sign-in tokens | `oauth_sessions` | **Encrypted** | Key derived from the server secret **and** the user's session cookie; the database stores only a SHA-256 hash of the cookie, so tokens cannot be decrypted from the database plus the server secret alone. Rows expire after 7 days and are deleted on logout. |
| Priority of each message (Urgent/FYI/Low), automatic or manual | `message_priorities`, `priority_events` | Plain | Plus a **fixed** explanation sentence chosen from a short list (e.g. "A direct request includes time-sensitive language"; never text from the email) and four yes/no signals (automated, direct action, time-sensitive, active blocker). |
| AI analysis of a message (summary, key points with short quotes, suggested events) | `message_insights` | **Encrypted** | Kept so the result is the same each time the message is opened. |
| What you did with a suggested event (your edits; added or dismissed) | `calendar_event_states` | Details **encrypted**; event key **hashed**; status plain | The key names the event by its date, time, kind, and sometimes title, so only a keyed hash of it is stored. Rows from before this change are converted by `scripts/hash-calendar-keys.mjs` (**[CHECK]** that it was run with `--apply` on production). |
| Cached AI reply drafts | `reply_drafts` | Draft **encrypted**; your instruction **hashed** | Tone, length, model name plain. |
| Reply panel as you left it (draft, instruction, sliders) | `reply_panel_states` | Draft and instruction **encrypted** | Tone and length plain. |
| Summary to-dos | `todo_items` | Task text and audience details **encrypted** | Due date, done/not-done status, and reason codes (`task`, `reply`, `event`) plain. |
| "About you" (optional) | `user_about` | **Encrypted** | Only the user adds, changes, or clears it. |
| "Is this for you?" answers | `summary_answers` | Text **encrypted**, plus a **hashed** copy for matching | Yes/no and the answer type (audience or kind) plain. |

**Not stored in the database:** full email bodies, attachments, contacts, calendar events (fetched from Google Calendar when the Calendar page opens), passwords (Google handles sign-in; MailFlow never sees a password).

### 8.3 Temporary copies outside the database

| Where | What | How long |
| --- | --- | --- |
| Server memory | Raw AI analysis of a message (while it is first being saved, and for racing requests) | Up to 10 minutes |
| Server memory | Recipient suggestions for Compose (names and addresses from the headers of recent mail) | 10 minutes (1 minute if Gmail refused some reads) |
| Server memory | A session that was just looked up | Up to 1 minute |
| Browser | Session cookie (opaque random ID, HttpOnly), theme cookie, one sign-in retry flag in `sessionStorage`; mail and contact lists only in page memory | Cookie up to 7 days |
| Server logs | The code logs error codes and error messages, not email content | Hosting provider's log retention |

### 8.4 What leaves MailFlow, and to whom (dependencies)

| Service | What it receives | Why |
| --- | --- | --- |
| **Google (Gmail API, Calendar API)** | Requests made with the user's own token | Gmail and Calendar stay the source of truth |
| **Google Gemini API** | When an AI feature runs: the email's subject and text (up to 40,000 characters for analysis, 6,000 for reply drafts), sender/recipients and dates, the user's "About you" details and remembered answers (analysis only), and the user's instructions and current draft (Write with AI). Attachments are not sent. | Summaries, suggested events, priority, to-dos, reply drafts |
| **Neon (PostgreSQL hosting)** | The database contents in section 8.2 (content only as ciphertext or keyed hashes) | Storage |
| **Vercel (hosting)** | Runs the server; holds the secret keys as environment variables; keeps request logs | Hosting |

**Gemini data use (decided 2026-12-07: MVP stays on the free plan, disclosed, with a move to a paid plan after launch).** The production key uses the Gemini free plan. Google's Gemini API Additional Terms (ai.google.dev/gemini-api/terms) say that for unpaid use Google may use the content sent and the responses generated to improve its products and machine learning technologies, and that reviewers may read it after it is separated from the Google Account, API key, and Cloud project. For paid use, Google does not use prompts or responses to improve its products. The Privacy Policy, README, and User Manual describe this in the same way, and say MailFlow itself does not train AI models. **Suggested wording for the talk:** "We are at the MVP stage on the free plan. Under Google's policy for the free plan, the content sent for an AI feature may be used to improve Google's products. After launch we plan to move to a paid plan."

### 8.5 How the data is protected

| Layer | Protection |
| --- | --- |
| In transit | HTTPS for the site; database connections require TLS with certificate verification (`sslmode` is upgraded to `verify-full`). |
| At rest: content | Per-user key = HKDF-SHA256(master key, user ID); each value AES-256-GCM and bound to its table/column/row, so a ciphertext copied into another row does not decrypt. One user's key cannot open another user's data. |
| At rest: Google tokens | AES-256-GCM, key bound to the user's own session cookie (section 8.2). |
| Sign-in | OAuth `state` checked on return; session cookie HttpOnly, SameSite=Lax, Secure in production; tokens never reach the browser. |
| Access control | Every API request is tied to the session's own Google account; database rows are always queried by that user's ID. |
| Untrusted email HTML | Rendered in a sandboxed iframe without script execution; scripts, forms, and embedded frames are stripped. AI prompts treat email text as untrusted data and never take actions on their own. |
| Human approval | Sending mail and creating calendar events always need the user's click. |
| Least data | Only the Google scopes the features need: profile, `gmail.modify`, `calendar.events`. No Google Contacts access (recipient suggestions come from mail headers). |
| Operations | Development uses a separate database from production; secrets live only in server environment variables, never in the repository. |

**What the protection depends on (be honest about it):**
- The **server secrets** (`SESSION_SECRET`, `DATA_ENCRYPTION_KEY`) stored in Vercel's environment settings. Someone with those secrets **and** the database could decrypt stored content (not Google tokens, which also need the user's cookie). Someone who can deploy server code could too.
- **Google's** OAuth and API security, and **Neon's** and **Vercel's** infrastructure.
- The AI provider's handling of the content it receives (section 8.4).

### 8.6 User control and deletion

- **Settings:** view and remove "Is this for you?" memories one by one; clear "About you"; one button deletes both.
- **Logout:** deletes the session from the database.
- **Revoke access:** Google Account → Third-party connections; MailFlow then cannot reach the mailbox.
- **Everything else** (account record, priorities, AI results, drafts, to-dos): the Privacy Policy says users can email the team and it is deleted within 30 days. There is no in-app "delete my account" button.

### 8.7 Gaps to fix or disclose

| Gap | Suggestion |
| --- | --- |
| Gemini free plan: Google may use content sent for AI features to improve its products | Described in the Privacy Policy, README, and User Manual (section 8.4). Planned: move to a paid plan after launch. |
| No in-app full account deletion | Add a "Delete my MailFlow data" button, or present the email process clearly. |
| Privacy Policy lists only some mailbox changes ("read, star, Trash") | It does not mention sending, drafts, archive, and spam, which MailFlow now also does on the user's request; and it does not mention recipient suggestions kept in server memory. Update the policy. |
| AI analysis results are kept until deletion is requested | Consider an automatic expiry for old `message_insights`, `reply_drafts`, and `todo_items`. |

## 9. Engineering quality

### 9.1 Facts

- **Tests:** 207 unit tests in 29 test files (`npm --prefix frontend test`, Node.js test runner), all passing on 2026-11-30. Google, Gemini, and the database are mocked, so tests need no credentials. They cover OAuth routes, sessions, encryption, Gmail parsing, priority rules, AI prompt/response handling, sending, drafts, calendar suggestions, the Summary to-do logic, and retries.
- **Lint:** ESLint (Next.js Core Web Vitals + TypeScript rules), clean.
- **TypeScript** in strict mode.
- **Resilience:** when a Gemini model hits its free-tier limit (429) or fails temporarily, the server moves on to the next model in the fallback chain and skips the limited model for a while (a minute, or until the daily reset for a per-day quota), plus a quick server-side retry; browser retries follow `Retry-After` with random jitter so clients do not all retry at once; lists still load when one message fails; cached mailbox lists and a cheap "anything changed?" check before reloading; batched loading of Daily Briefing insights.
- **Process:** Jira board for the backlog and sprints; GitHub Issues for bugs; each feature verified by the teammate who did not build it (Milestone 4).

### 9.2 Code conventions from the Software Design Document (section 8)

| Convention | How the code follows it |
| --- | --- |
| TypeScript strict mode, explicit domain types, typed route contexts | `"strict": true` in `tsconfig.json`; domain types such as `Priority`, `GmailAttachment`, `MailTodo`. |
| camelCase values/functions, PascalCase components/types | e.g. `rankContacts`, `MailDetail`, `ComposeDraft`. |
| Focused modules named for their responsibility | `src/lib/*` (section 6.1); UI split into `mail-client`, `mail-detail`, `compose-window`, `daily-briefing`, `ai-write-panel`, etc. |
| ESLint with Next.js Core Web Vitals and TypeScript rules | `npm run lint` passes. |
| Secrets only in server environment variables | OAuth, database, Gemini, and encryption keys are server-only; `.env.local` is ignored by Git. |
| Stable JSON error codes, server-side logs | e.g. `invalid_oauth_state`, `gmail_request_failed`, `ai_rate_limited`, `ai_unavailable`. |
| Route and pure-function tests for security checks and state transitions | Section 9.1. |

---

## 10. Planned vs. delivered

### 10.1 Against the Software Design Document

| SDD requirement / milestone | Final status |
| --- | --- |
| Google login, mailbox views, priority classification, message actions | Complete |
| Deployment foundation: persistent encrypted sessions, managed database, production build | Complete (PostgreSQL on Neon, Vercel) |
| AI summary and reply | Complete |
| Calendar integration: extraction, preview, approval, Calendar API | Complete |
| Hardening: end-to-end tests, monitoring, rate handling, privacy review | Rate handling and privacy review complete; end-to-end tests and monitoring **[CHECK]** (listed as remaining in Milestone 4) |

### 10.2 Added beyond the original plan

Attachments (view, download, forward); reply all and forward; archive and spam; Sent and Inbox views; mail search and filters; bulk actions; Summary to-do list with user personalization; Compose with AI drafting and autosaved drafts; Write with AI in replies; recipient autocomplete; HTML-email image viewer; phone layout; dark mode; privacy and terms pages.

### 10.3 Design changes and why

| Change | Reason |
| --- | --- |
| Separate NestJS backend dropped; one Next.js app | One codebase, language, and deployment for a two-person team (recorded in the SDD). |
| SQLite → managed PostgreSQL | Serverless hosting needs a shared, persistent store. |
| In-memory sessions → encrypted sessions in PostgreSQL | In-memory sessions did not survive restarts or multiple instances. |
| AI model "to be selected" → Google Gemini | Free tier is enough; drafts and insights are cached to save calls. |
| Login popup → same-tab redirect | Simpler and more reliable (no cross-tab messaging). |

### 10.4 Biggest difficulties (Milestone 4)

Sessions on serverless hosting; the SQLite → PostgreSQL move; Google's restrictions on the `gmail.modify` scope (test users only, 7-day authorization in Testing mode); AI rate limits on the free tier; keeping user data private.

---

## 11. Known issues and limitations

From the code and documentation (fill in the open GitHub Issues as well, **[CHECK]**):

| Limitation | Detail |
| --- | --- |
| Google Testing mode | Only listed test users can sign in; authorization expires after 7 days, then the user signs in again. |
| AI accuracy | Summaries, priorities, suggested events, and drafts can be wrong; the interface labels them as AI suggestions and requires review. |
| Gemini free tier | Under heavy use the AI may be busy. Free-tier limits are counted per model, so the server falls back through three Gemini models when one is limited, and retries a temporary failure once; if every model is limited, Write with AI also retries from the browser (up to 3 attempts, with jitter) and then shows a message. |
| Recipient suggestions | Built from recent mail only (not Google Contacts); people the user has not mailed recently are not suggested. The first load reads about 350 message headers, so suggestions can take a few seconds to appear. |
| Attachments | Up to 4 MB in total per message. |
| Mail sent to yourself only as Bcc | Treated as sent mail, so the AI panel does not appear. |
| Open GitHub Issues | **[CHECK]** list here |

---

## 12. Team, contributions, and documentation

### 12.1 Contributions (Milestone 4 and Git history)

- **Donghyun Lim:** Gmail message loading and mailbox views, message actions, PostgreSQL storage and migrations, attachments, reply/reply-all/forward, AI reply drafts with Gemini, reply composer and Drafts autosave, AI reply panel, Daily Briefing priority groups, Compose, Summary to-do list, user personalization, encryption of user data, Sent/Inbox views, bulk actions.
- **Seunghoon Jang:** Google OAuth login, priority rules and manual override, HTML email viewer and MIME parsing, Calendar view and Google Calendar integration, AI email insights and suggested events, encrypted serverless sessions, Vercel deployment, UI redesign and branding, phone layout, Summary view, logout, dark mode, AI drafting in Compose, search, performance and reliability work, privacy and terms pages, final-release polish (section 5.2).
- Git history on `main` at the time of writing: 96 commits (Donghyun 54, Seunghoon 42), first commit 2026-09-03. **[CHECK]** update after the final merge.

### 12.2 Documentation in the repository

| Document | Location |
| --- | --- |
| README (setup, build, test) | `README.md` |
| User Manual | `USER_MANUAL.md` |
| Backend API reference | `Documents/API_Design/API.md` |
| Software Design Document | `Documents/Software_design/MailFlowAI-SoftwareDesign.docx` |
| Data Design | `Documents/Data_Design/MailFlowAI-DataDesign.docx` |
| Milestone 4 progress update | `Documents/Milestone4/Milestone4_Progress_Update.md` |
| UML diagrams | `Documents/UML_Diagrams/` (see item 7 in section 0) |
| Schedule and tasks | Jira board (linked in README) |
| Bugs | GitHub Issues |

---

## 13. Future work (README "Future Improvements")

- Learn the user's writing style from sent mail and reflect it in reply drafts.
- Improve priority and intent classification.
- Support multiple Gmail accounts.
- Reply scheduling.
- Provide Korean and English replies.

(The first and last overlap with what exists today: reply drafts already follow a requested language, e.g. "write this in Korean". Word these as "automatic language and style matching" to stay accurate.)

---

## 14. Likely questions and accurate answers

| Question | Answer |
| --- | --- |
| Can MailFlow send email without me? | No. Sending and creating calendar events always require the user's click. |
| Do you store my emails? | No copies of emails or attachments. MailFlow stores its own results (priorities, AI summaries and suggested events, reply drafts, to-dos, optional personalization); the content parts are encrypted with a key unique to the account, or stored only as a keyed hash where they must be matched. Details: section 8.2. |
| Can your developers read my data? | They can see the email address and name, message IDs, priority labels, dates, and statuses. Summaries, drafts, suggested events, to-do text, and personalization are ciphertext (or hashes) without the server key. Google tokens additionally need the user's own cookie. |
| Does my email go to an AI company? | Yes, only when an AI feature runs: the email's text goes to Google Gemini. Attachments are not sent. During the MVP on the free plan, Google may use that content to improve its products, including AI training (section 8.4); the Privacy Policy says so, and we plan to move to a paid plan after launch. |
| How do I delete my data? | Settings deletes personalization; logout deletes the session; revoke access in your Google Account; for the rest, email the team (deleted within 30 days). |
| Who can read my Google tokens? | They are encrypted with a key that also depends on the user's own session cookie, which the database does not hold. |
| Why can't everyone sign up? | `gmail.modify` is a restricted Google scope. Until Google verifies the app, it runs in Testing mode for listed test users. |
| Which AI model? | Google Gemini (`gemini-3.5-flash-lite` by default, with `gemini-3.1-flash-lite` and `gemini-3.8-flash` as fallbacks when a free-tier limit is reached). Results are cached so reopening a message does not call the model again. |
| What if the AI is wrong? | Everything is an editable suggestion with a visible notice; priorities can be changed by hand and the change is kept. |
| How is it tested? | 207 unit tests with mocked Google, Gemini, and database; ESLint; cross-verification by the teammate who did not build the feature; manual end-to-end checks. |
| Does it work on phones? | Yes, with a dedicated layout and bottom tab bar. |
| Why one Next.js app instead of a separate backend? | One codebase, language, and deployment for a two-person team; Vercel deploys it directly. |

---

## 15. Submission checklist (from the assignment)

- [ ] Final source code on the `main` branch of the group repository.
- [ ] README up to date: setup, build, test, **and deploy** (section 0, item 3).
- [ ] Final report document submitted to Brightspace **and** committed to GitHub; tell the instructor where it is.
- [ ] PPT slides submitted to Brightspace.
- [ ] Known issues recorded in the bug report (GitHub Issues) and in the final report.
- [ ] No special accounts, so no credentials to email (state this in the report).
- [ ] Site stays hosted on Vercel until the final grade is received (about a week after submission); Neon database and Google OAuth client stay active.
- [ ] Presentation about 30 minutes, demoing as a pitch to a potential customer.
- [ ] Each member completes the individual self reflection and peer assessment after the presentation.

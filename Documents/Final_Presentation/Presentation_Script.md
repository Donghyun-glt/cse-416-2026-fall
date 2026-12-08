# MailFlow: Presentation Script

Total: about 30 minutes, about 20 minutes of talk and demo plus time for questions.
Times are a guide. Lines in *[brackets]* are actions, not words to say.

---

## Slide 1. MailFlow (title) · 0:30

Hello everyone. We are Team 3, Donghyun Lim and Seunghoon Jang.
This is MailFlow, an integrated mail assistant for an easy email life.
MailFlow works on top of your Gmail.
It helps you see what matters, write replies faster, and never miss a date.

---

## Slide 2. Problem Solving: Why do we need MailFlow? · 0:15

First, let's talk about the problem.
Why do we need MailFlow?

---

## Slide 3. A student's inbox · 1:30

Think about a normal student's inbox.

On the left are the messages that really need you today:
- an answer from your professor,
- an event invitation with a deadline,
- an announcement from your lecture.

On the right are the messages that don't:
- newsletters you never asked for,
- promotion emails,
- the same "new sign-in" notice again and again.

The problem is that both kinds arrive in the same list.
The important ones get buried, and you have to open every email to find them.
That takes time, and sometimes you miss a deadline.

---

## Slide 4. What MailFlow does · 2:00

MailFlow solves this with four main features.

**Daily Briefing.** It shows today's mail, sorted by priority.
You don't have to worry about missing an important email.

**Summary.** It pulls out only the key information, like deadlines and replies you owe.
You don't have to read every email to know what to do.

**Write with AI.** Tell it what you want to say, and you get a draft.
You can change the tone right away.
There is no need to open another tab to use AI.

**Email to Calendar.** When an email has a date, MailFlow turns it into an event.
You check it, and add it to your Google Calendar.

In every feature, you stay in control.
Nothing is sent or added until you click.

---

## Slide 5. UI · 0:10

Now let's look at the screens.

---

## Slide 6. Daily Briefing · 2:00

This is the first page you see after you sign in with Google.
Daily Briefing groups the mail you received today.

- At the top left is the **welcome header**. It greets you and tells you how many new emails came today.
- At the top right is your account. It shows that Gmail is connected, and it has **Settings** and **Sign out**.
- Below that is **Today's Email**, the total count since midnight.
- Next to it are three numbers: **Urgent**, **FYI**, and **Low priority**.
- The **Calendar** box shows your day.
- Below that, today's emails are sorted into the three groups. Each card has a short summary.
- At the bottom is the **utility dock**. It lets you move to any page in one click: Summary, Calendar, Inbox, Sent, Compose, and more.

So the steps are simple.
1. Sign in with Google.
2. Scan Urgent, FYI, and Low priority.
3. Read a short summary, and open the message you need.

---

## Slide 7. Summary · 2:00

This is the Summary page.
It keeps all your open tasks and replies in one place.
The goal is to track only the important mails.

- At the top is the **search bar**. You can search your to-dos.
- Each row is **one task** that MailFlow found in an email, like "Submit the RSVP form by November 30."
- Under each task is the **deadline**. Tasks are grouped by "Today" and "Next 7 days or more."
- Some tasks ask, **"Is this for you?"** If you say no, MailFlow remembers it and stops showing tasks like that.
- When you finish a task, click **Done**. If you made a mistake, you can **Undo**.

So you can:
1. Find a deadline in Today.
2. Find a message under Reply needed.
3. Mark a task Done, then use Undo.

---

## Slide 8. Email to Calendar · 2:00

This is Email to Calendar.
MailFlow creates the event only when you approve it.

On the left is the Calendar page. It shows your real Google Calendar events for the month.

On the right is the form you see when you choose **Edit & add** on an email.
MailFlow has already filled it in from the email: the title, the start and end time, the time zone, the location, and notes.
If the email does not say an end time or time zone, MailFlow uses a default and tells you.
You check the details, tick **"I checked these details,"** and click **Add to Calendar**.

The steps are:
1. Open the invitation and choose Edit & add.
2. Check or edit the date, time, and location.
3. Save it, and open Calendar to confirm.

---

## Slide 9. Suggested Compose & Reply · 2:30

This is what you see when you open an email.
The original email is on the left. MailFlow's help is on the right.

- **Summary.** At the top, MailFlow tells you what the email is about in one or two lines. If there is a task, it shows it, and you can mark it done here.
- **Suggested Events.** If the email has a date, the event shows up here. This email has none, so it says "No event found."
- **Draft.** MailFlow writes a reply for you. You can edit it like normal text.
- **Additional prompt and tone.** You can type a request, like "Write it in English," and click Apply. You can also move the sliders: tone from Casual to Formal, and length from Short to Detailed. Or click Regenerate for a new draft.

You can do the same when you write a new email, with **Write with AI** in the compose window.

The steps are:
1. Click the mail to open it.
2. Generate a draft. Adjust the tone or length, or ask for a change.
3. Review the draft, and click Send reply.

The AI writes the draft. You decide what to send.

---

## Slide 10. Dependency and System Overview · 0:10

Next, let's look at what MailFlow depends on, and how it is built.

---

## Slide 11. Dependency: What happens to your email data? · 3:00

This is the question users care about most: what happens to my email data?

MailFlow server is in the middle. Around it are the services it depends on.
The arrow style shows what happens to the data. *[Point to the legend at the bottom.]*
- A **purple line** means it is stored in the database, **encrypted**.
- A **white line** means it is stored in the database as plain text.
- A **dashed line** means it only passes through. It is never saved.

Let's follow the arrows.
- **You.** Your browser keeps only a session ID. Your clicks and results only pass through.
- **Google sign-in** gives MailFlow a sign-in pass. It is stored, and encrypted.
- **Gmail.** MailFlow reads and sends your emails, but it does not keep copies. Your mail stays in Gmail.
- **Google Calendar.** Events you approve go straight to your calendar. They are not stored by MailFlow.
- **Gemini** is the AI. MailFlow sends it the email text and your request. It sends back a summary, events, and a draft. MailFlow stores those results, encrypted.

At the bottom is the **database**, PostgreSQL on Neon.
*[Point to the purple line in the database box.]*
The purple line shows what we lock.
That's your summaries, suggested events, drafts, to-dos, your "About you" notes, and your sign-in pass.
All of these are encrypted with a key that only your account has.
So even if someone opens our database, they can't read them.
They only see scrambled characters.

*[Point to the white line.]*
The white line shows what we keep as plain text.
That's your email address, your name, priority labels, and dates.
We don't lock these, because the app needs them to sort and find your mail.
But there are no words from your emails here.

The keys are kept on the server, not in the database.

---

## Slide 12. System Architecture · 2:30

Now let's see how MailFlow is built.
It has three layers: client, server, and services.

*[Point to the top.]*
First, the client.
This is your browser, and the UI is built with React.
It shows your mail, and that's all it does.
It holds only a session ID. No Google tokens, and no keys.
It talks to our server over HTTPS.

*[Point to the middle.]*
Next, the server.
This is one Next.js app, running on Vercel.
Every request moves from left to right.
API Routes receive the request.
Service Modules do the real work, like setting priority, running AI, and making to-dos.
Then Gateways talk to the outside services: Google, the AI model, and the database.

*[Point to the Data Vault.]*
Before anything is saved, it goes through the Data Vault.
The Data Vault encrypts it with AES-256-GCM.

*[Point to the dashed line.]*
This dashed line is our trust boundary.
Your Google tokens and our encryption keys never leave it.

*[Point to Send / Add Event.]*
And on the right, MailFlow sends mail or adds an event only after you approve it.

*[Point to the bottom.]*
Last, the services we use.
Google OAuth for sign-in, the Gmail API, the Calendar API, Gemini for AI, and PostgreSQL for storage.
Your mail stays in Gmail, and we don't store your calendar events.
We send Gemini only the email text, never attachments.

Each part has one job.
So we can change one part without breaking the others.

---

## Slide 13. Live Demo · 8:00

Now let's see it working.

*[Open the site and sign in with Google.]*
I'll sign in with Google. This is the Daily Briefing for today.

*[Point to the Urgent, FYI, and Low numbers.]*
Here are today's emails, already sorted by priority.

*[Open an email with a date.]*
I'll open this invitation. On the right is the summary.
Here is a suggested event. I'll click Edit & add, check the details, and add it.
*[Open the Calendar page.]*
And here it is in my Google Calendar.

*[Go back to the email and generate a reply.]*
Now I'll write a reply. Here is the draft.
I'll make it more formal and shorter. *[Move the sliders.]*
It looks good, so I'll send it.

*[Open Summary.]*
On the Summary page, here are my open tasks with their deadlines.
I'll mark this one Done, and then Undo it.

*[Open Compose and use Write with AI.]*
Last, I'll write a new email. I start typing a name, and MailFlow suggests the address.
I'll describe what I want to say, and Write with AI gives me a draft.

That's the main flow: see what matters, act on it, and stay in control.

---

## Slide 14. Try MailFlow AI · 1:00

Now it's your turn. Please try it.
Open this link, or scan the QR code with your phone.
Select "Log in with Google" to connect your Gmail.

Thank you for listening. We are happy to take your questions.

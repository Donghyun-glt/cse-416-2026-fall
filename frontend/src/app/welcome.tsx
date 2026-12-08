"use client";

import Link from "next/link";
import { type ReactNode, type KeyboardEvent, type TouchEvent, useRef, useState } from "react";
import { CONTACT_EMAIL } from "./legal-page";
import { GoogleLoginButton } from "./google-login-button";

/**
 * The page a visitor sees before signing in: a dark gradient page with the main features to
 * page through on the left (small sample cards, no real mail) and a frosted sign-in card with
 * a short "how to start" on the right. It is always dark, so it looks the same in the light and
 * dark themes.
 */

const card = "rounded-2xl bg-white p-4 text-[#252521] shadow-[0_8px_24px_rgba(8,6,30,0.28)]";
const caption = "text-[11px] font-bold uppercase tracking-[0.08em] text-[#716e65]";

function Check({ className = "size-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={`shrink-0 ${className}`} aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function BriefingVisual() {
  const lane = (name: string, subject: string, summary: string, tint: string, line: string, text: string) => (
    <div className="rounded-xl border p-3" style={{ background: tint, borderColor: line }}>
      <p className="text-[11px] font-extrabold uppercase tracking-[0.08em]" style={{ color: text }}>{name}</p>
      <p className="mt-1 text-[13px] font-bold leading-snug">{subject}</p>
      <p className="mt-0.5 text-[12px] leading-snug text-[#59564f]">{summary}</p>
    </div>
  );
  return (
    <div className={`${card} space-y-2.5`}>
      <div className="flex items-baseline justify-between">
        <p className="text-[15px] font-extrabold">Good morning</p>
        <p className="text-[11px] text-[#716e65]">3 new emails today</p>
      </div>
      {lane("Urgent", "Registration hold on your account", "Clear the hold by Friday to register.", "#fff3f4", "#efd6d8", "#a82f35")}
      {lane("FYI", "Career fair: employer list posted", "Booths are listed by industry.", "#fff8e9", "#eadfc7", "#755213")}
      {lane("Low priority", "New sign-in to your account", "An automatic security notice.", "#eff8f4", "#d3e4de", "#326653")}
    </div>
  );
}

function SummaryVisual() {
  const row = (task: string, due: string, done = false) => (
    <div className="flex items-center gap-3 rounded-xl border border-[#e4e2dd] px-3 py-2.5">
      <span className={`grid size-5 place-items-center rounded-full border ${done ? "border-[#5944d8] bg-[#5944d8] text-white" : "border-[#85817a]"}`}>{done && <Check className="size-3" />}</span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[13px] font-bold leading-snug ${done ? "text-[#716e65] line-through" : ""}`}>{task}</span>
        <span className="block text-[11px] text-[#716e65]">{due}</span>
      </span>
    </div>
  );
  return (
    <div className={`${card} space-y-2.5`}>
      <p className={caption}>Today</p>
      {row("Submit the RSVP form", "Due today, 5:00 PM")}
      <p className={`${caption} pt-1`}>Next 7 days</p>
      {row("Upload the lab report", "Due Friday")}
      <p className={`${caption} pt-1`}>Reply needed</p>
      {row("Confirm your interview slot", "From Career Center", true)}
    </div>
  );
}

function ForYouVisual() {
  return (
    <div className={`${card} space-y-3`}>
      <p className={caption}>From your Summary</p>
      <p className="text-[14px] font-bold leading-snug">Attend the AI Symposium on Dec 10</p>
      <div className="rounded-xl bg-[#eeecfb] p-3">
        <p className="text-[13px] font-extrabold text-[#5944d8]">Is this for you?</p>
        <p className="mt-0.5 text-[12px] leading-snug text-[#59564f]">The mail does not say who it is for. Tell MailFlow once, and it keeps the answer for similar mail.</p>
        <div className="mt-2.5 flex gap-2">
          {["Yes", "No", "Done"].map((label) => (
            <span key={label} className="rounded-full border border-[#c5baf0] bg-white px-3 py-1 text-[12px] font-bold text-[#5944d8]">{label}</span>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-[#716e65]">Your profile: CS undergraduate · SUNY Korea. You write it, and MailFlow never edits it.</p>
    </div>
  );
}

function CalendarVisual() {
  const field = (label: string, value: string) => (
    <div className="rounded-lg border border-[#e4e2dd] px-3 py-1.5">
      <p className="text-[10px] font-bold uppercase tracking-[0.06em] text-[#716e65]">{label}</p>
      <p className="text-[13px] font-semibold">{value}</p>
    </div>
  );
  return (
    <div className={`${card} space-y-2.5`}>
      <p className={caption}>Suggested event from this email</p>
      {field("Title", "Fall Finals Countdown Dinner")}
      <div className="grid grid-cols-2 gap-2.5">
        {field("Starts", "Dec 10, 6:00 PM")}
        {field("Ends", "Dec 10, 8:00 PM")}
      </div>
      {field("Location", "Student Center")}
      <div className="flex items-center justify-between gap-3 pt-0.5">
        <span className="flex items-center gap-2 text-[12px] text-[#59564f]"><span className="grid size-4 place-items-center rounded bg-[#5944d8] text-white"><Check className="size-3" /></span>I checked these details</span>
        <span className="rounded-full bg-[#5944d8] px-3.5 py-1.5 text-[12px] font-extrabold text-white">Add to Calendar</span>
      </div>
    </div>
  );
}

function WriteVisual() {
  const slider = (left: string, right: string, at: string) => (
    <div>
      <div className="flex justify-between text-[10px] font-bold uppercase tracking-[0.06em] text-[#716e65]"><span>{left}</span><span>{right}</span></div>
      <div className="relative mt-1.5 h-1.5 rounded-full bg-[#e4e2dd]"><span className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#5944d8]" style={{ left: at }} /></div>
    </div>
  );
  return (
    <div className={`${card} space-y-3`}>
      <p className={caption}>You ask</p>
      <p className="rounded-xl bg-[#f4f3f0] px-3 py-2 text-[13px]">Tell Prof. Kim I will come to office hours on Thursday.</p>
      <p className={caption}>MailFlow drafts</p>
      <p className="rounded-xl border border-[#c5baf0] px-3 py-2 text-[13px] leading-relaxed">Dear Professor Kim, thank you for your message. I would like to join your office hours this Thursday. Please let me know if a different time suits you better.</p>
      {slider("Casual", "Formal", "72%")}
      {slider("Short", "Detailed", "38%")}
      <p className="text-[11px] text-[#716e65]">You edit the draft and choose when to send.</p>
    </div>
  );
}

function PrivacyVisual() {
  const item = (title: string, text: string) => (
    <div className="flex gap-3 rounded-xl border border-[#e4e2dd] p-3">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-[#e8f1ee] text-[#326653]"><Check className="size-3.5" /></span>
      <span>
        <span className="block text-[13px] font-extrabold">{title}</span>
        <span className="block text-[12px] leading-snug text-[#59564f]">{text}</span>
      </span>
    </div>
  );
  return (
    <div className={`${card} space-y-2.5`}>
      {item("Your mail stays in Gmail", "MailFlow reads a message when you open it and does not keep copies.")}
      {item("Your results are encrypted", "Summaries, drafts and to-dos are encrypted with a key for each account.")}
      {item("You stay in control", "Nothing is sent or added to your calendar until you click.")}
    </div>
  );
}

const slides: { id: string; tab: string; title: string; text: string; visual: ReactNode }[] = [
  { id: "briefing", tab: "Daily Briefing", title: "Start with today’s mail, sorted by what needs you", text: "Messages from today are grouped as Urgent, FYI or Low priority, each with a short summary.", visual: <BriefingVisual /> },
  { id: "summary", tab: "Summary", title: "Keep only the mail that needs action", text: "Deadlines and replies turn into a to-do list, so you do not have to open every email.", visual: <SummaryVisual /> },
  { id: "for-you", tab: "For you", title: "Fits what you tell it", text: "Add your role and organization in Settings. When MailFlow is not sure a mail is for you, it asks.", visual: <ForYouVisual /> },
  { id: "calendar", tab: "Calendar", title: "Turn dates in mail into events", text: "Check the details MailFlow filled in, then add the event to Google Calendar yourself.", visual: <CalendarVisual /> },
  { id: "write", tab: "Write with AI", title: "Get a draft and set the tone", text: "Say what you want to write, adjust tone and length, and send it when you are ready.", visual: <WriteVisual /> },
  { id: "privacy", tab: "Privacy", title: "Built so your mail stays yours", text: "Your messages stay in Gmail, and what MailFlow saves is encrypted.", visual: <PrivacyVisual /> },
];

function Chevron({ direction }: { direction: "left" | "right" }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="size-5" aria-hidden="true">
      <path d={direction === "left" ? "m15 5-7 7 7 7" : "m9 5 7 7-7 7"} />
    </svg>
  );
}

function FeatureTour() {
  const [index, setIndex] = useState(0);
  const touchStart = useRef<number | null>(null);
  const last = slides.length - 1;
  const go = (next: number) => setIndex(Math.min(last, Math.max(0, next)));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") { event.preventDefault(); go(index - 1); }
    if (event.key === "ArrowRight") { event.preventDefault(); go(index + 1); }
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    if (touchStart.current === null) return;
    const distance = event.changedTouches[0].clientX - touchStart.current;
    touchStart.current = null;
    if (Math.abs(distance) > 45) go(index + (distance < 0 ? 1 : -1));
  };
  const arrow = "grid size-10 place-items-center rounded-full border border-white/25 text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-30";

  return (
    <section aria-roledescription="carousel" aria-label="What MailFlow does" onKeyDown={onKeyDown} className="mt-8 outline-none lg:mt-10">
      <div role="tablist" aria-label="Features" className="flex flex-wrap gap-2">
        {slides.map((slide, position) => (
          <button key={slide.id} type="button" role="tab" id={`tour-tab-${slide.id}`} aria-selected={position === index} aria-controls={`tour-slide-${slide.id}`} onClick={() => go(position)}
            className={`rounded-full border px-3.5 py-1.5 text-[12px] font-bold transition ${position === index ? "border-transparent bg-[#e4e0fb] text-[#2b2270]" : "border-white/25 text-white/80 hover:bg-white/10"}`}>
            {slide.tab}
          </button>
        ))}
      </div>

      <div className="mt-5 overflow-hidden" onTouchStart={(event) => { touchStart.current = event.touches[0].clientX; }} onTouchEnd={onTouchEnd}>
        <div className="flex transition-transform duration-500 ease-out motion-reduce:transition-none" style={{ transform: `translateX(-${index * 100}%)` }}>
          {slides.map((slide, position) => (
            <div key={slide.id} id={`tour-slide-${slide.id}`} role="tabpanel" aria-labelledby={`tour-tab-${slide.id}`} aria-hidden={position !== index}
              className="grid w-full shrink-0 items-center gap-6 pr-1 md:grid-cols-[1fr_1.05fr]">
              <div>
                <h2 className="text-[22px] font-extrabold leading-tight tracking-[-0.02em] text-white sm:text-[26px]">{slide.title}</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-white/75">{slide.text}</p>
              </div>
              <div className="pb-1">{slide.visual}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 flex items-center gap-3">
        <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous feature" className={arrow}><Chevron direction="left" /></button>
        <button type="button" onClick={() => go(index + 1)} disabled={index === last} aria-label="Next feature" className={arrow}><Chevron direction="right" /></button>
        <span className="ml-1 text-[13px] font-semibold text-white/70" aria-live="polite">{index + 1} / {slides.length}</span>
      </div>
    </section>
  );
}

const steps = [
  { title: "Sign in with Google", text: "MailFlow asks for access to read your mail and to send or add things only when you choose." },
  { title: "Add a few details (optional)", text: "In Settings, write your role and organization so Summary fits you." },
  { title: "Open your Daily Briefing", text: "Today’s mail is already sorted. Open Summary, Calendar or Write with AI from the bar at the bottom." },
];

function Wave() {
  return (
    <svg viewBox="0 0 1440 420" preserveAspectRatio="none" aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[34vh] min-h-56 w-full">
      <defs>
        <linearGradient id="welcome-wave-a" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#e0569b" />
          <stop offset="0.5" stopColor="#7a63ec" />
          <stop offset="1" stopColor="#b9aaff" />
        </linearGradient>
        <linearGradient id="welcome-wave-b" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#5944d8" />
          <stop offset="1" stopColor="#e0569b" />
        </linearGradient>
      </defs>
      <path d="M0 150 C 260 40, 470 60, 700 170 S 1160 330, 1440 120 L1440 420 L0 420 Z" fill="url(#welcome-wave-b)" opacity="0.35" />
      <path d="M0 250 C 240 150, 520 130, 760 230 S 1210 360, 1440 230 L1440 420 L0 420 Z" fill="url(#welcome-wave-a)" opacity="0.55" />
    </svg>
  );
}

// Account requests go to Seunghoon (CONTACT_EMAIL); software issues and questions go to Donghyun.
const SUPPORT_EMAIL = "donghyun.lim.2@stonybrook.edu";

const navLink = "text-[13px] font-semibold text-white/80 transition hover:text-white";

export function Welcome({ brand, loginError }: { brand: ReactNode; loginError?: string }) {
  return (
    <main
      className="relative isolate min-h-screen overflow-hidden bg-[#150f33] text-white"
      style={{ backgroundImage: "radial-gradient(circle at 6% 4%, rgba(224,86,155,0.38), transparent 30rem), radial-gradient(circle at 72% 6%, rgba(89,68,216,0.5), transparent 34rem), linear-gradient(165deg, #1d1448 0%, #150f33 62%)" }}
    >
      <Wave />
      <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-6 py-6 sm:px-10 lg:px-14">
        <header className="flex items-center justify-between gap-4">
          {brand}
          <nav aria-label="Site" className="flex items-center gap-5">
            <Link href="/privacy" className={`${navLink} hidden sm:inline`}>Privacy</Link>
            <Link href="/terms" className={`${navLink} hidden sm:inline`}>Terms</Link>
            <Link href="/demo" className="rounded-xl border border-white/70 px-4 py-2 text-[13px] font-bold text-white transition hover:bg-white/10">Try the demo</Link>
          </nav>
        </header>

        <div className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-[1.3fr_1fr] lg:gap-14 lg:py-8">
          <div className="min-w-0">
            <h1 className="text-[44px] font-extrabold leading-[1.05] tracking-[-0.04em] sm:text-[60px]">Welcome</h1>
            <p className="mt-2 text-[22px] font-bold leading-snug tracking-[-0.02em] sm:text-[26px]">
              Your inbox, sorted by what <span className="rounded-md bg-[#e4e0fb] px-1.5 text-[#2b2270] [box-decoration-break:clone]">needs you today</span>.
            </p>
            <p className="mt-4 max-w-xl text-[16px] leading-relaxed text-white/75">MailFlow AI sits on top of your Gmail. It sorts the day’s mail, pulls out deadlines and replies, and helps you write back. Flip through what it does.</p>
            <FeatureTour />
          </div>

          <section aria-labelledby="welcome-signin" className="mx-auto w-full max-w-md rounded-[28px] border border-white/20 bg-white/10 p-7 shadow-[0_24px_60px_rgba(8,6,30,0.45)] backdrop-blur-xl sm:p-8">
            <div className="mx-auto grid size-16 place-items-center rounded-full bg-white/15 text-white" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-8">
                <rect x="3" y="5" width="18" height="14" rx="3" />
                <path d="m4 7.5 8 5.5 8-5.5" />
              </svg>
            </div>
            <h2 id="welcome-signin" className="mt-5 text-center text-[26px] font-extrabold tracking-[-0.03em]">Sign in</h2>
            <p className="mt-2 text-center text-[14px] leading-relaxed text-white/70">Use your Google account. MailFlow never sees or stores your password.</p>
            <div className="[&>div>a]:mt-6 [&>div>a]:flex [&>div>a]:w-full [&>div>a]:justify-center [&>div>a]:py-3.5 [&>div>a]:shadow-[0_8px_24px_rgba(89,68,216,0.45)]">
              <GoogleLoginButton initialError={loginError} />
            </div>

            <p className="mt-5 rounded-xl bg-white/10 px-4 py-3 text-[12.5px] leading-relaxed text-white/75">
              MailFlow is an early release, so sign-in is open to registered test users. If Google says access is blocked for your account, email{" "}
              <a href={`mailto:${CONTACT_EMAIL}`} className="font-bold text-[#d9d2ff] underline-offset-2 hover:underline">{CONTACT_EMAIL}</a> and we will add you.
              For software issues or questions, email{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-bold text-[#d9d2ff] underline-offset-2 hover:underline">{SUPPORT_EMAIL}</a>.
            </p>

            <div className="mt-6 border-t border-white/15 pt-5">
              <h3 className="text-[15px] font-extrabold tracking-[-0.01em]">New here? How to start</h3>
              <ol className="mt-3 space-y-3">
                {steps.map((step, position) => (
                  <li key={step.title} className="flex gap-3">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white/15 text-[12px] font-extrabold">{position + 1}</span>
                    <span>
                      <span className="block text-[14px] font-bold">{step.title}</span>
                      <span className="block text-[12.5px] leading-relaxed text-white/65">{step.text}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        </div>

        <footer className="pb-2 text-[12px] leading-relaxed text-white/80">
          <p>AI features use the Gemini API free plan. See the <Link href="/privacy" className="underline-offset-2 hover:underline">Privacy Policy</Link> for how content sent to it is handled. <Link href="/terms" className="underline-offset-2 hover:underline">Terms of Service</Link></p>
        </footer>
      </div>
    </main>
  );
}

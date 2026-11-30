"use client";

import { type MouseEvent, useEffect, useState } from "react";
import { googleLoginError } from "@/lib/google-login";

/**
 * "Log in with Google" as a plain link: this tab goes to Google's account chooser and
 * comes back to MailFlow signed in (/api/google/callback sets the session and redirects
 * to /). A login that fails comes back as /?error=..., shown here as `initialError`.
 */
export function GoogleLoginButton({ initialError }: { initialError?: string }) {
  const [leaving, setLeaving] = useState(false);
  const error = initialError ? googleLoginError(initialError) : "";

  // The error is shown once: take ?error= out of the address so a reload starts clean.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("error")) return;
    url.searchParams.delete("error");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  // Coming back with the browser's Back button can restore this page as it was left;
  // the button then has to be usable again.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => { if (event.persisted) setLeaving(false); };
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  function login(event: MouseEvent<HTMLAnchorElement>) {
    if (leaving) { event.preventDefault(); return; } // One trip to Google at a time.
    // Modified clicks (open in a new tab, etc.) keep their usual meaning.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setLeaving(true);
  }

  return (
    <div>
      <a href="/api/google/connect" onClick={login} aria-disabled={leaving} className="mt-7 inline-flex items-center gap-3 rounded-xl bg-[#5944d8] px-6 py-3 text-sm font-bold text-white transition hover:bg-[#4936c2] aria-disabled:opacity-60">
        {leaving ? "Opening Google…" : "Log in with Google"}
      </a>
      {error && !leaving && <p role="alert" className="mt-4 rounded-xl bg-mail-danger-tint p-3 text-sm text-mail-danger">{error}</p>}
    </div>
  );
}

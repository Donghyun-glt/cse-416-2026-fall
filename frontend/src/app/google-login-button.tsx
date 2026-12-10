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
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-white" aria-hidden="true"><GoogleMark /></span>
        {leaving ? "Opening Google…" : "Log in with Google"}
      </a>
      {error && !leaving && <p role="alert" className="mt-4 rounded-xl bg-mail-danger-tint p-3 text-sm text-mail-danger">{error}</p>}
    </div>
  );
}

/** Google's four-colour "G", on the white disc Google's branding asks for on coloured buttons. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-4">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

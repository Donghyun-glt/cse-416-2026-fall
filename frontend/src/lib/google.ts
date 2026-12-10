import { google } from "googleapis";

export const GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";

export const GMAIL_MODIFY_SCOPE =
  "https://www.googleapis.com/auth/gmail.modify";

export const CALENDAR_EVENTS_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";

export const GOOGLE_PROFILE_SCOPES = ["openid", "email", "profile"];

export function createGoogleOAuthClient() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = process.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(
      "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI must be configured.",
    );
  }

  return new google.auth.OAuth2(clientId, clientSecret, redirectUri);
}


// ----- Which Google services MailFlow may use -----
// Gmail and Calendar are granted separately: on Google's consent screen, through the
// Settings window, or by the user on their Google Account page. Code asks the token what
// it holds instead of assuming both.

export const GOOGLE_SERVICE_SCOPES = {
  gmail: GMAIL_MODIFY_SCOPE,
  calendar: CALENDAR_EVENTS_SCOPE,
} as const;

export type GoogleService = keyof typeof GOOGLE_SERVICE_SCOPES;
export type GoogleAccess = Record<GoogleService, boolean>;
export const GOOGLE_SERVICES = Object.keys(GOOGLE_SERVICE_SCOPES) as GoogleService[];

/** "gmail,calendar" (from a URL or a request) as a list of known services; unknown names are dropped. */
export function parseGoogleServices(value: unknown): GoogleService[] {
  const names = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [];
  return GOOGLE_SERVICES.filter((service) => names.some((name) => String(name).trim() === service));
}

/** What a granted scope list allows. An unknown list (old sessions) is taken as everything. */
export function accessFromScopes(scopes: readonly string[]): GoogleAccess {
  if (scopes.length === 0) return { gmail: true, calendar: true };
  return { gmail: scopes.includes(GMAIL_MODIFY_SCOPE), calendar: scopes.includes(CALENDAR_EVENTS_SCOPE) };
}

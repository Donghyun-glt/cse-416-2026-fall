import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import {
  createGoogleOAuthClient,
  GOOGLE_PROFILE_SCOPES,
  GOOGLE_SERVICE_SCOPES,
  parseGoogleServices,
} from "@/lib/google";

const COOKIE = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 10 * 60,
};

/**
 * GET /api/google/connect                 Sign in with what the user allowed before.
 * GET /api/google/connect?services=a,b    Google's consent page for those services.
 *
 * Plain sign-in asks only for the profile; include_granted_scopes brings back the Gmail and
 * Calendar access the user chose earlier, so Google shows its account chooser and no consent
 * page. The callback sends a first-time user (nothing granted yet) on to the consent page.
 * `services` always shows the consent page, which is also what hands out a refresh token.
 * `hint` (an email) skips the account chooser when the account is already known.
 */
export async function GET(request: NextRequest) {
  const state = randomBytes(32).toString("hex");
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
    const url = new URL("/", request.url);
    url.searchParams.set("error", "oauth_not_configured");
    return NextResponse.redirect(url);
  }
  if (!process.env.DATABASE_URL?.trim() || !process.env.SESSION_SECRET?.trim()) {
    const url = new URL("/", request.url);
    url.searchParams.set("error", "storage_not_configured");
    return NextResponse.redirect(url);
  }
  const asked = request.nextUrl.searchParams.get("services");
  const services = asked === null ? [] : parseGoogleServices(asked);
  const consent = asked !== null;
  const hint = request.nextUrl.searchParams.get("hint")?.trim() ?? "";
  const oauth2Client = createGoogleOAuthClient();
  const authorizationUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: consent ? (hint ? "consent" : "select_account consent") : "select_account",
    include_granted_scopes: true,
    scope: [...services.map((service) => GOOGLE_SERVICE_SCOPES[service]), ...GOOGLE_PROFILE_SCOPES],
    ...(hint ? { login_hint: hint } : {}),
    state,
  });

  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set("gmail_oauth_state", state, COOKIE);
  // What this trip asked for: the callback reports a service left unticked on the consent
  // page, and finishes a plain sign-in that turns out to need the consent page.
  response.cookies.set("gmail_oauth_services", consent ? services.join(",") || "none" : "", COOKIE);

  return response;
}

import { randomBytes } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import {
  createGoogleOAuthClient,
  GOOGLE_PROFILE_SCOPES,
  GOOGLE_SERVICE_SCOPES,
  GOOGLE_SERVICES,
  parseGoogleServices,
} from "@/lib/google";

/**
 * GET /api/google/connect[?services=gmail,calendar]
 * Sends this tab to Google's consent screen. Without `services` it asks for Gmail and
 * Calendar; with it, only those (to add one service later, or to sign back in with only
 * the services the user kept after removing one in Settings). Services granted earlier are
 * kept (include_granted_scopes), so adding Calendar never drops Gmail.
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
  const services = asked === null ? GOOGLE_SERVICES : parseGoogleServices(asked);
  const oauth2Client = createGoogleOAuthClient();
  const authorizationUrl = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "select_account consent",
    include_granted_scopes: true,
    scope: [...services.map((service) => GOOGLE_SERVICE_SCOPES[service]), ...GOOGLE_PROFILE_SCOPES],
    state,
  });

  const response = NextResponse.redirect(authorizationUrl);
  response.cookies.set("gmail_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 10 * 60,
  });

  // What this trip asked for, so the callback can tell the user if Google's page came back
  // without it (Google shows each service as a checkbox the user must tick).
  response.cookies.set("gmail_oauth_services", services.join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 10 * 60,
  });

  return response;
}


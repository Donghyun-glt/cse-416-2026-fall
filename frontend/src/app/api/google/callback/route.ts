import { type NextRequest, NextResponse } from "next/server";
import { GOOGLE_SERVICE_SCOPES, createGoogleOAuthClient, parseGoogleServices } from "@/lib/google";
import { createGmailSession } from "@/lib/gmail-session";

function redirectAfterLogin(request: NextRequest, error?: string, missed: string[] = []) {
  const url = new URL("/", request.url);
  if (error) url.searchParams.set("error", error);
  if (missed.length) url.searchParams.set("missed", missed.join(","));
  const response = NextResponse.redirect(url);
  response.cookies.delete("gmail_oauth_state");
  response.cookies.delete("gmail_oauth_services");
  return response;
}

export async function GET(request: NextRequest) {
  const error = request.nextUrl.searchParams.get("error");
  const code = request.nextUrl.searchParams.get("code");
  const returnedState = request.nextUrl.searchParams.get("state");
  const savedState = request.cookies.get("gmail_oauth_state")?.value;

  if (!returnedState || !savedState || returnedState !== savedState) {
    return redirectAfterLogin(request, "invalid_oauth_state");
  }
  if (error) return redirectAfterLogin(request, error);
  if (!code) return redirectAfterLogin(request, "invalid_oauth_state");

  try {
    const oauth2Client = createGoogleOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    const session = await createGmailSession(tokens);

    // Services asked for but left unticked on Google's consent page: signed in without them,
    // and the app says so instead of quietly showing them as off.
    const granted = tokens.scope?.split(" ") ?? [];
    const asked = parseGoogleServices(request.cookies.get("gmail_oauth_services")?.value ?? "");
    const missed = tokens.scope ? asked.filter((service) => !granted.includes(GOOGLE_SERVICE_SCOPES[service])) : [];

    const response = redirectAfterLogin(request, undefined, missed);
    response.cookies.set("gmail_session", session, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch (oauthError) {
    console.error("Google OAuth callback failed", oauthError);
    return redirectAfterLogin(request, "token_exchange_failed");
  }
}


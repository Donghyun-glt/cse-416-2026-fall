import { type NextRequest, NextResponse } from "next/server";
import type { Credentials } from "google-auth-library";
import { GOOGLE_SERVICE_SCOPES, GOOGLE_SERVICES, createGoogleOAuthClient, parseGoogleServices } from "@/lib/google";
import { attachGmailSessionToUser, createGmailSession } from "@/lib/gmail-session";
import { deleteRefreshToken, loadRefreshToken, saveRefreshToken } from "@/lib/google-grant";
import { upsertUser } from "@/lib/mailflow-db";

function clearAttempt(response: NextResponse) {
  response.cookies.delete("gmail_oauth_state");
  response.cookies.delete("gmail_oauth_services");
  return response;
}

function redirectAfterLogin(request: NextRequest, error?: string, missed: string[] = []) {
  const url = new URL("/", request.url);
  if (error) url.searchParams.set("error", error);
  if (missed.length) url.searchParams.set("missed", missed.join(","));
  return clearAttempt(NextResponse.redirect(url));
}

/** The signed-in account's address, from the ID token Google returns for the openid scope. */
async function accountEmail(client: ReturnType<typeof createGoogleOAuthClient>, tokens: Credentials) {
  if (!tokens.id_token) return "";
  try {
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID });
    return ticket.getPayload()?.email ?? "";
  } catch {
    return "";
  }
}

/** Whether a kept refresh token still works (the grant may have been removed at Google since). */
async function stillValid(refreshToken: string) {
  try {
    const client = createGoogleOAuthClient();
    client.setCredentials({ refresh_token: refreshToken });
    return Boolean((await client.getAccessToken()).token);
  } catch {
    return false;
  }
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

  // "" (or no cookie from an older tab): a plain sign-in with the user's earlier choices.
  // Otherwise the consent page was shown for these services ("none": profile only).
  const askedCookie = request.cookies.get("gmail_oauth_services")?.value ?? "";
  const plainSignIn = askedCookie === "";

  try {
    const oauth2Client = createGoogleOAuthClient();
    const { tokens } = await oauth2Client.getToken(code);
    const scopes = tokens.scope?.split(" ") ?? [];
    const granted = tokens.scope ? GOOGLE_SERVICES.filter((service) => scopes.includes(GOOGLE_SERVICE_SCOPES[service])) : GOOGLE_SERVICES;

    // Google gives a refresh token only on its consent page. Keep the newest one per user so
    // the next sign-in can skip that page; a sign-in that skipped it uses the kept one.
    const email = await accountEmail(oauth2Client, tokens);
    const userId = email ? await upsertUser(email) : null;
    if (userId && tokens.refresh_token) {
      await saveRefreshToken(userId, tokens.refresh_token);
    } else if (userId) {
      const kept = await loadRefreshToken(userId);
      if (kept && await stillValid(kept)) tokens.refresh_token = kept;
      else if (kept) await deleteRefreshToken(userId).catch(() => {});
    }

    // A plain sign-in that cannot stand on its own goes on to the consent page: a new user
    // (nothing granted yet, so they choose Gmail and Calendar now), or no usable refresh token.
    if (plainSignIn && (granted.length === 0 || !tokens.refresh_token)) {
      const next = new URL("/api/google/connect", request.url);
      next.searchParams.set("services", (granted.length ? granted : GOOGLE_SERVICES).join(","));
      if (email) next.searchParams.set("hint", email);
      return clearAttempt(NextResponse.redirect(next));
    }

    const session = await createGmailSession(tokens);
    if (userId) await attachGmailSessionToUser(session, userId);

    // Services asked for on the consent page but left unticked: the app says they are off.
    const missed = plainSignIn ? [] : parseGoogleServices(askedCookie).filter((service) => !granted.includes(service));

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

import { type NextRequest, NextResponse } from "next/server";
import { createGoogleOAuthClient, GOOGLE_SERVICES } from "@/lib/google";
import { deleteGmailSession, getGmailSessionWithUser } from "@/lib/gmail-session";
import { deleteRefreshToken } from "@/lib/google-grant";

function errorStatus(error: unknown) {
  if (!error || typeof error !== "object") return undefined;
  const value = error as { code?: unknown; response?: { status?: unknown } };
  if (typeof value.response?.status === "number") return value.response.status;
  return typeof value.code === "number" ? value.code : Number(value.code) || undefined;
}

/**
 * POST /api/google/disconnect
 * Settings → "Change Google access": starts the user's Google access over. MailFlow's grant
 * is revoked at Google (all of it: Google cannot take back one scope), the refresh token kept
 * for sign-in is deleted, and this session ends. `next` is Google's consent page asking for
 * Gmail and Calendar afresh, where the user ticks the ones they want. Answers 502 when Google
 * could not be reached, and then changes nothing, so the user is never told access was
 * removed when it was not.
 */
export async function POST(request: NextRequest) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return NextResponse.json({ error: "invalid_disconnect_origin" }, { status: 403 });
  }

  const sessionId = request.cookies.get("gmail_session")?.value;

  try {
    const found = sessionId ? await getGmailSessionWithUser(sessionId) : undefined;
    const tokens = found?.tokens;
    // The refresh token stands for the whole grant; revoking it also ends its access tokens.
    const token = tokens?.refresh_token ?? tokens?.access_token;
    if (token) {
      try {
        await createGoogleOAuthClient().revokeToken(token);
      } catch (error) {
        // 400 is Google's "invalid_token": the grant is already gone (removed on the Google
        // Account page, or expired). Anything else means it may still be there.
        if (errorStatus(error) !== 400) throw error;
      }
    }
    if (found?.userId) await deleteRefreshToken(found.userId);
    if (sessionId) await deleteGmailSession(sessionId);
  } catch (error) {
    console.error("Could not revoke Google access", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "revoke_failed" }, { status: 502 });
  }

  const next = `/api/google/connect?services=${GOOGLE_SERVICES.join(",")}`;
  const response = NextResponse.json({ next }, { headers: { "Cache-Control": "no-store" } });
  for (const name of ["gmail_session", "gmail_oauth_state"]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
  }
  return response;
}

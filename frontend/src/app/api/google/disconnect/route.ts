import { type NextRequest, NextResponse } from "next/server";
import { createGoogleOAuthClient, parseGoogleServices } from "@/lib/google";
import { deleteGmailSession, getGmailSession } from "@/lib/gmail-session";

function errorStatus(error: unknown) {
  if (!error || typeof error !== "object") return undefined;
  const value = error as { code?: unknown; response?: { status?: unknown } };
  if (typeof value.response?.status === "number") return value.response.status;
  return typeof value.code === "number" ? value.code : Number(value.code) || undefined;
}

/**
 * POST /api/google/disconnect  { keep?: ["gmail" | "calendar"] }
 * Takes back what the user granted MailFlow, at Google itself, and signs them out here.
 *
 * Google cannot revoke one scope of a grant: revoking ends all of MailFlow's access. So
 * removing only Gmail or only Calendar is revoke-everything, then sign in again for what
 * the user keeps: `next` is the consent screen for exactly those services, or "/" when
 * nothing is kept. Answers 502 when Google could not be reached, and then keeps the
 * session, so the user is never told access was removed when it was not.
 */
export async function POST(request: NextRequest) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") {
    return NextResponse.json({ error: "invalid_disconnect_origin" }, { status: 403 });
  }

  const body = await request.json().catch(() => ({})) as { keep?: unknown };
  const keep = parseGoogleServices(body.keep);
  const sessionId = request.cookies.get("gmail_session")?.value;

  try {
    const tokens = sessionId ? await getGmailSession(sessionId) : undefined;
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
    if (sessionId) await deleteGmailSession(sessionId);
  } catch (error) {
    console.error("Could not revoke Google access", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "revoke_failed" }, { status: 502 });
  }

  const next = keep.length ? `/api/google/connect?services=${keep.join(",")}` : "/";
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

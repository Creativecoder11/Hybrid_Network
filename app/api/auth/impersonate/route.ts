import { NextResponse, type NextRequest } from "next/server";
import { consumeStartHandoff } from "@/lib/auth/impersonation";

// Customer domain of a subdomain-split deployment: the admin domain sends the
// browser here with a 60-second, single-use token to start a read-only
// "Preview as Customer" session. /api routes bypass proxy.ts (see its matcher),
// so this is reachable before any session exists on this domain.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const destination = await consumeStartHandoff(request.nextUrl.searchParams.get("token"));
  const response = NextResponse.redirect(new URL(destination, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

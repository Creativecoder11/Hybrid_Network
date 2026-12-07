import { NextResponse, type NextRequest } from "next/server";
import { consumeExitHandoff } from "@/lib/auth/impersonation";

// Admin domain of a subdomain-split deployment: "Exit Preview" on the customer
// domain sends the browser here with a 60-second, single-use token, and the
// admin lands back on the customer's admin page.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const destination = await consumeExitHandoff(request.nextUrl.searchParams.get("token"));
  const response = NextResponse.redirect(new URL(destination, request.url));
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

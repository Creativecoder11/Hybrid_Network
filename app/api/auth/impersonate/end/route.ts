import { NextResponse, type NextRequest } from "next/server";
import { endPreview } from "@/lib/auth/impersonation";

// Ends a "Preview as Customer" session and returns the admin to the admin
// portal. Used when a preview stops being valid mid-way (requireUser in
// lib/auth/dal.ts redirects here) so the admin isn't signed out.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const destination = await endPreview();
  const response = NextResponse.redirect(new URL(destination, request.url));
  response.headers.set("Cache-Control", "no-store");
  return response;
}

import { NextResponse } from "next/server";
import { buildLoginRedirectUrl } from "@/lib/auth/redirects";
import { signOutCurrentSession } from "@/lib/auth/server";

export async function POST() {
  await signOutCurrentSession();

  return NextResponse.json(
    {
      ok: true,
      redirectTo: buildLoginRedirectUrl(undefined, "signed_out"),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}

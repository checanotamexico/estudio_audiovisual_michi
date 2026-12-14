"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { buildLoginRedirectUrl } from "@/lib/auth/redirects";
import { signOutCurrentSession } from "@/lib/auth/server";

export async function logoutAction(): Promise<never> {
  await signOutCurrentSession();
  revalidatePath("/admin", "layout");
  revalidatePath("/acceso-denegado");
  revalidatePath("/");
  redirect(buildLoginRedirectUrl(undefined, "signed_out"));
}

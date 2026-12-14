import type { NextRequest } from "next/server";
import { handleSessionProxy } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return handleSessionProxy(request);
}

export const config = {
  matcher: [
    /*
     * Excluye recursos estáticos internos de Next.js, íconos y archivos públicos con extensión
     * para evitar sobrecarga innecesaria y no bloquear activos estáticos.
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)",
  ],
};

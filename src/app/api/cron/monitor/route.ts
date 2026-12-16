import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendEmailReport, sendUrgentWhatsApp } from "@/lib/notifications/alerts";

export async function GET(request: Request) {
  // Proteger endpoint con secreto de Cron
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json({ error: "Cron no configurado (CRON_SECRET ausente)." }, { status: 503 });
  }
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${expectedSecret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("mode"); // 'morning_check' (06:45) | 'daily_summary' (20:00)

  const supabase = await createSupabaseServerClient();
  const todayMx = new Date().toLocaleDateString("en-CA", { timeZone: "America/Mexico_City" });

  // Obtener ambos administradores activos (Propietario + Tisbe Ximena Lomelín)
  const { data: admins } = await supabase
    .from("administrators")
    .select("full_name, email, whatsapp_phone")
    .eq("is_active", true);

  const { data: episode } = await supabase
    .from("episodes")
    .select("*")
    .eq("air_date", todayMx)
    .single();

  if (mode === "morning_check") {
    // Regla 06:45 AM: WhatsApp inmediato SOLO si el programa no está listo para aprobación
    const isReady = episode && ["pendiente_aprobacion_final", "aprobado", "publicado"].includes(episode.status);

    if (!isReady) {
      for (const admin of admins ?? []) {
        if (admin.whatsapp_phone) {
          await sendUrgentWhatsApp(admin.whatsapp_phone, "alerta_retraso_emision", [
            todayMx,
            episode?.status ?? "sin_episodio_creado",
          ]);
        }
      }
    }
    return NextResponse.json({ ok: true, mode, isReady });
  }

  if (mode === "daily_summary") {
    // Regla 20:00 PM: Informe diario consolidado con costos y estado
    const { data: costs } = await supabase
      .from("cost_ledger")
      .select("provider, estimated_cost_usd")
      .gte("recorded_at", `${todayMx}T00:00:00-06:00`);

    const totalUsd = (costs ?? []).reduce((acc, c) => acc + Number(c.estimated_cost_usd), 0);
    const emails = (admins ?? []).map((a) => a.email);

    if (emails.length > 0) {
      await sendEmailReport(
        emails,
        `Informe Diario El Michinoticiero — ${todayMx}`,
        `<h2>Resumen Operativo (${todayMx})</h2>
         <p><strong>Estado de emisión:</strong> ${episode?.status ?? "Sin emisión"}</p>
         <p><strong>Gasto IA/Infraestructura hoy:</strong> $${totalUsd.toFixed(4)} USD</p>`
      );
    }
    return NextResponse.json({ ok: true, mode, totalUsd });
  }

  return NextResponse.json({ error: "Modo inválido" }, { status: 400 });
}

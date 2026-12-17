import { NextResponse } from "next/server";
import type { MonitorTask } from "@/lib/cron/monitor";

function authorized(request: Request): boolean {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  return Boolean(expectedSecret && request.headers.get("authorization") === `Bearer ${expectedSecret}`);
}

async function handler(request: Request) {
  if (!process.env.CRON_SECRET?.trim()) return NextResponse.json({ error: "Cron no configurado (CRON_SECRET ausente)." }, { status: 503 });
  if (!authorized(request)) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const task = (new URL(request.url).searchParams.get("task") ?? "critical_whatsapp") as MonitorTask;
  if (task !== "critical_whatsapp" && task !== "daily_report") return NextResponse.json({ error: "Tarea de monitor inválida." }, { status: 400 });
  try {
    const { runMonitor } = await import("@/lib/cron/monitor");
    return NextResponse.json(await runMonitor(task));
  } catch (error) {
    return NextResponse.json({ error: `Monitor desactivado por configuración incompleta: ${error instanceof Error ? error.message : "Monitor no disponible."}` }, { status: 503 });
  }
}

export const GET = handler;
export const POST = handler;

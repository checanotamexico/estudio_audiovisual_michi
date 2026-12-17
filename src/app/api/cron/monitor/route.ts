import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "Cron no configurado (CRON_SECRET ausente)." },
      { status: 503 },
    );
  }
  if (request.headers.get("authorization") !== `Bearer ${expectedSecret}`) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  // admin_profiles no almacena destinatarios de notificaciones y las tablas
  // legacy administrators/episodes no existen en el esquema versionado.
  return NextResponse.json(
    { error: "Monitor desactivado: falta un modelo aprobado de contactos y alertas." },
    { status: 503 },
  );
}

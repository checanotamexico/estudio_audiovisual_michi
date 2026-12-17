import { NextResponse } from "next/server";
import { executeAuthorizedDistribution } from "@/lib/distribution/publisher";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "Cron no configurado." }, { status: 503 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  try {
    const results = await executeAuthorizedDistribution("latest");
    return NextResponse.json({ results });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Distribución no disponible." }, { status: 503 });
  }
}

import { sendEmailReport, sendUrgentWhatsAppToRecipients, type NotificationRecipient } from "@/lib/notifications/alerts";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

type MonitorClient = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown[] | null; error: { message: string } | null }>;
  from: (table: string) => MonitorQuery;
};

type MonitorQueryResult = { data: unknown[] | null; error: { message: string } | null };

type MonitorQuery = {
  select: (columns: string) => MonitorQuery;
  order: (column: string, options: { ascending: boolean }) => MonitorQuery;
  limit: (count: number) => MonitorQuery;
  maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }>;
  gte: (column: string, value: string) => MonitorQuery;
} & PromiseLike<MonitorQueryResult>;

export type MonitorTask = "critical_whatsapp" | "daily_report";

function html(value: unknown): string {
  return String(value ?? "").replace(/[&<>\"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[character] ?? character);
}

async function activeRecipients(client: MonitorClient, channel: "email" | "whatsapp") {
  const { data, error } = await client.rpc("list_active_notification_recipients", { p_channel: channel });
  if (error) throw new Error(`No se pudieron consultar los contactos de administradores: ${error.message}`);
  return (data ?? []) as NotificationRecipient[];
}

async function latestEdition(client: MonitorClient) {
  const { data, error } = await client.from("editions").select("id, code, title, status, broadcast_date").order("broadcast_date", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`No se pudo consultar la edición diaria: ${error.message}`);
  return data as { id: string; code: string; title: string; status: string; broadcast_date: string } | null;
}

export async function runMonitor(task: MonitorTask) {
  const client = createSupabaseAdminClient() as unknown as MonitorClient;
  const edition = await latestEdition(client);
  if (task === "critical_whatsapp") {
    if (edition?.status === "awaiting_final_approval") return { task, alerted: false, status: edition.status, sent: 0, failures: [] };
    const recipients = await activeRecipients(client, "whatsapp");
    const result = await sendUrgentWhatsAppToRecipients(recipients, process.env.WHATSAPP_CRITICAL_TEMPLATE ?? "episodio_no_listo", [edition?.code ?? "sin-edicion", edition?.status ?? "sin-estado"]);
    return { task, alerted: true, status: edition?.status ?? "missing", ...result };
  }
  const recipients = await activeRecipients(client, "email");
  const { data: costs } = await client.from("cost_ledger").select("cost_usd").gte("incurred_at", new Date(new Date().setHours(0, 0, 0, 0)).toISOString());
  const costRows = (costs ?? []) as Array<{ cost_usd?: number }>;
  const totalCost = costRows.reduce<number>((sum, row) => sum + Number(row.cost_usd ?? 0), 0);
  const subject = `Informe diario El Michinoticiero · ${edition?.code ?? "sin edición"}`;
  const body = `<h1>${html(subject)}</h1><p>Estado: <strong>${html(edition?.status ?? "sin edición")}</strong></p><p>Fecha de emisión: ${html(edition?.broadcast_date ?? "—")}</p><p>Gasto acumulado del día: $${totalCost.toFixed(4)} USD</p>`;
  await sendEmailReport(recipients.map((recipient) => recipient.email), subject, body);
  return { task, emailed: true, recipients: recipients.length, status: edition?.status ?? "missing", totalCostUsd: totalCost };
}

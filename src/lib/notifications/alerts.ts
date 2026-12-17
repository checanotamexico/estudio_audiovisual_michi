import "server-only";

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta la variable obligatoria ${name}.`);
  return value;
}

export async function sendEmailReport(to: string[], subject: string, htmlBody: string) {
  const apiKey = requireEnv("RESEND_API_KEY");
  const from = requireEnv("RESEND_FROM_EMAIL");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to,
      subject,
      html: htmlBody,
    }),
  });
  if (!res.ok) throw new Error(`Error Resend: ${await res.text()}`);
}

export async function sendUrgentWhatsApp(phoneE164: string, templateName: string, bodyParams: string[]) {
  const phoneNumberId = requireEnv("WHATSAPP_PHONE_NUMBER_ID");
  const apiVersion = requireEnv("WHATSAPP_GRAPH_API_VERSION");
  const accessToken = requireEnv("WHATSAPP_ACCESS_TOKEN");
  const res = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: phoneE164, // Ej: "5217220000000"
      type: "template",
      template: {
        name: templateName, // Plantilla aprobada en Meta Business
        language: { code: "es_MX" },
        components: [
          {
            type: "body",
            parameters: bodyParams.map((text) => ({ type: "text", text })),
          },
        ],
      },
    }),
  });
  if (!res.ok) throw new Error(`Error WhatsApp Cloud API: ${await res.text()}`);
}

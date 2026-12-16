import "server-only";

export async function sendEmailReport(to: string[], subject: string, htmlBody: string) {
  const res = await fetch("https://resend.com", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "El Michinoticiero <estudio@tudominio.com>", // O onboarding@resend.dev en pruebas
      to,
      subject,
      html: htmlBody,
    }),
  });
  if (!res.ok) throw new Error(`Error Resend: ${await res.text()}`);
}

export async function sendUrgentWhatsApp(phoneE164: string, templateName: string, bodyParams: string[]) {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const res = await fetch(`https://facebook.com{phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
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

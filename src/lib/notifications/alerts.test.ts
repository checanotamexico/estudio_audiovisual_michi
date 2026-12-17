import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { sendEmailReport, sendUrgentWhatsApp } from "./alerts";

describe("notification provider endpoints", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("uses Resend's email API and requires an explicit sender", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("RESEND_FROM_EMAIL", "Studio <test@example.invalid>");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await sendEmailReport(["recipient@example.invalid"], "subject", "body");

    expect(fetchMock).toHaveBeenCalledWith("https://api.resend.com/emails", expect.any(Object));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).from).toBe("Studio <test@example.invalid>");
  });

  it("requires WhatsApp version and credentials and uses Graph API", async () => {
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "12345");
    vi.stubEnv("WHATSAPP_GRAPH_API_VERSION", "v99.0");
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "test-token");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);

    await sendUrgentWhatsApp("+15555550123", "test_template", []);

    expect(fetchMock).toHaveBeenCalledWith(
      "https://graph.facebook.com/v99.0/12345/messages",
      expect.any(Object),
    );
  });

  it("fails closed when the Resend sender is not configured", async () => {
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("RESEND_FROM_EMAIL", "");
    await expect(sendEmailReport([], "subject", "body")).rejects.toThrow("RESEND_FROM_EMAIL");
  });
});

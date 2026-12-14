import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  EnvConfigurationError,
  getPublicEnv,
  getRequiredSupabasePublicEnv,
  isPublicSupabaseConfigured,
  parsePublicEnv,
  publicEnv,
} from "@/lib/env";
import {
  assertServerEnvironment,
  getRequiredSupabaseAdminEnv,
  getServerEnv,
  isSupabaseAdminConfigured,
  parseServerEnv,
} from "@/lib/env.server";

function createFakeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.fake_signature_for_unit_tests`;
}

const VALID_URL = "https://exampleproject.supabase.co";
const FAKE_ANON_JWT = createFakeJwt({ role: "anon", iss: "supabase" });
const FAKE_SERVICE_JWT = createFakeJwt({ role: "service_role", iss: "supabase" });
const FAKE_PUBLISHABLE_KEY = "sb_publishable_unit_test_key_value";
const FAKE_SECRET_KEY = "sb_secret_unit_test_key_value";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public environment configuration (src/lib/env.ts)", () => {
  it("normalizes empty and whitespace values to undefined", () => {
    expect(
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "   ",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
      }),
    ).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: undefined,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
    });
  });

  it("accepts valid HTTPS Supabase URL with anon JWT or publishable key", () => {
    expect(
      getRequiredSupabasePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: `  ${VALID_URL}  `,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON_JWT,
      }),
    ).toEqual({
      url: VALID_URL,
      anonKey: FAKE_ANON_JWT,
    });

    expect(
      getRequiredSupabasePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
      }),
    ).toEqual({
      url: VALID_URL,
      anonKey: FAKE_PUBLISHABLE_KEY,
    });
  });

  it("allows HTTP only for local development hosts", () => {
    expect(
      getRequiredSupabasePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
      }).url,
    ).toBe("http://127.0.0.1:54321");

    expect(
      getRequiredSupabasePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
      }).url,
    ).toBe("http://localhost:54321");

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "http://exampleproject.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
      }),
    ).toThrow(EnvConfigurationError);
  });

  it("rejects malformed URLs, embedded credentials, and placeholder values", () => {
    expect(() =>
      parsePublicEnv({ NEXT_PUBLIC_SUPABASE_URL: "not-a-valid-url" }),
    ).toThrow(EnvConfigurationError);

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "https://user:pass@exampleproject.supabase.co",
      }),
    ).toThrow(EnvConfigurationError);

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: "https://YOUR_PROJECT_REF.supabase.co",
      }),
    ).toThrow(EnvConfigurationError);

    expect(() =>
      parsePublicEnv({
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY",
      }),
    ).toThrow(EnvConfigurationError);
  });

  it("blocks service_role JWT and sb_secret_ keys from NEXT_PUBLIC_SUPABASE_ANON_KEY without leaking values", () => {
    for (const secretKey of [FAKE_SERVICE_JWT, FAKE_SECRET_KEY]) {
      let caught: unknown;
      try {
        parsePublicEnv({
          NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: secretKey,
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(EnvConfigurationError);
      expect((caught as Error).message).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY");
      expect((caught as Error).message).not.toContain(secretKey);
    }
  });

  it("reports missing required public variables clearly", () => {
    expect(() =>
      getRequiredSupabasePublicEnv({
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      }),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL.*NEXT_PUBLIC_SUPABASE_ANON_KEY/);

    expect(
      isPublicSupabaseConfigured({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      }),
    ).toBe(false);

    expect(
      isPublicSupabaseConfigured({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
      }),
    ).toBe(true);
  });

  it("reads process.env lazily through getPublicEnv and publicEnv", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", FAKE_PUBLISHABLE_KEY);

    expect(getPublicEnv()).toEqual({
      NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
    });
    expect(publicEnv.NEXT_PUBLIC_SUPABASE_URL).toBe(VALID_URL);
    expect(publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe(FAKE_PUBLISHABLE_KEY);
  });
});

describe("server-only environment configuration (src/lib/env.server.ts)", () => {
  it("accepts valid service_role JWT or sb_secret_ key on the server", () => {
    expect(
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SERVICE_JWT,
      }),
    ).toEqual({
      url: VALID_URL,
      serviceRoleKey: FAKE_SERVICE_JWT,
    });

    expect(
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: FAKE_PUBLISHABLE_KEY,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY,
      }),
    ).toEqual({
      url: VALID_URL,
      serviceRoleKey: FAKE_SECRET_KEY,
    });
  });

  it("rejects placeholder values, public keys, or keys matching NEXT_PUBLIC_SUPABASE_ANON_KEY", () => {
    expect(() =>
      parseServerEnv({
        SUPABASE_SERVICE_ROLE_KEY: "YOUR_SUPABASE_SERVICE_ROLE_KEY",
      }),
    ).toThrow(EnvConfigurationError);

    for (const invalidKey of [FAKE_ANON_JWT, FAKE_PUBLISHABLE_KEY]) {
      let caught: unknown;
      try {
        parseServerEnv({
          SUPABASE_SERVICE_ROLE_KEY: invalidKey,
        });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(EnvConfigurationError);
      expect((caught as Error).message).not.toContain(invalidKey);
    }

    expect(() =>
      parseServerEnv({
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "opaque-shared-token",
        SUPABASE_SERVICE_ROLE_KEY: "opaque-shared-token",
      }),
    ).toThrow(/no puede coincidir/);
  });

  it("reports missing admin variables and reflects isSupabaseAdminConfigured accurately", () => {
    expect(() =>
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        SUPABASE_SERVICE_ROLE_KEY: undefined,
      }),
    ).toThrow(/NEXT_PUBLIC_SUPABASE_URL.*SUPABASE_SERVICE_ROLE_KEY/);

    expect(
      isSupabaseAdminConfigured({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        SUPABASE_SERVICE_ROLE_KEY: undefined,
      }),
    ).toBe(false);

    expect(
      isSupabaseAdminConfigured({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY,
      }),
    ).toBe(true);
  });

  it("rejects invalid or placeholder URLs and reads process.env when source is omitted in getRequiredSupabaseAdminEnv", () => {
    expect(() =>
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: "http://exampleproject.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY,
      }),
    ).toThrow(EnvConfigurationError);

    expect(() =>
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: "https://YOUR_PROJECT_REF.supabase.co",
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY,
      }),
    ).toThrow(EnvConfigurationError);

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", FAKE_PUBLISHABLE_KEY);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", FAKE_SECRET_KEY);

    expect(getRequiredSupabaseAdminEnv()).toEqual({
      url: VALID_URL,
      serviceRoleKey: FAKE_SECRET_KEY,
    });
  });

  it("blocks access to server-only env helpers when running in a browser or Web Worker context", () => {
    vi.stubGlobal("window", {});

    expect(() => assertServerEnvironment("testContext")).toThrow(EnvConfigurationError);
    expect(() => parseServerEnv({ SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY })).toThrow(
      EnvConfigurationError,
    );
    expect(() => getServerEnv({ SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY })).toThrow(
      EnvConfigurationError,
    );
    expect(() =>
      getRequiredSupabaseAdminEnv({
        NEXT_PUBLIC_SUPABASE_URL: VALID_URL,
        SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY,
      }),
    ).toThrow(EnvConfigurationError);
    expect(() => isSupabaseAdminConfigured()).toThrow(EnvConfigurationError);

    vi.unstubAllGlobals();
    vi.stubGlobal("WorkerGlobalScope", function WorkerGlobalScope() {});
    expect(() => assertServerEnvironment("workerContext")).toThrow(EnvConfigurationError);
    expect(() => parseServerEnv({ SUPABASE_SERVICE_ROLE_KEY: FAKE_SECRET_KEY })).toThrow(
      EnvConfigurationError,
    );
  });
});

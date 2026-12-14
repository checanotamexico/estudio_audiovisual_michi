import { z } from "zod";

const LOCAL_HTTP_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PLACEHOLDER_PATTERNS = [
  /^your[_-]/i,
  /your_project_ref/i,
  /your_supabase_/i,
  /replace[_-]?me/i,
  /^<.+>$/,
  /^changeme$/i,
];

export interface PublicEnvInput {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}

export interface PublicEnv {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
}

export interface RequiredSupabasePublicEnv {
  url: string;
  anonKey: string;
}

export class EnvConfigurationError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(message);
    this.name = "EnvConfigurationError";
    this.issues = issues;
  }
}

export function normalizeEnvValue(value: string | undefined): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function isPlaceholderValue(value: string): boolean {
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

export function extractJwtRole(token: string): string | undefined {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return undefined;
  }

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const decoded = globalThis.atob(padded);
    const payload = JSON.parse(decoded) as Record<string, unknown>;
    return typeof payload.role === "string" ? payload.role : undefined;
  } catch {
    return undefined;
  }
}

export function isSecretSupabaseKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) {
    return true;
  }

  return extractJwtRole(key) === "service_role";
}

export function isPublicSupabaseKey(key: string): boolean {
  if (key.startsWith("sb_publishable_")) {
    return true;
  }

  return extractJwtRole(key) === "anon";
}

export function validateSupabaseUrl(raw: string): string | null {
  if (isPlaceholderValue(raw)) {
    return "NEXT_PUBLIC_SUPABASE_URL contiene un valor de ejemplo; configúrala con la URL real del proyecto.";
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return "NEXT_PUBLIC_SUPABASE_URL debe ser una URL válida.";
  }

  if (parsed.username || parsed.password) {
    return "NEXT_PUBLIC_SUPABASE_URL no debe incluir credenciales embebidas.";
  }

  if (isPlaceholderValue(parsed.hostname)) {
    return "NEXT_PUBLIC_SUPABASE_URL contiene un host de ejemplo; reemplázalo con tu proyecto.";
  }

  if (parsed.protocol === "https:") {
    return null;
  }

  if (parsed.protocol === "http:" && LOCAL_HTTP_HOSTS.has(parsed.hostname)) {
    return null;
  }

  return "NEXT_PUBLIC_SUPABASE_URL debe usar HTTPS (solo se permite HTTP en localhost o 127.0.0.1).";
}

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (value === undefined) {
        return;
      }

      const error = validateSupabaseUrl(value);
      if (error) {
        ctx.addIssue({ code: "custom", message: error });
      }
    }),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (value === undefined) {
        return;
      }

      if (isPlaceholderValue(value)) {
        ctx.addIssue({
          code: "custom",
          message:
            "NEXT_PUBLIC_SUPABASE_ANON_KEY contiene un valor de ejemplo; configúrala con la clave pública/anon.",
        });
        return;
      }

      if (isSecretSupabaseKey(value)) {
        ctx.addIssue({
          code: "custom",
          message:
            "NEXT_PUBLIC_SUPABASE_ANON_KEY no puede contener una clave privada ni de service_role.",
        });
      }
    }),
});

function readProcessPublicEnv(): PublicEnvInput {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
}

export function parsePublicEnv(source: PublicEnvInput): PublicEnv {
  const normalized: PublicEnvInput = {
    NEXT_PUBLIC_SUPABASE_URL: normalizeEnvValue(source.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: normalizeEnvValue(source.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  };

  const result = publicEnvSchema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => issue.message);
    throw new EnvConfigurationError(
      `Configuración pública de Supabase inválida: ${issues.join(" ")}`,
      issues,
    );
  }

  return result.data;
}

export function getPublicEnv(source?: PublicEnvInput): PublicEnv {
  return parsePublicEnv(source ?? readProcessPublicEnv());
}

export function getRequiredSupabasePublicEnv(
  source?: PublicEnvInput,
): RequiredSupabasePublicEnv {
  const env = getPublicEnv(source);
  const missing: string[] = [];

  if (!env.NEXT_PUBLIC_SUPABASE_URL) {
    missing.push("NEXT_PUBLIC_SUPABASE_URL");
  }

  if (!env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    missing.push("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  }

  if (missing.length > 0) {
    throw new EnvConfigurationError(
      `Faltan variables públicas requeridas de Supabase: ${missing.join(", ")}.`,
      missing.map((name) => `Falta ${name}.`),
    );
  }

  return {
    url: env.NEXT_PUBLIC_SUPABASE_URL!,
    anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  };
}

export function isPublicSupabaseConfigured(source?: PublicEnvInput): boolean {
  try {
    getRequiredSupabasePublicEnv(source);
    return true;
  } catch {
    return false;
  }
}

export const publicEnv: PublicEnv = {
  get NEXT_PUBLIC_SUPABASE_URL() {
    return getPublicEnv().NEXT_PUBLIC_SUPABASE_URL;
  },
  get NEXT_PUBLIC_SUPABASE_ANON_KEY() {
    return getPublicEnv().NEXT_PUBLIC_SUPABASE_ANON_KEY;
  },
};

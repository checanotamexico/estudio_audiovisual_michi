import "server-only";
import { z } from "zod";
import {
  EnvConfigurationError,
  isPlaceholderValue,
  isPublicSupabaseKey,
  normalizeEnvValue,
  validateSupabaseUrl,
} from "@/lib/env";

export interface ServerEnvInput {
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface ServerEnv {
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface RequiredSupabaseAdminEnv {
  url: string;
  serviceRoleKey: string;
}

export function assertServerEnvironment(context: string): void {
  const isBrowserMainThread =
    typeof window !== "undefined" || typeof document !== "undefined";
  const isBrowserWebWorker =
    typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === "function";

  if (isBrowserMainThread || isBrowserWebWorker) {
    throw new EnvConfigurationError(
      `${context} solo puede ejecutarse en el servidor; las credenciales privadas no deben exponerse al navegador.`,
    );
  }
}

const serverEnvSchema = z
  .object({
    SUPABASE_SERVICE_ROLE_KEY: z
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
              "SUPABASE_SERVICE_ROLE_KEY contiene un valor de ejemplo; configúrala con un secreto real en el servidor.",
          });
          return;
        }

        if (isPublicSupabaseKey(value)) {
          ctx.addIssue({
            code: "custom",
            message:
              "SUPABASE_SERVICE_ROLE_KEY no puede usar una clave pública/anon.",
          });
        }
      }),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.SUPABASE_SERVICE_ROLE_KEY &&
      data.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      data.SUPABASE_SERVICE_ROLE_KEY === data.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "SUPABASE_SERVICE_ROLE_KEY no puede coincidir con NEXT_PUBLIC_SUPABASE_ANON_KEY.",
      });
    }
  });

function readProcessServerEnv(): ServerEnvInput {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

export function parseServerEnv(source: ServerEnvInput): ServerEnv {
  assertServerEnvironment("parseServerEnv");

  const normalized = {
    SUPABASE_SERVICE_ROLE_KEY: normalizeEnvValue(source.SUPABASE_SERVICE_ROLE_KEY),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: normalizeEnvValue(source.NEXT_PUBLIC_SUPABASE_ANON_KEY),
  };

  const result = serverEnvSchema.safeParse(normalized);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => issue.message);
    throw new EnvConfigurationError(
      `Configuración privada de Supabase inválida: ${issues.join(" ")}`,
      issues,
    );
  }

  return {
    SUPABASE_SERVICE_ROLE_KEY: result.data.SUPABASE_SERVICE_ROLE_KEY,
  };
}

export function getServerEnv(source?: ServerEnvInput): ServerEnv {
  assertServerEnvironment("getServerEnv");
  return parseServerEnv(source ?? readProcessServerEnv());
}

export function getRequiredSupabaseAdminEnv(
  source?: ServerEnvInput,
): RequiredSupabaseAdminEnv {
  assertServerEnvironment("getRequiredSupabaseAdminEnv");

  const resolvedSource = source ?? readProcessServerEnv();
  const url = normalizeEnvValue(resolvedSource.NEXT_PUBLIC_SUPABASE_URL);
  const serverEnv = parseServerEnv(resolvedSource);

  const issues: string[] = [];

  if (!url) {
    issues.push("Falta NEXT_PUBLIC_SUPABASE_URL.");
  } else {
    const urlError = validateSupabaseUrl(url);
    if (urlError) {
      issues.push(urlError);
    }
  }

  if (!serverEnv.SUPABASE_SERVICE_ROLE_KEY) {
    issues.push("Falta SUPABASE_SERVICE_ROLE_KEY.");
  }

  if (issues.length > 0) {
    throw new EnvConfigurationError(
      `Configuración de administrador de Supabase incompleta o inválida: ${issues.join(" ")}`,
      issues,
    );
  }

  return {
    url: url!,
    serviceRoleKey: serverEnv.SUPABASE_SERVICE_ROLE_KEY!,
  };
}

export function isSupabaseAdminConfigured(source?: ServerEnvInput): boolean {
  assertServerEnvironment("isSupabaseAdminConfigured");

  try {
    getRequiredSupabaseAdminEnv(source);
    return true;
  } catch {
    return false;
  }
}

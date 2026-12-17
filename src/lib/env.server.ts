import "server-only";
import { z } from "zod";
import {
  EnvConfigurationError,
  isPlaceholderValue,
  isPublicSupabaseKey,
  normalizeEnvValue,
  validateSupabaseUrl,
} from "@/lib/env";
import {
  CLOUDFLARE_R2_ENV_VARS,
  ENABLED_STORAGE_PROVIDER_CODES,
  MEDIA_STORAGE_PROVIDER_ENV_VAR,
  STORAGE_PROVIDER_CODES,
  type EnabledStorageProviderCode,
} from "@/lib/storage/types";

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

// =============================================================================
// Cloudflare R2 (almacenamiento productivo · PRD v1.0 / AUDIT P0-2)
// Nombres canónicos: CLOUDFLARE_R2_*. Los nombres heredados R2_* (antiguo
// `src/lib/r2.ts`) ya no se aceptan: se detectan para indicar cómo migrarlos.
// =============================================================================

export interface CloudflareR2EnvInput {
  CLOUDFLARE_R2_ACCOUNT_ID?: string;
  CLOUDFLARE_R2_BUCKET?: string;
  CLOUDFLARE_R2_ACCESS_KEY_ID?: string;
  CLOUDFLARE_R2_SECRET_ACCESS_KEY?: string;
  /** @deprecated Renombrar a CLOUDFLARE_R2_ACCOUNT_ID. */
  R2_ACCOUNT_ID?: string;
  /** @deprecated Renombrar a CLOUDFLARE_R2_BUCKET. */
  R2_BUCKET_NAME?: string;
  /** @deprecated Renombrar a CLOUDFLARE_R2_ACCESS_KEY_ID. */
  R2_ACCESS_KEY_ID?: string;
  /** @deprecated Renombrar a CLOUDFLARE_R2_SECRET_ACCESS_KEY. */
  R2_SECRET_ACCESS_KEY?: string;
}

export interface CloudflareR2Env {
  readonly accountId: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  /** Endpoint S3 de la cuenta: https://<accountId>.r2.cloudflarestorage.com */
  readonly endpoint: string;
}

/** Mapa nombre heredado → nombre canónico. */
export const LEGACY_R2_ENV_VAR_RENAMES = {
  R2_ACCOUNT_ID: CLOUDFLARE_R2_ENV_VARS.accountId,
  R2_BUCKET_NAME: CLOUDFLARE_R2_ENV_VARS.bucket,
  R2_ACCESS_KEY_ID: CLOUDFLARE_R2_ENV_VARS.accessKeyId,
  R2_SECRET_ACCESS_KEY: CLOUDFLARE_R2_ENV_VARS.secretAccessKey,
} as const;

const R2_ACCOUNT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const R2_BUCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
const R2_MIN_CREDENTIAL_LENGTH = 16;

function readProcessCloudflareR2Env(): CloudflareR2EnvInput {
  return {
    CLOUDFLARE_R2_ACCOUNT_ID: process.env.CLOUDFLARE_R2_ACCOUNT_ID,
    CLOUDFLARE_R2_BUCKET: process.env.CLOUDFLARE_R2_BUCKET,
    CLOUDFLARE_R2_ACCESS_KEY_ID: process.env.CLOUDFLARE_R2_ACCESS_KEY_ID,
    CLOUDFLARE_R2_SECRET_ACCESS_KEY: process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
    R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
    R2_BUCKET_NAME: process.env.R2_BUCKET_NAME,
    R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
  };
}

export function getCloudflareR2Env(source?: CloudflareR2EnvInput): CloudflareR2Env {
  assertServerEnvironment("getCloudflareR2Env");

  const resolved = source ?? readProcessCloudflareR2Env();
  const accountId = normalizeEnvValue(resolved.CLOUDFLARE_R2_ACCOUNT_ID);
  const bucket = normalizeEnvValue(resolved.CLOUDFLARE_R2_BUCKET);
  const accessKeyId = normalizeEnvValue(resolved.CLOUDFLARE_R2_ACCESS_KEY_ID);
  const secretAccessKey = normalizeEnvValue(resolved.CLOUDFLARE_R2_SECRET_ACCESS_KEY);

  const canonicalValues: Record<string, string | undefined> = {
    [CLOUDFLARE_R2_ENV_VARS.accountId]: accountId,
    [CLOUDFLARE_R2_ENV_VARS.bucket]: bucket,
    [CLOUDFLARE_R2_ENV_VARS.accessKeyId]: accessKeyId,
    [CLOUDFLARE_R2_ENV_VARS.secretAccessKey]: secretAccessKey,
  };

  const issues: string[] = [];

  for (const [legacyName, canonicalName] of Object.entries(LEGACY_R2_ENV_VAR_RENAMES)) {
    const legacyValue = normalizeEnvValue(
      resolved[legacyName as keyof typeof LEGACY_R2_ENV_VAR_RENAMES],
    );
    if (legacyValue && !canonicalValues[canonicalName]) {
      issues.push(
        `Se detectó la variable heredada ${legacyName}; renómbrala a ${canonicalName}.`,
      );
    }
  }

  for (const [name, value] of Object.entries(canonicalValues)) {
    if (!value) {
      issues.push(`Falta ${name}.`);
    } else if (isPlaceholderValue(value)) {
      issues.push(`${name} contiene un valor de ejemplo; configúrala con un valor real en el servidor.`);
    }
  }

  if (accountId && !isPlaceholderValue(accountId) && !R2_ACCOUNT_ID_PATTERN.test(accountId)) {
    issues.push(
      `${CLOUDFLARE_R2_ENV_VARS.accountId} debe ser el identificador hexadecimal de 32 caracteres de la cuenta de Cloudflare.`,
    );
  }

  if (bucket && !isPlaceholderValue(bucket) && !R2_BUCKET_NAME_PATTERN.test(bucket)) {
    issues.push(
      `${CLOUDFLARE_R2_ENV_VARS.bucket} debe tener 3-63 caracteres (minúsculas, dígitos o guiones) sin guion inicial ni final.`,
    );
  }

  for (const [name, value] of [
    [CLOUDFLARE_R2_ENV_VARS.accessKeyId, accessKeyId],
    [CLOUDFLARE_R2_ENV_VARS.secretAccessKey, secretAccessKey],
  ] as const) {
    if (value && !isPlaceholderValue(value) && value.length < R2_MIN_CREDENTIAL_LENGTH) {
      issues.push(`${name} es demasiado corta para ser una credencial válida de R2.`);
    }
  }

  if (accessKeyId && secretAccessKey && accessKeyId === secretAccessKey) {
    issues.push(
      `${CLOUDFLARE_R2_ENV_VARS.secretAccessKey} no puede coincidir con ${CLOUDFLARE_R2_ENV_VARS.accessKeyId}.`,
    );
  }

  if (issues.length > 0) {
    throw new EnvConfigurationError(
      `Configuración de Cloudflare R2 incompleta o inválida: ${issues.join(" ")}`,
      issues,
    );
  }

  return {
    accountId: accountId!,
    bucket: bucket!,
    accessKeyId: accessKeyId!,
    secretAccessKey: secretAccessKey!,
    endpoint: `https://${accountId!.toLowerCase()}.r2.cloudflarestorage.com`,
  };
}

export function isCloudflareR2Configured(source?: CloudflareR2EnvInput): boolean {
  assertServerEnvironment("isCloudflareR2Configured");

  try {
    getCloudflareR2Env(source);
    return true;
  } catch {
    return false;
  }
}

export interface MediaStorageProviderEnvInput {
  MEDIA_STORAGE_PROVIDER?: string;
}

/**
 * Resuelve el adaptador activo a partir de MEDIA_STORAGE_PROVIDER.
 * Sin valor → `local_deterministic` (desarrollo/pruebas). Valores admitidos:
 * `local_deterministic` y `cloudflare_r2`.
 */
export function getConfiguredMediaStorageProvider(
  source?: MediaStorageProviderEnvInput,
): EnabledStorageProviderCode {
  assertServerEnvironment("getConfiguredMediaStorageProvider");

  const raw = normalizeEnvValue(
    (source ?? { MEDIA_STORAGE_PROVIDER: process.env.MEDIA_STORAGE_PROVIDER })
      .MEDIA_STORAGE_PROVIDER,
  );

  if (!raw) {
    return "local_deterministic";
  }

  const value = raw.toLowerCase();
  if ((ENABLED_STORAGE_PROVIDER_CODES as readonly string[]).includes(value)) {
    return value as EnabledStorageProviderCode;
  }

  const issue = (STORAGE_PROVIDER_CODES as readonly string[]).includes(value)
    ? `${MEDIA_STORAGE_PROVIDER_ENV_VAR}="${value}" es un contrato futuro sin implementar; usa ${ENABLED_STORAGE_PROVIDER_CODES.join(" o ")}.`
    : `${MEDIA_STORAGE_PROVIDER_ENV_VAR}="${raw}" no es válido; usa ${ENABLED_STORAGE_PROVIDER_CODES.join(" o ")}.`;

  throw new EnvConfigurationError(issue, [issue]);
}

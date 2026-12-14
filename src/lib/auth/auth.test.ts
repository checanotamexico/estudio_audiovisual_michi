import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

class RedirectSignal extends Error {
  readonly destination: string;

  constructor(destination: string) {
    super(`NEXT_REDIRECT:${destination}`);
    this.name = "RedirectSignal";
    this.destination = destination;
  }
}

const {
  redirectMock,
  revalidatePathMock,
  cookiesMock,
  createSupabaseServerClientMock,
} = vi.hoisted(() => ({
  redirectMock: vi.fn((destination: string) => {
    throw new RedirectSignal(destination);
  }),
  revalidatePathMock: vi.fn(),
  cookiesMock: vi.fn(),
  createSupabaseServerClientMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: redirectMock,
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidatePathMock,
}));

vi.mock("next/headers", () => ({
  cookies: cookiesMock,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: createSupabaseServerClientMock,
}));

import { logoutAction } from "@/app/actions/auth";
import { GET as getAdminSessionRoute } from "@/app/api/admin/session/route";
import { POST as postLogoutRoute } from "@/app/api/auth/logout/route";
import { loginAction } from "@/app/login/actions";
import {
  type AdminProfileRow,
  type AuthCapableSupabaseClient,
  resolveAdminAuth,
} from "@/lib/auth/resolver";
import {
  buildLoginRedirectUrl,
  sanitizeRedirectPath,
} from "@/lib/auth/redirects";
import {
  ACCESS_DENIED_PATH,
  ADMIN_HOME_PATH,
  LOGIN_PATH,
} from "@/lib/auth/routes";
import {
  getAdminAuthContext,
  requireAdminSession,
  signOutCurrentSession,
} from "@/lib/auth/server";
import {
  INITIAL_LOGIN_ACTION_STATE,
  mapSupabaseAuthError,
  parseLoginFormData,
} from "@/lib/auth/validation";
import { EnvConfigurationError } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { handleSessionProxy } from "@/lib/supabase/proxy";

const VALID_URL = "https://exampleproject.supabase.co";
const VALID_PUBLIC_KEY = "sb_publishable_auth_test_key";
const VALID_SECRET_KEY = "sb_secret_auth_test_key";

const ACTIVE_ADMIN_ROW: AdminProfileRow = {
  id: "90000000-0000-4000-8000-000000000001",
  auth_user_id: "10000000-0000-4000-8000-000000000001",
  role: "admin",
  display_name: "Administrador Estudio",
  timezone: "America/Mexico_City",
  is_active: true,
};

interface FakeSupabaseOptions {
  user?: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
    app_metadata?: Record<string, unknown>;
  } | null;
  userError?: { name?: string; message?: string; status?: number; code?: string } | null;
  profile?: AdminProfileRow | null;
  profileError?: { message?: string; status?: number; code?: string } | null;
  signInError?: { name?: string; message?: string; status?: number; code?: string } | null;
  signOutError?: { message?: string } | null;
  onGetUserRefreshCookies?: () => void;
}

function createFakeSupabaseClient(options: FakeSupabaseOptions) {
  const signInWithPassword = vi.fn().mockResolvedValue({
    data: options.signInError ? { user: null, session: null } : { user: options.user ?? null, session: {} },
    error: options.signInError ?? null,
  });

  const signOut = vi.fn().mockResolvedValue({
    error: options.signOutError ?? null,
  });

  const getUser = vi.fn().mockImplementation(async () => {
    options.onGetUserRefreshCookies?.();
    return {
      data: { user: options.user ?? null },
      error: options.userError ?? null,
    };
  });

  const maybeSingle = vi.fn().mockResolvedValue({
    data: options.profile ?? null,
    error: options.profileError ?? null,
  });
  const eq = vi.fn().mockReturnValue({ maybeSingle });
  const select = vi.fn().mockReturnValue({ eq });
  const from = vi.fn().mockReturnValue({ select });

  return {
    auth: {
      signInWithPassword,
      signOut,
      getUser,
    },
    from,
    spies: {
      signInWithPassword,
      signOut,
      getUser,
      from,
      select,
      eq,
      maybeSingle,
    },
  };
}

function createCookieStore(initialCookies: Array<{ name: string; value: string }> = []) {
  const store = new Map(initialCookies.map((c) => [c.name, c.value]));
  const setCalls: Array<{ name: string; value: string; options?: Record<string, unknown> }> = [];

  return {
    getAll: vi.fn(() =>
      Array.from(store.entries()).map(([name, value]) => ({ name, value })),
    ),
    set: vi.fn((name: string, value: string, options?: Record<string, unknown>) => {
      setCalls.push({ name, value, options });
      if (value === "" || options?.maxAge === 0) {
        store.delete(name);
      } else {
        store.set(name, value);
      }
    }),
    setCalls,
    store,
  };
}

function buildRequest(urlPath: string, cookies?: Record<string, string>, headers?: Record<string, string>) {
  const requestHeaders = new Headers(headers);
  if (cookies && Object.keys(cookies).length > 0) {
    const cookieHeader = Object.entries(cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    requestHeaders.set("cookie", cookieHeader);
  }

  return new NextRequest(new URL(urlPath, "http://localhost:3000"), {
    headers: requestHeaders,
  });
}

function collectSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("US-003 Autenticación administrativa y protección de rutas", () => {
  describe("AUTH-01 · Inicio de sesión correcto", () => {
    it("autentica al administrador activo con el cliente SSR y redirige al panel", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: ACTIVE_ADMIN_ROW,
      });
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      const formData = new FormData();
      formData.set("email", "  ADMIN@Michinoticiero.MX ");
      formData.set("password", "ContrasenaSegura!2026");
      formData.set("next", "/admin");

      await expect(
        loginAction(INITIAL_LOGIN_ACTION_STATE, formData),
      ).rejects.toMatchObject({
        name: "RedirectSignal",
        destination: ADMIN_HOME_PATH,
      });

      expect(fakeSupabase.spies.signInWithPassword).toHaveBeenCalledWith({
        email: "admin@michinoticiero.mx",
        password: "ContrasenaSegura!2026",
      });
      expect(fakeSupabase.spies.from).toHaveBeenCalledWith("admin_profiles");
      expect(fakeSupabase.spies.eq).toHaveBeenCalledWith(
        "auth_user_id",
        ACTIVE_ADMIN_ROW.auth_user_id,
      );
      expect(revalidatePathMock).toHaveBeenCalledWith("/admin", "layout");
    });
  });

  describe("AUTH-02 · Contraseña incorrecta y errores seguros sin enumeración", () => {
    it("rechaza contraseña incorrecta sin redirigir y con mensaje anti-enumeración", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        signInError: {
          message: "Invalid login credentials",
          status: 400,
          code: "invalid_credentials",
        },
      });
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      const formData = new FormData();
      formData.set("email", "admin@michinoticiero.mx");
      formData.set("password", "clave-incorrecta");

      const result = await loginAction(INITIAL_LOGIN_ACTION_STATE, formData);

      expect(result.status).toBe("auth_error");
      expect(result.message).toBe(
        "Credenciales inválidas. Verifica tu correo y contraseña.",
      );
      expect(redirectMock).not.toHaveBeenCalled();

      // El mismo mensaje aplica a cuentas inexistentes o sin confirmar para evitar enumeración.
      const unconfirmed = mapSupabaseAuthError({
        code: "email_not_confirmed",
        message: "Email not confirmed",
        status: 400,
      });
      expect(unconfirmed.message).toBe(result.message);
    });

    it("distingue errores de conexión y validación de campos vacíos", async () => {
      const emptyForm = new FormData();
      emptyForm.set("email", "no-es-correo");
      emptyForm.set("password", "");
      const validationResult = await loginAction(INITIAL_LOGIN_ACTION_STATE, emptyForm);
      expect(validationResult.status).toBe("validation_error");
      expect(validationResult.fieldErrors.email).toBeDefined();
      expect(validationResult.fieldErrors.password).toBeDefined();
      expect(createSupabaseServerClientMock).not.toHaveBeenCalled();

      const fakeSupabase = createFakeSupabaseClient({
        signInError: {
          name: "AuthRetryableFetchError",
          message: "Failed to fetch",
          status: 0,
        },
      });
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      const networkForm = new FormData();
      networkForm.set("email", "admin@michinoticiero.mx");
      networkForm.set("password", "secreto-valido");
      const connectionResult = await loginAction(INITIAL_LOGIN_ACTION_STATE, networkForm);
      expect(connectionResult.status).toBe("connection_error");
      expect(connectionResult.message).toMatch(/conectar/i);
    });
  });

  describe("AUTH-03 · Usuario no autenticado accede al dashboard", () => {
    it("redirige a /login desde /admin, /admin/* y /dashboard preservando el destino interno", async () => {
      const fakeSupabase = createFakeSupabaseClient({ user: null });

      for (const pathTarget of ["/admin", "/admin/personajes", "/dashboard"]) {
        const req = buildRequest(pathTarget);
        const res = await handleSessionProxy(req, {
          createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
          isConfigured: () => true,
        });

        expect(res.status).toBe(307);
        const location = new URL(res.headers.get("location")!);
        expect(location.pathname).toBe(LOGIN_PATH);
        expect(location.searchParams.get("reason")).toBe("auth_required");
        expect(location.searchParams.get("next")).toBe(
          pathTarget === "/dashboard" ? "/admin" : pathTarget,
        );
        expect(res.headers.get("cache-control")).toContain("no-store");
      }
    });

    it("mantiene la ruta pública / accesible sin forzar redirección a /login", async () => {
      const fakeSupabase = createFakeSupabaseClient({ user: null });
      const res = await handleSessionProxy(buildRequest("/"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });

      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    });
  });

  describe("AUTH-04 · Usuario autenticado sin perfil administrativo", () => {
    it("deniega acceso en resolver, proxy, loginAction y API administrativa", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        user: { id: "20000000-0000-4000-8000-000000000002", email: "externo@ejemplo.com" },
        profile: null,
      });

      const resolution = await resolveAdminAuth(
        fakeSupabase as unknown as AuthCapableSupabaseClient,
        { hasAuthCookies: true },
      );
      expect(resolution).toEqual({
        status: "forbidden",
        userId: "20000000-0000-4000-8000-000000000002",
        email: "externo@ejemplo.com",
        reason: "no_admin_profile",
      });

      const pageRes = await handleSessionProxy(buildRequest("/admin"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(pageRes.status).toBe(307);
      expect(new URL(pageRes.headers.get("location")!).pathname).toBe(ACCESS_DENIED_PATH);

      const apiRes = await handleSessionProxy(buildRequest("/api/admin/session"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(apiRes.status).toBe(403);

      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);
      const formData = new FormData();
      formData.set("email", "externo@ejemplo.com");
      formData.set("password", "PasswordValida!123");
      await expect(
        loginAction(INITIAL_LOGIN_ACTION_STATE, formData),
      ).rejects.toMatchObject({
        destination: ACCESS_DENIED_PATH,
      });
    });
  });

  describe("AUTH-05 · Perfil administrativo inactivo", () => {
    it("deniega acceso cuando admin_profiles.is_active es false", async () => {
      const inactiveProfile: AdminProfileRow = {
        ...ACTIVE_ADMIN_ROW,
        is_active: false,
      };
      const fakeSupabase = createFakeSupabaseClient({
        user: { id: inactiveProfile.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: inactiveProfile,
      });

      const resolution = await resolveAdminAuth(
        fakeSupabase as unknown as AuthCapableSupabaseClient,
        { hasAuthCookies: true },
      );
      expect(resolution).toEqual({
        status: "forbidden",
        userId: inactiveProfile.auth_user_id,
        email: "admin@michinoticiero.mx",
        reason: "inactive_admin_profile",
      });

      const pageRes = await handleSessionProxy(buildRequest("/admin"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(pageRes.status).toBe(307);
      expect(new URL(pageRes.headers.get("location")!).pathname).toBe(ACCESS_DENIED_PATH);

      const apiRes = await handleSessionProxy(buildRequest("/api/admin/session"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(apiRes.status).toBe(403);
    });
  });

  describe("AUTH-06 · Perfil administrativo activo", () => {
    it("autoriza el acceso al panel, refresca cookies SSR y responde el perfil en API", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: ACTIVE_ADMIN_ROW,
      });

      const resolution = await resolveAdminAuth(
        fakeSupabase as unknown as AuthCapableSupabaseClient,
        { hasAuthCookies: true },
      );
      expect(resolution.status).toBe("authorized");
      if (resolution.status === "authorized") {
        expect(resolution.session.profile.displayName).toBe("Administrador Estudio");
        expect(resolution.session.profile.role).toBe("admin");
        expect(resolution.session.profile.isActive).toBe(true);
      }

      // Proxy permite /admin y propaga cookies renovadas por Supabase SSR
      const res = await handleSessionProxy(
        buildRequest("/admin", { "sb-example-auth-token": "old-token" }),
        {
          createClient: (_req, onCookiesSet) => {
            const client = createFakeSupabaseClient({
              user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
              profile: ACTIVE_ADMIN_ROW,
              onGetUserRefreshCookies: () => {
                onCookiesSet([
                  {
                    name: "sb-example-auth-token",
                    value: "refreshed-token",
                    options: { path: "/", httpOnly: true, sameSite: "lax" },
                  },
                ]);
              },
            });
            return client as unknown as AuthCapableSupabaseClient;
          },
          isConfigured: () => true,
        },
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(res.cookies.get("sb-example-auth-token")?.value).toBe("refreshed-token");

      // /dashboard redirige limpiamente a /admin para el administrador activo
      const dashboardRes = await handleSessionProxy(buildRequest("/dashboard"), {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(dashboardRes.status).toBe(307);
      expect(new URL(dashboardRes.headers.get("location")!).pathname).toBe(ADMIN_HOME_PATH);
    });
  });

  describe("AUTH-07 · Sesión expirada", () => {
    it("detecta sesión expirada, limpia cookies obsoletas y redirige a /login con reason=session_expired", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        user: null,
        userError: {
          code: "session_expired",
          message: "JWT expired",
          status: 401,
        },
      });

      const req = buildRequest("/admin", {
        "sb-example-auth-token": "expired-jwt-cookie",
      });
      const res = await handleSessionProxy(req, {
        createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });

      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe(LOGIN_PATH);
      expect(location.searchParams.get("reason")).toBe("session_expired");
      expect(location.searchParams.get("next")).toBe("/admin");

      const clearedCookie = res.cookies.get("sb-example-auth-token");
      expect(clearedCookie?.value).toBe("");
      expect(clearedCookie?.maxAge).toBe(0);

      // En /api/admin/session devuelve 401 SESSION_EXPIRED
      const apiRes = await handleSessionProxy(
        buildRequest("/api/admin/session", { "sb-example-auth-token": "expired-jwt-cookie" }),
        {
          createClient: () => fakeSupabase as unknown as AuthCapableSupabaseClient,
          isConfigured: () => true,
        },
      );
      expect(apiRes.status).toBe(401);
      const apiBody = await apiRes.json();
      expect(apiBody.code).toBe("SESSION_EXPIRED");
    });
  });

  describe("AUTH-08 · Cierre de sesión", () => {
    it("invalida sesión en Supabase Auth, limpia cookies sb-* y redirige a /login?reason=signed_out", async () => {
      const cookieStore = createCookieStore([
        { name: "sb-example-auth-token", value: "active-session-token" },
        { name: "sb-example-auth-token.0", value: "chunk-0" },
        { name: "ui-theme", value: "dark" },
      ]);
      cookiesMock.mockResolvedValue(cookieStore);

      const fakeSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: ACTIVE_ADMIN_ROW,
      });
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      await expect(logoutAction()).rejects.toMatchObject({
        name: "RedirectSignal",
        destination: buildLoginRedirectUrl(undefined, "signed_out"),
      });

      expect(fakeSupabase.spies.signOut).toHaveBeenCalledWith({ scope: "local" });
      expect(cookieStore.store.has("sb-example-auth-token")).toBe(false);
      expect(cookieStore.store.has("sb-example-auth-token.0")).toBe(false);
      expect(cookieStore.store.get("ui-theme")).toBe("dark");
      expect(revalidatePathMock).toHaveBeenCalledWith("/admin", "layout");

      // POST /api/auth/logout también invalida sesión y devuelve no-store
      const cookieStoreApi = createCookieStore([
        { name: "sb-example-auth-token", value: "active-session-token" },
      ]);
      cookiesMock.mockResolvedValue(cookieStoreApi);
      const apiRes = await postLogoutRoute();
      expect(apiRes.status).toBe(200);
      expect(apiRes.headers.get("cache-control")).toContain("no-store");
      expect(cookieStoreApi.store.has("sb-example-auth-token")).toBe(false);

      // Navegación posterior sin sesión vuelve a bloquear /admin
      const loggedOutClient = createFakeSupabaseClient({ user: null });
      const postLogoutProxy = await handleSessionProxy(buildRequest("/admin"), {
        createClient: () => loggedOutClient as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(postLogoutProxy.status).toBe(307);
      expect(new URL(postLogoutProxy.headers.get("location")!).pathname).toBe(LOGIN_PATH);
    });

    it("limpia cookies locales aunque signOut remoto falle por red", async () => {
      const cookieStore = createCookieStore([
        { name: "sb-example-auth-token", value: "stale-token" },
      ]);
      cookiesMock.mockResolvedValue(cookieStore);

      const fakeSupabase = createFakeSupabaseClient({});
      fakeSupabase.auth.signOut.mockRejectedValueOnce(new Error("Network error"));
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      await signOutCurrentSession();
      expect(cookieStore.store.has("sb-example-auth-token")).toBe(false);
    });
  });

  describe("AUTH-09 · Acceso directo a ruta protegida validado en servidor", () => {
    it("requireAdminSession y GET /api/admin/session validan sesión y perfil directamente en servidor sin depender del proxy", async () => {
      const emptyCookies = createCookieStore();
      cookiesMock.mockResolvedValue(emptyCookies);

      // 1) Sin sesión -> requireAdminSession redirige a /login y GET /api/admin/session responde 401
      const unauthSupabase = createFakeSupabaseClient({ user: null });
      createSupabaseServerClientMock.mockResolvedValue(unauthSupabase);

      await expect(
        requireAdminSession({ nextPath: "/admin" }),
      ).rejects.toMatchObject({
        destination: "/login?next=%2Fadmin&reason=auth_required",
      });

      const unauthApi = await getAdminSessionRoute();
      expect(unauthApi.status).toBe(401);

      // 2) Autenticado sin perfil -> requireAdminSession redirige a /acceso-denegado y API responde 403
      const forbiddenSupabase = createFakeSupabaseClient({
        user: { id: "30000000-0000-4000-8000-000000000003", email: "user@ejemplo.com" },
        profile: null,
      });
      createSupabaseServerClientMock.mockResolvedValue(forbiddenSupabase);

      await expect(
        requireAdminSession({ nextPath: "/admin" }),
      ).rejects.toMatchObject({
        destination: ACCESS_DENIED_PATH,
      });

      const forbiddenApi = await getAdminSessionRoute();
      expect(forbiddenApi.status).toBe(403);

      // 3) Error de DB -> fail-closed (nunca concede acceso; 503 en API)
      const dbErrorSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profileError: { message: "connection timeout", status: 503 },
      });
      createSupabaseServerClientMock.mockResolvedValue(dbErrorSupabase);

      const errorApi = await getAdminSessionRoute();
      expect(errorApi.status).toBe(503);

      // 4) Administrador activo -> retorna sesión válida y API devuelve solo datos no sensibles
      const activeSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: ACTIVE_ADMIN_ROW,
      });
      createSupabaseServerClientMock.mockResolvedValue(activeSupabase);

      const session = await requireAdminSession({ nextPath: "/admin" });
      expect(session.profile.id).toBe(ACTIVE_ADMIN_ROW.id);

      const okApi = await getAdminSessionRoute();
      expect(okApi.status).toBe(200);
      expect(okApi.headers.get("cache-control")).toContain("no-store");
      const payload = await okApi.json();
      expect(payload).toEqual({
        authenticated: true,
        admin: {
          id: ACTIVE_ADMIN_ROW.id,
          displayName: ACTIVE_ADMIN_ROW.display_name,
          role: "admin",
          timezone: ACTIVE_ADMIN_ROW.timezone,
          email: "admin@michinoticiero.mx",
        },
      });
      expect(JSON.stringify(payload)).not.toContain("service_role");
      expect(JSON.stringify(payload)).not.toContain("access_token");
    });
  });

  describe("AUTH-10 · Manipulación de datos de rol desde cliente", () => {
    it("ignora campos de rol en FormData, metadatos de usuario manipulados y cabeceras/cookies falsas", async () => {
      // 1) FormData manipulado con role/is_active/isAdmin se descarta completamente
      const tampered = parseLoginFormData({
        email: "externo@ejemplo.com",
        password: "Password123!",
        next: "/admin",
        // @ts-expect-error verificación explícita de inyección de propiedades desde cliente
        role: "admin",
        is_active: true,
        isAdmin: true,
      });
      expect(tampered.success).toBe(true);
      if (tampered.success) {
        expect(Object.keys(tampered.data).sort()).toEqual(["email", "next", "password"]);
      }

      // 2) user_metadata / app_metadata con role: "admin" NO otorgan privilegios sin fila activa en admin_profiles
      const spoofedMetadataClient = createFakeSupabaseClient({
        user: {
          id: "40000000-0000-4000-8000-000000000004",
          email: "atacante@ejemplo.com",
          user_metadata: { role: "admin", is_active: true },
          app_metadata: { role: "admin" },
        },
        profile: null,
      });

      const resolution = await resolveAdminAuth(
        spoofedMetadataClient as unknown as AuthCapableSupabaseClient,
        { hasAuthCookies: true },
      );
      expect(resolution.status).toBe("forbidden");

      // 3) Fila con auth_user_id distinto al usuario autenticado o rol no válido también se rechaza
      const mismatchedProfileClient = createFakeSupabaseClient({
        user: { id: "40000000-0000-4000-8000-000000000004", email: "atacante@ejemplo.com" },
        profile: {
          ...ACTIVE_ADMIN_ROW,
          auth_user_id: "99999999-9999-4999-8999-999999999999",
        },
      });
      const mismatchResolution = await resolveAdminAuth(
        mismatchedProfileClient as unknown as AuthCapableSupabaseClient,
      );
      expect(mismatchResolution.status).toBe("forbidden");

      // 4) Headers y cookies falsificadas (x-admin-role, role=admin) en petición HTTP no conceden acceso
      const spoofedReq = buildRequest(
        "/api/admin/session",
        { role: "admin", is_admin: "true" },
        { "x-admin-role": "admin", "x-forwarded-user": ACTIVE_ADMIN_ROW.auth_user_id },
      );
      const spoofedRes = await handleSessionProxy(spoofedReq, {
        createClient: () => spoofedMetadataClient as unknown as AuthCapableSupabaseClient,
        isConfigured: () => true,
      });
      expect(spoofedRes.status).toBe(403);

      // 5) getAdminAuthContext falla en cerrado si Supabase no está configurado
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      const unconfigured = await getAdminAuthContext();
      expect(unconfigured).toEqual({ status: "error", reason: "misconfigured" });
    });
  });

  describe("AUTH-11 · Parámetro de redirección externo (prevención de open redirect)", () => {
    it("bloquea URLs externas, protocol-relative, esquemas peligrosos, rutas auth/API y bypasses codificados", () => {
      const maliciousPayloads = [
        "https://evil.example/phish",
        "http://evil.example/admin",
        "//evil.example/admin",
        "/\\evil.example/admin",
        "/%2f%2fevil.example",
        "/%5cevil.example",
        "javascript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "/admin\r\nSet-Cookie: hacked=1",
        "/login",
        "/acceso-denegado",
        "/api/auth/logout",
        "/",
      ];

      for (const payload of maliciousPayloads) {
        expect(sanitizeRedirectPath(payload)).toBe(ADMIN_HOME_PATH);
      }

      // Solo rutas internas administrativas válidas se preservan
      expect(sanitizeRedirectPath("/admin")).toBe("/admin");
      expect(sanitizeRedirectPath("/admin/personajes?tab=doc06")).toBe(
        "/admin/personajes?tab=doc06",
      );
      expect(sanitizeRedirectPath("/dashboard")).toBe("/admin");
    });

    it("impide open redirect en loginAction cuando se manipula el campo `next`", async () => {
      const fakeSupabase = createFakeSupabaseClient({
        user: { id: ACTIVE_ADMIN_ROW.auth_user_id, email: "admin@michinoticiero.mx" },
        profile: ACTIVE_ADMIN_ROW,
      });
      createSupabaseServerClientMock.mockResolvedValue(fakeSupabase);

      const formData = new FormData();
      formData.set("email", "admin@michinoticiero.mx");
      formData.set("password", "ContrasenaSegura!2026");
      formData.set("next", "https://attacker.example/steal");

      await expect(
        loginAction(INITIAL_LOGIN_ACTION_STATE, formData),
      ).rejects.toMatchObject({
        destination: ADMIN_HOME_PATH,
      });
    });
  });

  describe("AUTH-12 · Protección de cliente administrativo en navegador y fronteras server-only", () => {
    it("ESLint bloquea explícitamente la importación de @/lib/supabase/admin desde componentes de navegador y páginas UI", async () => {
      const eslint = new ESLint({ cwd: process.cwd() });

      const clientLint = await eslint.lintText(
        `"use client";\nimport { createSupabaseAdminClient } from "@/lib/supabase/admin";\nexport const x = createSupabaseAdminClient;\n`,
        { filePath: path.join(process.cwd(), "src", "components", "auth", "ForbiddenClient.tsx") },
      );

      const clientRuleIds = clientLint.flatMap((r) => r.messages.map((m) => m.ruleId));
      expect(clientRuleIds).toContain("no-restricted-imports");

      const pageLint = await eslint.lintText(
        `import { createSupabaseAdminClient } from "@/lib/supabase/admin";\nexport default function BadPage() { void createSupabaseAdminClient; return null; }\n`,
        { filePath: path.join(process.cwd(), "src", "app", "admin", "ForbiddenPage.tsx") },
      );

      const pageRuleIds = pageLint.flatMap((r) => r.messages.map((m) => m.ruleId));
      expect(pageRuleIds).toContain("no-restricted-imports");
    }, 60_000);

    it("rechaza ejecución de createSupabaseAdminClient en contexto de navegador y verifica server-only + sin localStorage en auth", () => {
      vi.stubGlobal("window", {});
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", VALID_SECRET_KEY);
      expect(() => createSupabaseAdminClient()).toThrow(EnvConfigurationError);

      // Verifica marcador compile-time `server-only` en nuevos módulos exclusivos de servidor
      const authServerPath = path.join(process.cwd(), "src", "lib", "auth", "server.ts");
      const proxyLibPath = path.join(process.cwd(), "src", "lib", "supabase", "proxy.ts");
      expect(readFileSync(authServerPath, "utf8")).toMatch(/^\s*import\s+["']server-only["'];?/m);
      expect(readFileSync(proxyLibPath, "utf8")).toMatch(/^\s*import\s+["']server-only["'];?/m);

      // Verifica que ningún módulo de autenticación use createSupabaseAdminClient ni localStorage
      const authFiles = [
        ...collectSourceFiles(path.join(process.cwd(), "src", "lib", "auth")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "components", "auth")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "app", "login")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "app", "admin")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "app", "acceso-denegado")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "app", "actions")),
        ...collectSourceFiles(path.join(process.cwd(), "src", "app", "api")),
        path.join(process.cwd(), "src", "lib", "supabase", "proxy.ts"),
        path.join(process.cwd(), "src", "proxy.ts"),
      ];

      for (const file of authFiles) {
        const content = readFileSync(file, "utf8");
        expect(content).not.toContain("createSupabaseAdminClient");
        expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
        expect(content).not.toContain("localStorage");
        expect(content).not.toContain("sessionStorage");
      }
    });
  });
});

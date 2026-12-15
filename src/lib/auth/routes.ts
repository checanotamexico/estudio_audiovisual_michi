export const LOGIN_PATH = "/login";
export const ACCESS_DENIED_PATH = "/acceso-denegado";
export const ADMIN_HOME_PATH = "/admin";
export const ADMIN_NEWS_PATH = "/admin/noticias";
export const ADMIN_DOSSIERS_PATH = "/admin/expedientes";
export const ADMIN_RUNDOWN_PATH = "/admin/escaleta";
export const ADMIN_SCRIPTS_PATH = "/admin/guiones";
export const ADMIN_CHARACTERS_PATH = "/admin/personajes";
export const ADMIN_SCENERY_PATH = "/admin/escenarios";
export const ADMIN_ASSETS_PATH = "/admin/activos";
export const ADMIN_APPROVALS_PATH = "/admin/aprobaciones";
export const DASHBOARD_ALIAS_PATH = "/dashboard";
export const LOGOUT_API_PATH = "/api/auth/logout";

export const PROTECTED_PAGE_PREFIXES = [
  ADMIN_HOME_PATH,
  DASHBOARD_ALIAS_PATH,
] as const;

export const PROTECTED_API_PREFIXES = ["/api/admin"] as const;

export const PUBLIC_AUTH_PATHS = [LOGIN_PATH, ACCESS_DENIED_PATH] as const;

function matchesSegmentPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedPagePath(pathname: string): boolean {
  return PROTECTED_PAGE_PREFIXES.some((prefix) =>
    matchesSegmentPrefix(pathname, prefix),
  );
}

export function isProtectedApiPath(pathname: string): boolean {
  return PROTECTED_API_PREFIXES.some((prefix) =>
    matchesSegmentPrefix(pathname, prefix),
  );
}

export function isAuthPublicPath(pathname: string): boolean {
  return PUBLIC_AUTH_PATHS.some((path) => matchesSegmentPrefix(pathname, path));
}

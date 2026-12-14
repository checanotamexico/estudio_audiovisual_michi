import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { EnvConfigurationError } from "@/lib/env";

const {
  createBrowserClientMock,
  createServerClientMock,
  createClientMock,
  cookiesMock,
} = vi.hoisted(() => ({
  createBrowserClientMock: vi.fn(),
  createServerClientMock: vi.fn(),
  createClientMock: vi.fn(),
  cookiesMock: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: createBrowserClientMock,
  createServerClient: createServerClientMock,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: createClientMock,
}));

vi.mock("next/headers", () => ({
  cookies: cookiesMock,
}));

import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const VALID_URL = "https://exampleproject.supabase.co";
const VALID_PUBLIC_KEY = "sb_publishable_client_test_key";
const VALID_SECRET_KEY = "sb_secret_admin_test_key";

const TEST_FILE_PATTERN = /\.(test|spec)\.(ts|tsx)$/;

function collectSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !TEST_FILE_PATTERN.test(entry.name)) {
      files.push(fullPath);
    }
  }

  return files;
}

function resolveLocalModule(fromFile: string, specifier: string, srcRoot: string): string | null {
  let basePath: string | null = null;
  if (specifier.startsWith("@/")) {
    basePath = path.join(srcRoot, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    basePath = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }

  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate) && /\.(ts|tsx)$/.test(candidate)) {
      return path.normalize(candidate);
    }
  }

  return null;
}

function collectTransitiveLocalImports(entryFile: string, srcRoot: string): Set<string> {
  const visited = new Set<string>();
  const queue = [path.normalize(entryFile)];
  const importPattern = /(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) {
      continue;
    }
    visited.add(current);

    const content = readFileSync(current, "utf8");
    for (const match of content.matchAll(importPattern)) {
      const specifier = match[1] ?? match[2];
      if (!specifier) {
        continue;
      }

      const resolved = resolveLocalModule(current, specifier, srcRoot);
      if (resolved && !visited.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return visited;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Supabase clients", () => {
  describe("createSupabaseBrowserClient", () => {
    it("creates a browser client with validated public credentials", () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);
      const fakeClient = { kind: "browser" };
      createBrowserClientMock.mockReturnValue(fakeClient);

      const client = createSupabaseBrowserClient();

      expect(client).toBe(fakeClient);
      expect(createBrowserClientMock).toHaveBeenCalledWith(VALID_URL, VALID_PUBLIC_KEY);
    });

    it("throws EnvConfigurationError when public credentials are missing or secret", () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
      expect(() => createSupabaseBrowserClient()).toThrow(EnvConfigurationError);

      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_SECRET_KEY);
      expect(() => createSupabaseBrowserClient()).toThrow(EnvConfigurationError);
      expect(createBrowserClientMock).not.toHaveBeenCalled();
    });
  });

  describe("createSupabaseServerClient", () => {
    it("creates an SSR client using public credentials and request cookies", async () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);

      const cookieGetAll = vi.fn().mockReturnValue([{ name: "sb-token", value: "abc" }]);
      const cookieSet = vi.fn();
      cookiesMock.mockResolvedValue({ getAll: cookieGetAll, set: cookieSet });

      const fakeClient = { kind: "server" };
      createServerClientMock.mockReturnValue(fakeClient);

      const client = await createSupabaseServerClient();

      expect(client).toBe(fakeClient);
      expect(createServerClientMock).toHaveBeenCalledTimes(1);
      expect(createServerClientMock.mock.calls[0][0]).toBe(VALID_URL);
      expect(createServerClientMock.mock.calls[0][1]).toBe(VALID_PUBLIC_KEY);

      const options = createServerClientMock.mock.calls[0][2];
      expect(options.cookies.getAll()).toEqual([{ name: "sb-token", value: "abc" }]);

      options.cookies.setAll([{ name: "sb-refresh", value: "xyz", options: { path: "/" } }]);
      expect(cookieSet).toHaveBeenCalledWith("sb-refresh", "xyz", { path: "/" });
    });

    it("ignores cookie write errors gracefully in read-only Server Component contexts", async () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);

      cookiesMock.mockResolvedValue({
        getAll: () => [],
        set: () => {
          throw new Error("Cookies can only be modified in a Server Action or Route Handler.");
        },
      });
      createServerClientMock.mockReturnValue({ kind: "server" });

      await createSupabaseServerClient();
      const options = createServerClientMock.mock.calls[0][2];

      expect(() =>
        options.cookies.setAll([{ name: "sb-refresh", value: "xyz", options: {} }]),
      ).not.toThrow();
    });

    it("throws EnvConfigurationError when public credentials are missing or secret", async () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
      await expect(createSupabaseServerClient()).rejects.toThrow(EnvConfigurationError);

      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_SECRET_KEY);
      await expect(createSupabaseServerClient()).rejects.toThrow(EnvConfigurationError);
      expect(createServerClientMock).not.toHaveBeenCalled();
    });

    it("rejects invocation from a browser context", async () => {
      vi.stubGlobal("window", {});
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);

      await expect(createSupabaseServerClient()).rejects.toThrow(EnvConfigurationError);
      expect(createServerClientMock).not.toHaveBeenCalled();
    });
  });

  describe("createSupabaseAdminClient", () => {
    it("creates a non-persistent server-only admin client", () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", VALID_PUBLIC_KEY);
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", VALID_SECRET_KEY);

      const fakeAdmin = { kind: "admin" };
      createClientMock.mockReturnValue(fakeAdmin);

      const client = createSupabaseAdminClient();

      expect(client).toBe(fakeAdmin);
      expect(createClientMock).toHaveBeenCalledWith(VALID_URL, VALID_SECRET_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      });
    });

    it("rejects browser contexts and missing or public service-role keys", () => {
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", VALID_URL);
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
      expect(() => createSupabaseAdminClient()).toThrow(EnvConfigurationError);

      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", VALID_PUBLIC_KEY);
      expect(() => createSupabaseAdminClient()).toThrow(EnvConfigurationError);

      vi.stubGlobal("window", {});
      vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", VALID_SECRET_KEY);
      expect(() => createSupabaseAdminClient()).toThrow(EnvConfigurationError);
      expect(createClientMock).not.toHaveBeenCalled();
    });
  });
});

describe("security boundary guards", () => {
  const repoRoot = process.cwd();
  const srcRoot = path.join(repoRoot, "src");
  const serverOnlyFiles = new Set([
    path.normalize(path.join(srcRoot, "lib", "env.server.ts")),
    path.normalize(path.join(srcRoot, "lib", "supabase", "admin.ts")),
    path.normalize(path.join(srcRoot, "lib", "supabase", "server.ts")),
  ]);

  it("enforces compile-time server-only marker on every privileged/server module", () => {
    for (const filePath of serverOnlyFiles) {
      const content = readFileSync(filePath, "utf8");
      expect(content).toMatch(/^\s*import\s+["']server-only["'];?/m);
    }
  });

  it("keeps browser-safe modules and their transitive graph isolated from server-only modules", () => {
    const browserSafeEntrypoints = [
      path.join(srcRoot, "lib", "env.ts"),
      path.join(srcRoot, "lib", "supabase", "client.ts"),
    ];

    for (const entryFile of browserSafeEntrypoints) {
      const reachable = collectTransitiveLocalImports(entryFile, srcRoot);
      for (const filePath of reachable) {
        expect(serverOnlyFiles.has(filePath)).toBe(false);
        const content = readFileSync(filePath, "utf8");
        expect(content).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
        expect(content).not.toMatch(/["'][^"']*env\.server["']/);
        expect(content).not.toMatch(/["'][^"']*\/admin["']/);
        expect(content).not.toMatch(/["'][^"']*\/server["']/);
      }
    }
  });

  it("ensures no client component (direct or transitive) or NEXT_PUBLIC_ variable exposes private credentials", () => {
    const sourceFiles = collectSourceFiles(srcRoot);

    for (const filePath of sourceFiles) {
      const content = readFileSync(filePath, "utf8");

      expect(content).not.toMatch(/NEXT_PUBLIC_[A-Z0-9_]*(SERVICE_ROLE|SECRET)/);

      const isClientComponent = /^\s*["']use client["'];?/m.test(content);
      if (isClientComponent) {
        const reachable = collectTransitiveLocalImports(filePath, srcRoot);
        for (const depPath of reachable) {
          expect(serverOnlyFiles.has(depPath)).toBe(false);
          const depContent = readFileSync(depPath, "utf8");
          expect(depContent).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
        }
      }
    }
  });

  it("keeps .env.example free of real secrets and .gitignore protecting local env and supabase temp files", () => {
    const envExample = readFileSync(path.join(repoRoot, ".env.example"), "utf8");
    expect(envExample).toContain("NEXT_PUBLIC_SUPABASE_URL=");
    expect(envExample).toContain("NEXT_PUBLIC_SUPABASE_ANON_KEY=");
    expect(envExample).toContain("SUPABASE_SERVICE_ROLE_KEY=");
    expect(envExample).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(envExample).not.toMatch(/sb_(secret|publishable)_[A-Za-z0-9_-]+/);

    const gitignore = readFileSync(path.join(repoRoot, ".gitignore"), "utf8");
    expect(gitignore).toContain(".env");
    expect(gitignore).toContain(".env.*");
    expect(gitignore).toContain("!.env.example");
    expect(gitignore).toContain("supabase/.temp/");
  });
});

# Estudio Audiovisual Michinoticiero

Fundación técnica inicial para la plataforma de producción de **El Michinoticiero**.

## Stack
- Next.js 16.5.1 / React / TypeScript / App Router
- Tailwind CSS
- Supabase (`@supabase/ssr`, `@supabase/supabase-js`)
- Vercel
- Vitest y Playwright
- GitHub Actions

## Requisitos
- Node.js 22.x
- npm 10+

## Inicio local
```bash
npm install
cp .env.example .env.local
# Completar NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY
npm run dev
```
Abrir http://localhost:3000.

## Validación
```bash
npm run lint
npm run typecheck
npm run test
npm run build
```

## Alcance de este paquete
Incluye estructura de aplicación, pantalla inicial, configuración de calidad, pruebas mínimas, CI y documentación de arquitectura preliminar.

No incluye todavía:
- Esquema/migraciones de negocio ni políticas RLS.
- Autenticación ni autorización funcional.
- Proveedores IA/voz/animación.
- Worker de render, FFmpeg ni colas productivas.
- Integración de redes sociales, Gmail o WhatsApp.
- Publicación real ni almacenamiento audiovisual productivo.

## Seguridad
Nunca subir `.env.local`, tokens, claves privadas ni `service_role`. Las variables `NEXT_PUBLIC_*` son visibles al navegador y solo deben contener valores publicables.

## Documentos
- `docs/architecture/ARCHITECTURE.md`
- `docs/architecture/ADR-0001-platform-foundation.md`
- `docs/product/PRD-BASELINE.md`
- `docs/operations/INITIAL_COMMIT.md`
- `docs/operations/CI.md`
- `supabase/README.md`

## Estado
Paquete de inicialización preparado para revisión. No se ha creado ningún commit ni se han modificado GitHub, Supabase o Vercel.
# estudio_audiovisual_michi

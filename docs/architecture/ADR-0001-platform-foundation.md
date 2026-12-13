# ADR-0001: Plataforma base

- Estado: Propuesto
- Fecha: 2026-12-13

## Contexto
Se requiere una base mantenible para el panel de un estudio audiovisual con flujos editoriales, producción asistida por IA, aprobaciones y distribución.

## Decisión propuesta
- Next.js 16.5.1 + React + TypeScript + App Router.
- Tailwind CSS para estilos iniciales.
- Supabase para backend gestionado, autenticación y datos.
- Vercel para la aplicación web.
- GitHub para control de versiones y CI.

## Consecuencias
- El render audiovisual largo se diseñará como servicio desacoplado; no se ejecutará dentro de una petición web convencional.
- El esquema de Supabase y sus políticas se crearán mediante migraciones revisadas.
- La arquitectura de almacenamiento audiovisual permanece abierta hasta evaluar volumen, retención y costes.
- Las versiones de dependencias se fijarán mediante lockfile en el primer ciclo de instalación validado.

## Alternativas no resueltas
La selección del worker, proveedor de almacenamiento de medios y proveedores IA se difiere a ADRs específicos.

# Supabase: punto de partida

Proyecto asociado: `https://wfohhnghckeddzcmshbe.supabase.co`

Todavía no se incluyen tablas ni políticas RLS. Antes de crear el esquema se debe aprobar el modelo de datos, el modelo de identidad del administrador y las reglas de acceso.

Reglas:
- Toda tabla expuesta por la API deberá tener RLS habilitado y políticas explícitas.
- No usar `service_role` en el navegador ni en variables `NEXT_PUBLIC_*`.
- Mantener migraciones versionadas en `supabase/migrations/`.
- No almacenar masters audiovisuales de gran tamaño en tablas PostgreSQL.
- La estrategia de almacenamiento, retención, copias y URLs firmadas se decide en el diseño de arquitectura.

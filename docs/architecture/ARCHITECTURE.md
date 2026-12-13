# Arquitectura objetivo — borrador 0.1

## Estado
Documento de arranque técnico. No constituye todavía una arquitectura aprobada ni autoriza despliegues productivos.

## Principios
1. Next.js App Router + TypeScript para el panel web.
2. Supabase para identidad, datos operativos y servicios backend seleccionados.
3. Vercel para desplegar la aplicación web; no asumir que es el entorno del render audiovisual largo.
4. Procesamiento de video desacoplado mediante workers/colas, con reintentos, trazabilidad e idempotencia.
5. Almacenamiento audiovisual diseñado por clase de activo y política de retención.
6. Integraciones externas mediante adaptadores; proveedores sustituibles cuando sea viable.
7. Toda publicación exige aprobación expresa de la versión final.
8. Los procesos deben ser observables, reanudables y auditables.

## Dominios funcionales previstos
- Mesa editorial: fuentes, noticias, evaluación, verificación y decisiones.
- Personajes: ocho fichas oficiales, referencias visuales, voces, versiones y aprobaciones.
- Guiones y escaleta: asignación de secciones/personajes y distribución temporal.
- Producción: cápsulas, assets, jobs de render y evidencias.
- Calidad: contratos por formato, verificaciones técnicas y bloqueos.
- Edición: ensamblaje y revisión del programa final.
- Publicación: preparación por canal, aprobación, publicación idempotente y métricas.
- Operación: calendario, alertas, costes, almacenamiento, respaldos y auditoría.

## Flujo editorial de alto nivel
Fuentes → evaluación/verificación → selección aprobada → guion/escaleta → producción → QA → ensamblaje → aprobación final → publicación.

La aprobación de noticias no equivale a aprobación de publicación. Si falta la aprobación final, el material permanece pendiente.

## Separación de ejecución
- Web/API: operaciones interactivas y de duración acotada.
- Worker audiovisual: render y tareas largas, fuera de una petición web corta.
- Base de datos: estados, metadatos, relaciones, auditoría y colas según diseño.
- Object storage: masters, finales, intermedios y evidencias, según política definida.

## Pendientes de decisión
- Proveedor/hosting del worker y motor FFmpeg.
- Proveedor y clases de almacenamiento audiovisual.
- Esquema de datos, RLS y autenticación de administrador.
- Proveedores de IA, voz, animación y generación.
- APIs/permisos de plataformas sociales.
- Integración Gmail y WhatsApp Business.
- Umbrales cuantitativos de QA, alertas y política de reintentos.
- Backups, recuperación y retención de activos/analítica.
- Estrategia de entornos, dominios y gestión de secretos.

# Referencia de producto

Fuente de trabajo: `PRD_Estudio_El_Michinoticiero_v0.6.docx` (borrador consolidado para validación, 13-dic-2026).

El PRD v0.6 no está formalmente aprobado. Este repositorio no declara implementados sus requisitos por incluir una estructura inicial.

Reglas de producto que condicionan la arquitectura:
- El baseline PRD v0.6 describía un único usuario administrador; AG-ADM-001 registra la decisión aprobada de permitir dos administradores con derechos iguales. El cambio requiere la migración 0023 y no implica por sí solo que el aprovisionamiento ya se haya realizado.
- El administrador selecciona/aprueba noticias y aprueba expresamente la versión final antes de publicar.
- La ausencia del administrador nunca significa aprobación.
- Las ediciones extraordinarias y festivas requieren aprobación de propuesta y de versión final.
- Reintentos de publicación deben ser idempotentes.
- Comentarios y mensajes pueden analizarse y generar borradores, pero no se responden automáticamente.
- Google Drive se difiere a una etapa posterior.
- Monetización, multi-programa y colaboradores son etapas posteriores.
- Los procesos audiovisuales largos deben ejecutarse en worker desacoplado, no en una petición web corta.
- La conservación de finales, intermedios, respaldos y analítica requiere políticas por definir.

Antes de cerrar la arquitectura, depurar en el PRD: aprobación de materiales intermedios, clasificación de QA frente a conectores de distribución, alcance futuro de Drive, estrategia de proveedores y criterios cuantitativos de QA.

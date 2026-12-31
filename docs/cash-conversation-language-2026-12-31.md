# Pago de contado e idioma de conversación — 2026-12-31

## Problema y corrección

- El detector del resumen tenía una ruta de respaldo que contaba `cash` como señal de inglés y también analizaba nombres y etiquetas de vehículos. Ahora ignora las etiquetas de pago y usa palabras completas de los campos de cualificación; el idioma explícito sigue teniendo prioridad.
- El normalizador aplanaba los saltos de línea y sumaba todo el historial, por lo que el inglés antiguo podía dominar después de que el comprador empezara a escribir en español, o viceversa. Ahora conserva los mensajes separados y toma la evidencia reciente con al menos dos señales netas de un idioma. Las respuestas breves y `cash/de contado` por sí solos mantienen el contexto anterior. Se excluyen cabeceras de anuncios y etiquetas generadas de interpretación de imágenes.
- El panel usa el mismo formateador para el resumen visible y la copia. Los pagos de contado se presentan según `qualificationLanguage`, incluso con un resumen guardado previamente en otro idioma y al cambiar ES/EN de la interfaz.
- Se actualizó el código fuente y el archivo generado de GHL Custom Code en el repositorio. Esta publicación en GitHub/OCI no modifica acciones instaladas en workflows externos.
- Se corrigió un parámetro heredado sin uso que impedía pasar lint, conservando el contrato del constructor del webhook.

La consulta de diagnóstico a producción fue de solo lectura. En la muestra apareció un resumen inglés guardado junto con idioma español. No se modificaron registros históricos ni se enviaron mensajes a clientes.

## Validación local

- Tres regresiones nuevas fallaron antes de la corrección: cambio EN→ES, cambio ES→EN y resumen cash sin idioma explícito.
- Suite Vitest: **1.533 aprobadas, 110 omitidas** por condiciones de entorno. Las integraciones que requieren PostgreSQL/Docker no se ejecutaron; Docker Desktop no estaba disponible.
- Revisión final del normalizador y construcción de resumen: **529 aprobadas**.
- Regresión del webhook/reprocesamiento después del ajuste de lint: **7 aprobadas**.
- Playwright: **52 aprobadas, 2 omitidas** por la configuración de la suite. Incluye español/inglés, escritorio/móvil, resumen antiguo en el otro idioma, cambio de idioma de interfaz y portapapeles.
- Build de backend/frontend, typecheck, lint y `git diff --check`: aprobados. El backend se recompiló tras el ajuste final del constructor.
- Capturas y registros de QA se conservan localmente, fuera del commit.

## Archivos de aplicación

Backend: `collector-normalizer/index.ts`, `collector-normalizer/language-normalizer.ts`, `message-builder.ts`, el módulo `05-qualification-pipeline.js` y su entrada generada `ghl-collector-normalizer.js`, más el ajuste de lint en `webhooks/application/webhook.service.ts`.

Frontend: `presentation/operator/OperatorDashboard.tsx`.

Las pruebas modificadas están en `collector-normalizer.spec.ts`, `ghl-collector-normalizer.spec.ts`, `message-builder.spec.ts` y `cash-payment-language.spec.ts`.

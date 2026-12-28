# Captura de MP4 sin texto y deduplicación

## Cambio implementado

El webhook de Country Club podía llegar con cuerpo y adjuntos vacíos aunque el archivo estuviera disponible en HighLevel. La API ahora consulta el mensaje nativo usando el token de la fuente cuando necesita recuperar un adjunto. Verifica cuenta, contacto, canal y dirección entrante. Si falta el ID del mensaje, exige una única coincidencia reciente; los casos ambiguos se rechazan para evitar asociar un archivo al contacto o mensaje incorrectos. Los errores del proveedor se devuelven como indisponibilidad temporal.

Se conservan el ID nativo y la conversación nativa para que webhook y sincronización compartan la misma identidad. También se reconocen esos IDs dentro de `customData` y del objeto nativo `message`.

La sincronización puede adoptar una captura anterior con ID sintético cuando hay una única coincidencia de los adjuntos por URL y proximidad temporal. Conserva la fila del mensaje y sus adjuntos existentes; no mezcla mensajes nativos distintos que remitan el mismo archivo.

## Validación ejecutada

Se generó un MP4 de prueba de un segundo, H.264, 160×120, sin audio, de 2.290 bytes. No contiene datos personales. Fixture: `apps/api/src/features/webhooks/tests/fixtures/silent-video.mp4`.

La validación usa la aplicación Nest completa, las rutas HTTP reales de captura y sincronización y una instancia PostgreSQL Docker aislada en `127.0.0.1:55433`. La API externa de HighLevel se representa mediante un servidor local con sus contratos de búsqueda y mensajes. Por tanto, esta evidencia acredita el comportamiento de la aplicación local; no acredita una ejecución del workflow real de HighLevel.

| Escenario | HTTP de captura | Antes de sincronizar | Después de sincronizar |
| --- | --- | --- | --- |
| Webhook sin texto ni adjunto; recuperación del MP4 nativo | 200 | 1 mensaje / 1 adjunto | 1 mensaje / 1 adjunto, tras dos sincronizaciones |
| MP4 declarado como `video/mp4`, sin texto | 200 | 1 mensaje / 1 adjunto | 1 mensaje / 1 adjunto |
| Captura con ID sintético y posterior ID nativo | 200 | 1 mensaje / 1 adjunto | 1 mensaje / 1 adjunto, tras dos sincronizaciones |

El reintento del primer webhook devolvió `duplicate_ignored`. Las sincronizaciones se solicitaron por `/api/webhooks/ghl/conversations/run-guard`, incluyendo la resolución real de la conversación y la reconciliación de la aplicación.

Resultados: 144 pruebas unitarias relevantes aprobadas y 3 pruebas HTTP/PostgreSQL aprobadas. Compilación de la API, TypeScript y ESLint de los archivos afectados aprobados.

Evidencia generada: `output/qa/captionless-mp4-local-validation.json`. Suite: `apps/api/src/features/webhooks/tests/integration/media-capture-local-db.spec.ts`. Se habilita con `MEDIA_CAPTURE_DATABASE_URL` y exige una URL de PostgreSQL local; sin ella se omite para impedir una ejecución accidental contra producción.

## Base de datos del clasificador actual

Se confirmó mediante consulta de solo lectura que la BD configurada para OCI es PostgreSQL 17.11 en Supabase, base `postgres`. La API obtiene su conexión de `DATABASE_URL`. La BD contiene las tablas de leads, conversaciones, adjuntos y memoria de clasificación.

El registro de despliegue de esa BD coincide con `/api/deployment/status` del servicio OCI: commit `440daca5fe9efbef4ce058233fb385c3fc449b1b`. La BD tenía ingresos del mismo 28/12. Evidencia sin credenciales: `tmp/classifier-database-verification.json`.

## Alcance pendiente

La evidencia de este documento corresponde a la validación local. El despliegue se comprueba por separado comparando el SHA publicado en GitHub con el SHA activo de OCI. No se ha ejecutado el workflow real de HighLevel con un MP4 de prueba ni se modificaron los dos mensajes reales reportados o los duplicados históricos del 25/12. Guardar el adjunto no implica análisis visual del contenido del video.

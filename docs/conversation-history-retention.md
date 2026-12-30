# Retención del historial de conversaciones

Esta función elimina el contenido pesado de mensajes antiguos sin borrar contactos, fichas por dealer ni sus datos normalizados. Mantiene IDs, dirección y fechas para deduplicación, reingreso y contexto, y conserva la atribución Meta en un payload mínimo. Los mensajes con adjuntos o referencias de medios permanecen completos. La limpieza se programa **todos los viernes a las 12:00 p. m. de Colombia**, conservando al menos 30 días de historial.

## Elección de la automatización

| Opción | Aplicación en DealerAdmin |
| --- | --- |
| Procedimiento almacenado con agenda en Supabase | Obliga a duplicar reglas de elegibilidad, extracción de referencias de medios y respaldos fuera de la BD. No se elige como ejecutor. |
| Trigger de borrado | Se dispara con escrituras, no representa una agenda semanal y podría añadir carga al ingreso de mensajes. Se utiliza únicamente para impedir reimportaciones. |
| Temporizador dentro de cada proceso API | Depende de reinicios y réplicas; no se elige para iniciar una limpieza larga. |
| Tarea de aplicación invocada por systemd en OCI | **Elegida**: reutiliza validaciones, toma respaldos privados y mantiene una agenda persistente en PostgreSQL. |

`dealeradmin-history-retention.timer` tiene una activación explícita cada viernes a las 12:00 en `America/Bogota` y comprobaciones horarias para recuperar trabajo pendiente. La aplicación solo limpia cuando `next_run_at` ha vencido. La agenda inicial y la siguiente ejecución se calculan para el próximo viernes a las 12:00 de Colombia, sin depender de la zona horaria del servidor. Completar un reintento otro día no desplaza el horario semanal.

El bloqueo de sesión de PostgreSQL evita ejecuciones simultáneas. Un fallo no avanza la fecha; el corte de datos queda guardado en `pending_cutoff` para continuar el mismo lote en el siguiente intento. Los cortes ya completados no se repiten. Un lote limitado que queda incompleto también permanece pendiente. El temporizador de calendario es persistente para recuperar una comprobación omitida durante una parada del servidor.

Referencias: [temporizadores persistentes de systemd](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html), [bloqueos consultivos de PostgreSQL](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS).

## Protección y alcance

- `conversations.history_pruned_before` establece el corte por contacto, ubicación y canal, también para hilos nativos nuevos de esa misma identidad.
- `conversation_messages.history_redacted_at` identifica mensajes cuyo texto y payload completo ya se retiraron. El trigger de la migración impide que un reintento los rellene y bloquea mensajes anteriores al corte, incluidos IDs antiguos bajo otro hilo.
- Guard filtra el historial retirado antes de persistir y no guarda páginas completas de mensajes en logs de respuesta.
- Webhooks retrasados se ignoran sin volver a crear transcripts. Si el webhook de un contacto con retención no trae fecha, se verifica el mensaje nativo con el token configurado de su dealer. Se comprueban ubicación, contacto, canal, dirección, ID y fecha. Cuando falta también el ID, se busca el mensaje entrante real por contenido en la conversación de ese contacto. Errores o datos insuficientes de GHL devuelven 503 para permitir reintento, en lugar de guardar contenido sin verificar su antigüedad.
- Nuevos hilos heredan la normalización guardada. Reparaciones de un historial incompleto son aditivas: conservan los datos conocidos y las correcciones manuales.
- El visor oculta los registros sin contenido e informa desde qué fecha se retiró el historial; muestra los documentos preservados y los mensajes nuevos.

Solo son elegibles conversaciones inactivas anteriores al corte, con snapshot y ficha enviada. Se excluyen contactos pendientes, parciales, con ventana activa, reingreso sin atender, errores o trabajos Guard pendientes, medios pendientes/fallidos y pausas pendientes. Se revisan también sus conversaciones hermanas. No se borran filas de contactos, fichas, eventos, intentos, pausas ni adjuntos.

## Aplicación

Primero publicar y arrancar la aplicación que incluye esta función en todos sus procesos. Las migraciones `1710000064000-ConversationHistoryRetention` y `1710000065000-HistoryRetentionSchedule` están registradas tanto en el migrador CLI como en el arranque del API. Agregan estructura, protección y agenda. El temporizador se instala solo después de confirmar el nuevo commit de la API; el código nuevo debe estar activo antes de ejecutar la limpieza.

Configurar explícitamente `DATABASE_URL` para la BD elegida. El comando no lee automáticamente `.env.local` ni `.env.oci`. Desde `apps/api`, revisar un lote de hasta 100 conversaciones:

```powershell
pnpm prune:conversation-history --before=2026-11-30T00:00:00Z --limit=100
```

Después de revisar el resultado, aplicar exactamente ese corte con respaldo local:

```powershell
pnpm prune:conversation-history --before=2026-11-30T00:00:00Z --limit=100 --apply --backup-dir=C:/private/dealeradmin-history-backups
```

El corte debe conservar al menos 30 días y el lote admite de 1 a 1.000 conversaciones. Por defecto el comando solo consulta. `--apply` requiere una carpeta de respaldo. Se guarda un archivo comprimido por conversación antes de retirar contenido; si falla la escritura, esa conversación se revierte. Los respaldos contienen datos originales y permanecen fuera del repositorio y de las publicaciones.

La limpieza toma el mismo bloqueo por contacto que los webhooks y bloquea sus conversaciones para coordinarse con Guard. Revalida la elegibilidad dentro de la transacción. Un mensaje nuevo que haya llegado primero evita limpiar ese contacto. Cada conversación se confirma por separado; si un lote falla después de algunos contactos, los respaldos anteriores documentan los ya confirmados y se puede volver a previsualizar y continuar. Repetir el mismo corte no vuelve a retirar lo ya procesado.

## Ejecución periódica y respaldo

La tarea `pnpm --filter api run:history-retention` procesa conversaciones elegibles y logs exitosos de más de 30 días en lotes. Conserva logs fallidos o pendientes, el último log y el contador de intentos de cada conversación, y todos los eventos, intentos y pausas operativas. Después ejecuta vacuum normal para reutilizar espacio; no usa `VACUUM FULL`.

`HISTORY_RETENTION_BACKUP_DIR` apunta a `/var/lib/dealeradmin/history-retention`, montado desde el host OCI. Así los respaldos sobreviven a recreaciones del contenedor. Se escriben comprimidos con permisos privados y se sincronizan a disco antes de modificar el lote. La tarea se detiene si queda menos de 512 MiB disponibles. Los respaldos no se eliminan automáticamente.

Se limita cada ejecución a 100 lotes de 100 conversaciones y 1.000 logs por tabla/lote. La unidad tiene un límite de 35 minutos para el proceso. Un fallo o trabajo incompleto queda pendiente para el siguiente chequeo horario. La agenda y el resumen se consultan en `history_retention_schedule`; el historial del ejecutor se consulta con `journalctl -u dealeradmin-history-retention.service`.

## Aviso al administrador

Después de cada ejecución completada, DealerAdmin muestra un modal en la consola con fecha, conversaciones tratadas, mensajes y logs retirados y próxima limpieza. Confirma que se conservaron leads, calificación y documentos. Si la limpieza falla, muestra que quedó pendiente y se reintentará; no muestra como actuales los conteos de un ciclo anterior.

La consola consulta el aviso al entrar, recuperar el foco y cada minuto mientras está visible. Si el administrador no está conectado, el aviso queda pendiente para su siguiente acceso. Al pulsar **Entendido**, la confirmación queda en la BD para esa ejecución y se respeta entre sesiones y dispositivos de la cuenta administrativa. Otro ciclo genera un aviso nuevo; reintentos del mismo error no repiten un aviso que ya fue confirmado.

Los endpoints de consulta y confirmación requieren sesión. La confirmación de un aviso anterior no puede ocultar uno nuevo. La migración `1710000066000-HistoryRetentionNotifications` añade el registro de confirmación. No se envían correos, WhatsApp ni notificaciones fuera de la aplicación.

**Entendido solo confirma el aviso del ciclo actual. El mismo modal vuelve en la siguiente limpieza semanal con sus nuevos conteos y fechas, incluso si ese ciclo no encontró contenido elegible.** Si un error permanece sin resolver, se vuelve a avisar cada semana; los reintentos horarios no generan el mismo modal repetidamente. El modal presenta las fechas en hora de Colombia y recuerda el horario de los viernes a las 12:00 p. m.

## Verificación

Las pruebas de PostgreSQL y HTTP se ejecutan exclusivamente con `HISTORY_RETENTION_E2E_DATABASE_URL` apuntando a `localhost` o `127.0.0.1`. Cubren:

- fichas y snapshots exactos antes/después, atribución y documentos;
- reenvíos antiguos de webhook, reingreso de GHL y protección SQL directa;
- nuevos mensajes con y sin fecha de workflow, recuperación de fecha nativa y aislamiento de contactos;
- hilos nuevos, reparaciones dirigidas, visor e idempotencia;
- reversión si falla el respaldo.

La reversión de la migración elimina la protección pero no reconstruye textos borrados. Para recuperar contenido se necesitan los respaldos originales. `VACUUM (ANALYZE)` permite reutilizar espacio después de retirar contenido; el tamaño físico del panel puede requerir una compactación posterior separada.

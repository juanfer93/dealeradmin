# Identidad del contacto y aislamiento por dealer

## Comportamiento

- Se elimina la copia de leads entre dealers de la interfaz, del servicio y de los fixtures. Las rutas antiguas de copia y transferencia responden HTTP 410 después de validar la sesión; no escriben datos.
- La ubicación GHL determina el dealer. Los aliases históricos se permiten únicamente cuando pertenecen al mismo dealer. Los textos libres del webhook no deciden el destino.
- La misma persona puede tener leads independientes en dos dealers si escribe a las cuentas de ambos. El teléfono no tiene unicidad global.
- Dentro de un dealer, el nombre normalizado y el teléfono identifican la ficha original que ya llegó a `queued` o `sent`. Otro hilo o Contact ID de GHL se vincula a esa ficha; no se sustituye su cualificación por una ficha vacía.
- Los hilos se muestran juntos por canal en el visor existente. Cada hilo conserva sus identificadores nativos, mensajes y documentos. Las siguientes entregas de GHL encuentran el lead canónico a través de esas identidades.
- La unificación no requiere esperar. El aviso «volvió a escribir» requiere al menos **12 horas de inactividad**, medidas por la última conversación del contacto en ese dealer. Se utiliza la pestaña y el indicador existentes. El reenvío del mismo evento no genera otro aviso.
- La comprobación del regreso sucede antes del bloqueo de contactos enviados. Un mensaje posterior a las 12 horas puede reabrir la ficha para seguimiento sin borrar los hechos guardados.

## Base de datos

La migración `ExclusiveDealerOwnership1710000067000` agrega `leads.owner_dealer_id`, resuelve el propietario mediante el catálogo y sus aliases y añade restricciones mediante triggers. Bloquea nuevas relaciones con otro dealer, cambios de propietario, ubicaciones ajenas y conversaciones movidas entre dealers. Las cuentas GHL compartidas conservan la asignación original una vez establecida.

La migración no borra ni mueve copias históricas entre dealers. Esos registros requieren una revisión independiente si se desea depurarlos. El endurecimiento impide crearlos o utilizarlos para reconocer como propio un contacto que pertenece a otro dealer.

La recepción de hilos simultáneos se serializa por propietario antes de bloquear las filas de leads. Dos entregas concurrentes convergen en la misma ficha y no duplican el aviso. Los dealers independientes conservan procesamiento independiente.

El diagnóstico inicial de producción fue de solo lectura: `tmp/audit-dealer-ownership.mjs`, con resultado agregado en `tmp/dealer-ownership-audit.json`. No exporta nombres ni teléfonos. Encontró 318 leads con más de una relación de dealer; ese dato describe el momento del diagnóstico, no una depuración realizada.

## Compatibilidad y validación

Se conservan los flujos de cualificación, documentos, reportes, copia de texto al portapapeles y limpieza semanal del viernes a las 12:00 de Colombia. La limpieza sigue impidiendo rehidratar mensajes ya retirados; un hilo unido hereda ese límite.

Las pruebas de `dealer-identity-docker.e2e.spec.ts` utilizan exclusivamente PostgreSQL local y fixtures sintéticos. Cubren `sent`, `queued`, hilos divididos antes y después de 12 horas, el mismo contacto en dos dealers, nombres distintos con el mismo teléfono, idempotencia, restricciones SQL y visor. La suite de retención verifica además los mensajes, documentos, cualificación, horario y modal de limpieza. Chromium comprueba la ausencia de copia entre dealers y la continuidad del visor y del modal.

La nueva migración debe publicarse junto con el backend y el frontend. No se debe desplegar el código de identidad contra una base que todavía no tenga la migración.

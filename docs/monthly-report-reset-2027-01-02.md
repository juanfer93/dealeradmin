# Corrección del corte mensual de enviados — 2 de enero de 2027

## Incidente confirmado en OCI

El corte de diciembre corresponde al período semiabierto del 1 de diciembre de 2026 a las 12:00 al 1 de enero de 2027 a las 12:00, zona `America/Bogota` (17:00 UTC).

- El temporizador se activó el 1 de enero a las 17:00:20 UTC. El servicio terminó con `203/EXEC`: systemd no pudo ejecutar `/usr/bin/sudo` por permiso denegado.
- Un intento posterior de exportación terminó el 1 de enero a las 22:33:25 UTC con `column ld.id does not exist`. La clave de `lead_dealers` es `(lead_id, dealer_id)`.
- No existía una entrega `2027-01` registrada. El servicio archiva los enviados después de enviar y registrar el reporte, por lo que los enviados anteriores al corte seguían visibles.

## Cambios

- El orden del Excel mensual usa las columnas reales de la clave compuesta y conserva el orden cronológico por dealer.
- Un período con entrega confirmada `sent` puede completar el archivo de enviados en un reintento sin generar ni enviar otro correo. Los estados no confirmados y las simulaciones no reinician contadores.
- El cliente SMTP exige la aceptación `250` tras transmitir el adjunto; un rechazo no se registra como entrega exitosa ni activa el archivo.
- El servicio de OCI ejecuta Docker directamente como root, con el mismo acceso administrativo a Docker que antes se obtenía mediante sudo. Se comprobó esta ruta desde systemd en OCI sin enviar correos.
- El servicio reintenta fallos cada 15 minutos. El temporizador mantiene el día 1 a las 12:00 de Bogotá y su ejecución persistente.

El archivo solo actualiza `queue_archived_at` y `updated_at` de relaciones `sent` no archivadas con `sent_at` anterior al corte (o sin fecha, según la regla existente). Conserva pendientes, enviados a partir del corte, leads e historial. No requiere migración ni cambios de frontend.

## Validación local

- Compilación de API y web: correcta. El frontend de E2E se compiló con `API_URL=http://127.0.0.1:3010`.
- Suite general Vitest: 1.543 pruebas correctas; 112 omitidas por sus condiciones de integración. La integración mensual se ejecutó expresamente por separado.
- Regresiones mensuales y SMTP después del último ajuste: 20 correctas, incluidas aceptación `250` y rechazos `450`/`550`.
- PostgreSQL 16 local aislado, con esquema inicial real y ExcelJS real: 2 correctas. Cubren cambio de año, límites inclusivo/exclusivo, pendientes, conservación de registros y recuperación de archivo después de entrega confirmada sin segundo correo. El correo de estas pruebas es un doble local.
- Playwright: 10 pruebas correctas de operación de colas, aislamiento de dealers y protección de reportes.

Para repetir la integración mensual, definir `MONTHLY_REPORT_TEST_DATABASE_URL` apuntando exclusivamente a un PostgreSQL local de pruebas y ejecutar:

```powershell
pnpm exec vitest run apps/api/src/features/reports/tests/integration/monthly-report-postgres.spec.ts
```

La prueba crea y elimina únicamente su esquema temporal. Rechaza hosts que no sean localhost.

## Recuperación del período pendiente

Después de confirmar el commit en `/api/deployment/commit`, ejecutar el servicio mensual instalado sin `force`. La clave única `2027-01` evita reenviar una entrega ya registrada. Comprobar el resultado del servicio, el registro de entrega, el historial de exportación y que no queden enviados visibles anteriores al 1 de enero a las 17:00 UTC. La confirmación SMTP acredita aceptación por el servidor, no lectura ni recepción final en el buzón.

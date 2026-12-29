# Arlington Woodbridge ventas

Arlington Woodbridge ventas se registra como dealer independiente con código `ARL-VENTAS`, Location ID `FYDadNYsyorrukI7BJNR` y zona `America/New_York`. El dealer `ARL-WOOD` conserva su ubicación `9v8zH9Y5eLiiJwZTZDci`, su historial y el filtro de páginas sociales existente.

La entrada nueva es `POST /api/webhooks/ghl/customer-replied/arlington-ventas`, protegida por el mismo guard de autenticación de webhooks. Admite Messenger, Instagram normalizado como Messenger y WhatsApp. Rechaza una ubicación explícita diferente de la configurada para ventas. Guard y reconciliación resuelven la nueva ubicación a su fuente y token propios.

Las variables privadas son `GHL_PRIVATE_TOKEN_ARLINGTON_VENTAS` y `GHL_QUEUED_PAUSE_WEBHOOK_URL_ARLINGTON_VENTAS`. Sus valores se mantienen fuera de Git. La segunda apunta al trigger generado en la subcuenta nueva; nunca al trigger del dealer original.

## Workflows de HighLevel

Se copiaron desde Arlington Motors of Woodbridge estos workflows usando Chrome:

- Captura: `31fcc81c-a2af-4550-8046-73840afb1c46`, renombrado a `dealerADMIN - Capture Customer Replied - Arlington Woodbridge ventas`. La acción Webhook se guardó con el endpoint nuevo.
- Pausa: `e1626acf-4fdb-4143-8a4e-f7bc93979eb9`. Se recibió una muestra sintética y se guardó la referencia de mapeo del trigger Inbound Webhook.

Ambos workflows se verificaron publicados en Chrome, perfil Juan Pacheco. La pausa comprueba `event=dealeradmin.conversation_queued` y la ubicación nueva, busca por `contactId`, conserva el bot asignado y lo deja inactivo con reactivación a las 24 horas. La captura tiene reingreso habilitado y `Stop on response` desactivado. Se verificaron el código de teléfono, su referencia de salida y los campos del webhook. La huella de la cabecera secreta coincide con la configuración de OCI; no se publica su valor.

Facebook tiene seleccionada únicamente la página de ventas `115052938251843`; la página del Arlington original no está seleccionada en esta subcuenta. Instagram muestra la conexión de Ventas de Autos de Arlington Motors. WhatsApp aparece sin conectar, por lo que el soporte de ese canal en el backend no implica que esté operativo en HighLevel.

## Ciclos compartidos con los demás dealers

No se agregó una política especial para ventas. El contrato existente abre `waiting_window` al contar con teléfono y vehículo: estabilización inicial de 15 segundos, cuatro revisiones de 30 minutos si faltan datos de entrega, o seis revisiones de cinco minutos si nombre, teléfono, vehículo, down y plazo están completos. La transición a `queued` crea el evento durable de pausa; un nuevo procesamiento del mismo estado no crea otra transición. Los documentos y datos bancarios no determinan la cadencia.

## Validación

- Compilación de API y frontend correcta; TypeScript de ambos correcto.
- Suite Vitest: 1.518 pruebas aprobadas y 92 omitidas por sus condiciones de entorno.
- Verificación posterior de equivalencia de ciclos y transición de pausa: 130 pruebas dirigidas aprobadas, incluidos ocho escenarios nuevos para ventas. No cambió la política de los dealers existentes.
- PostgreSQL local aislado y aplicación HTTP real: tres pruebas aprobadas. Comprueban migración repetible sin modificar el dealer original, captura de la página de ventas bajo la ubicación nueva, deduplicación y rechazo de ubicación incorrecta o falta de autenticación.
- Cuatro E2E dirigidos aprobados, incluida creación de lead en la cola nueva y ausencia en la cola original.
- La suite E2E completa aprobó 46 pruebas y omitió dos; una prueba de cash falló al agotar el tiempo de inicio de sesión durante la ejecución simultánea de suites. Su repetición aislada aprobó correctamente (1/1).
- El token nuevo respondió HTTP 200 al consultar conversaciones en su propia ubicación. La cuenta no tenía conversaciones, por lo que esa consulta no demuestra lectura de mensajes ni una respuesta real de Messenger/Instagram/WhatsApp.

## OCI

El commit de implementación `0f8b9dbb78d6c036155bc9c7291bf3e68b2b7e17` fue confirmado por los endpoints de despliegue, tanto en runtime como en la base, con web HTTP 200. Dentro del contenedor se comprobaron la migración aplicada, ambos dealers activos con UUID distintos, el token nuevo con respuesta HTTP 200 y la URL de pausa de la ubicación nueva.

Una prueba HTTP sintética en la API real de OCI devolvió HTTP 200, conservó un mensaje tras el reintento y asignó la conversación al UUID de ventas. Rechazó la firma ausente con 401 y la ubicación incorrecta con 422. Sus registros de conversación/lead se retiraron al finalizar; se conserva la auditoría técnica del ingreso. No se enviaron mensajes a compradores.

Una auditoría posterior de solo lectura encontró una conversación real de Facebook de la página `115052938251843`: dos mensajes entrantes y dos salientes en HighLevel. Los dos ingresos del workflow respondieron HTTP 200, sin error, con agente de HighLevel `axios/0.21.4`; la conversación local está en `partial`, canal Messenger, asignada al dealer de ventas. El token también permitió leer mensajes nativos con HTTP 200. No se modificó esa conversación.

La captura real ya se observó en producción. Todavía no se ha observado esa conversación llegar a `queued`, por lo que la pausa real sobre ese contacto sigue pendiente de verificación; su configuración se revisó en HighLevel y su transición/evento se verificó en las pruebas automatizadas.

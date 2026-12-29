# Arlington Woodbridge ventas

Arlington Woodbridge ventas se registra como dealer independiente con código `ARL-VENTAS`, Location ID `FYDadNYsyorrukI7BJNR` y zona `America/New_York`. El dealer `ARL-WOOD` conserva su ubicación `9v8zH9Y5eLiiJwZTZDci`, su historial y el filtro de páginas sociales existente.

La entrada nueva es `POST /api/webhooks/ghl/customer-replied/arlington-ventas`, protegida por el mismo guard de autenticación de webhooks. Admite Messenger, Instagram normalizado como Messenger y WhatsApp. Rechaza una ubicación explícita diferente de la configurada para ventas. Guard y reconciliación resuelven la nueva ubicación a su fuente y token propios.

Las variables privadas son `GHL_PRIVATE_TOKEN_ARLINGTON_VENTAS` y `GHL_QUEUED_PAUSE_WEBHOOK_URL_ARLINGTON_VENTAS`. Sus valores se mantienen fuera de Git. La segunda apunta al trigger generado en la subcuenta nueva; nunca al trigger del dealer original.

## Workflows de HighLevel

Se copiaron desde Arlington Motors of Woodbridge estos workflows usando Chrome:

- Captura: `31fcc81c-a2af-4550-8046-73840afb1c46`, renombrado a `dealerADMIN - Capture Customer Replied - Arlington Woodbridge ventas`. La acción Webhook se guardó con el endpoint nuevo.
- Pausa: `e1626acf-4fdb-4143-8a4e-f7bc93979eb9`. Se recibió una muestra sintética y se guardó la referencia de mapeo del trigger Inbound Webhook.

Al redactar este documento ambos workflows siguen en borrador. Queda completar las referencias internas de la condición y búsqueda de contacto de la pausa, revisar la pausa individual por 24 horas y publicar ambos workflows. La conexión de Chrome debe corresponder al perfil Juan Pacheco, donde ya existe la sesión autorizada de HighLevel.

## Validación

- Compilación de API y frontend correcta; TypeScript de ambos correcto.
- Suite Vitest: 1.518 pruebas aprobadas y 92 omitidas por sus condiciones de entorno.
- PostgreSQL local aislado y aplicación HTTP real: tres pruebas aprobadas. Comprueban migración repetible sin modificar el dealer original, captura de la página de ventas bajo la ubicación nueva, deduplicación y rechazo de ubicación incorrecta o falta de autenticación.
- Cuatro E2E dirigidos aprobados, incluida creación de lead en la cola nueva y ausencia en la cola original.
- La suite E2E completa aprobó 46 pruebas y omitió dos; una prueba de cash falló al agotar el tiempo de inicio de sesión durante la ejecución simultánea de suites. Su repetición aislada aprobó correctamente (1/1).
- El token nuevo respondió HTTP 200 al consultar conversaciones en su propia ubicación. La cuenta no tenía conversaciones, por lo que esa consulta no demuestra lectura de mensajes ni una respuesta real de Messenger/Instagram/WhatsApp.

Una captura HTTP sintética, una muestra de mapeo o un workflow en borrador no equivalen a una ejecución de Customer Replied con un mensaje real. La aceptación del canal real requiere un envío controlado después de publicar los workflows.

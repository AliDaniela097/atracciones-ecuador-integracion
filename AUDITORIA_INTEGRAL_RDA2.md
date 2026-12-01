# Auditoría integral RDA2 — Tienda "Atracciones Ecuador"

**Fecha:** 1 de diciembre de 2026 · **Proyecto:** Atracciones Ecuador (nodo `NODE_ATR_ALISSON`) · **Autora:** Alisson Basantes
**Alcance:** revisión de solo lectura del código, contratos, pruebas y despliegue de **tu tienda** frente a los 11 criterios RDA2 y a las consideraciones teóricas del informe de Booking Central que adjuntaste. No se modificó ningún archivo del código.
**Commit revisado:** `7da7daf` (12-nov-2026) **más cambios locales sin subir** (9 archivos modificados, webhooks, `pruebas/` y `mobile_react_native/` sin commit).

## 0. Cómo leer este informe (límites honestos)

- **No tengo el archivo original de la rúbrica.** Usé los 11 criterios (CE01 a CE11) tal como aparecen en el informe de Booking que adjuntaste. Si tu rúbrica oficial los redacta distinto, avísame y ajusto.
- Solo vi **tu** lado. No pude verificar desde aquí el panel de Booking, las tiendas de tus compañeros ni la URL de Azure (la red de este entorno la bloquea). El estado de producción lo tomo de lo que tú me mostraste hoy: health `UP` a las 02:16 UTC.
- Cada afirmación lleva una ruta de archivo. Lo que no pude comprobar está marcado **NO VERIFICADO**. No hay puntaje inventado: abajo digo qué cumple con evidencia y qué depende de la defensa en vivo.

## 1. Resumen ejecutivo

| Criterio | Descripción | Estado |
|---|---|---|
| CE01 | Tienda integrada funcionalmente con Booking (excluyente) | **Depende de verificación en vivo** |
| CE02 | Migración a microservicios | Cumple con reservas |
| CE03 | Consumo correcto de APIs y eventos | Cumple con reservas |
| CE04 | Marketplace web funcional en entorno distribuido | **Cumple** |
| CE05 | Administración operativa | **Cumple** |
| CE06 | API Gateway funcional y configurado | Cumple con reservas |
| CE07 | Contratos documentados y versionados | **Cumple** (con 1 pendiente) |
| CE08 | Pruebas de integración | **Cumple** (sin Pact ni Jest) |
| CE09 | Seguridad (JWT, roles, API Key) | Cumple con reservas |
| CE10 | Desplegado y accesible en Internet | **Depende de la defensa** |
| CE11 | Dominio técnico en la defensa | **Depende de ti** |

**Veredicto:** el código es sólido y está bien probado. Los riesgos reales no son de código sino de **operación**: la base Neon gratis ya se bloqueó una vez, hay código sin subir a Git y varias cosas declaradas en la documentación no están confirmadas en producción.

## 2. Auditoría por criterio

### CE01 — Integración con Booking (condición excluyente)
**Estado:** depende de verificación en vivo.
**Evidencia a favor:**
- Tu nodo `NODE_ATR_ALISSON` con `alisson-atracciones-api.azurewebsites.net` figura registrado en el informe de Booking (CE01, línea 51).
- Contrato OpenAPI 3.1.0 de tu tienda: `backend/contracts/atracciones-openapi-v3.yaml` (líneas 1 y 4), validado en ejecución con Ajv (`backend/src/contract/contract.service.ts:24`, usado en `reservas.service.ts:39`).
- Cliente gRPC hacia Booking con `PushStockUpdate`, `StreamInventoryChanges` y `GetSlotAvailability`: `backend/src/grpc/grpc-inventory.service.ts:19-21` y `:69`; contrato `backend/contracts/proto/inventory.proto:19,23,27`.
- Aviso de check-in a Booking que no bloquea el check-in local: `reservas.service.ts:337`, `backend/src/checkin/booking-checkin.service.ts`.
- Entrada de Booking por `X-API-Key` (rol `PARTNER`): `backend/src/auth/auth.guard.ts:24-27`.
**Reservas:**
- Tus pruebas de integración usan un **simulador de Booking** (`backend/scripts/booking-mock.mjs`), no el Booking real. NO VERIFICADO contra el Booking real en esta revisión.
- Los hallazgos con el líder (`claude/estado-backend-atracciones.md`: formato de `reservation_id`, `customer.name`, cédulas de ejemplo que no pasan módulo 10) figuran sin resolver en mis notas. Confírmalos con Paúl.
- `BOOKING_STOCK_MODE` por defecto es `grpc` (`backend/src/config.ts:42`). NO VERIFICADO qué modo tiene Azure.
**Acción:** antes de la defensa, haz una reserva real desde Booking y muestra que el stock baja y sube en ambos lados.

### CE02 — Migración a microservicios
**Estado:** cumple con reservas.
**Evidencia:**
- 16 microservicios en `microservicios/` (`ms_audit`, `ms_billing_profile`, `ms_booking`, `ms_cart`, `ms_catalog`, `ms_coupon`, `ms_identity`, `ms_inventory`, `ms_invoicing`, `ms_location`, `ms_order`, `ms_payment`, `ms_pricing`, `ms_refund`, `ms_review`, `ms_support`), cada uno con su carpeta, su esquema y su contrato (`ms_inventory/proto`, `schemas`, `db`).
- Base de datos por servicio (una base por microservicio).
- Saga con compensación inversa (LIFO) y cortacircuitos: `backend/src/microservicios/microservicios.service.ts:20-22,36-37`. Prueba de caída y recuperación: `backend/scripts/e2e-resiliencia.mjs`.
**Reservas (di esto tú antes de que te lo pregunten):**
- Los 16 servicios, el backend y la web corren en **un solo App Service B1**; 13 comparten un proceso (hub). Es un punto único de falla (ya lo reconoce `AUDITORIA.md`, hallazgo 6 y `ARQUITECTURA.md`).
- Los microservicios son JavaScript (`.mjs`), no NestJS/TypeORM. El backend usa SQL a mano sobre `pg`.
- El backend tiene su propia base principal además de las de los microservicios. NO VERIFICADO cuál es la fuente de verdad del catálogo cuando coexisten `ms_catalog` y las tablas del backend. Prepara esa respuesta.

### CE03 — Consumo de APIs y eventos
**Estado:** cumple con reservas.
**Evidencia:**
- gRPC saliente (ver CE01) y modo REST/AMQP alternativos (`config.ts:42`, `backend/scripts/e2e-rest-stock.mjs`).
- Bus RabbitMQ: exchange tipo `topic`, cola durable y **DLQ** con `x-dead-letter-exchange` (`backend/src/bus/amqp.service.ts:48,72-75`), eventos CloudEvents (`backend/src/bus/cloudevents.ts`).
- Outbox transaccional y despachador (`backend/src/eventos/outbox.service.ts`).
- Webhooks salientes firmados HMAC-SHA256 con reintentos escalonados 60 s a 6 h (`backend/src/webhooks/webhooks.service.ts:12,176`).
**Reservas:**
- `AMQP_URL` existe solo en Azure; **NO VERIFICADO** que el bus esté conectado en producción (ya lo dice `AUDITORIA.md`, hallazgo 16).
- El `traceparent` de `cloudevents.ts:12` se **genera al azar** en cada evento; no se propaga desde la petición. Es trazabilidad parcial (sí hay `correlationid`).
- No hay Kafka. Es una decisión válida para una tienda, pero no la presentes como arquitectura híbrida RabbitMQ+Kafka.

### CE04 — Marketplace web integrado
**Estado:** cumple.
**Evidencia:** `frontend/src/pages/` (`Catalogo.jsx`, `Detalle.jsx`, `Auth.jsx`, `MisReservas.jsx`) y panel en `frontend/src/pages/admin/`; la web se sirve desde el mismo origen que la API (`backend/src/main.ts:58-61`, carpeta generada por `deploy/build-package.mjs`). Además existe la app móvil `mobile_react_native/` (APK generado).
**Reserva menor:** nunca se midió Lighthouse (`AUDITORIA.md`, pendientes).

### CE05 — Administración operativa
**Estado:** cumple.
**Evidencia:** `frontend/src/pages/admin/` con Atracciones, Cupos, Stock, Reservas, Usuarios, Observabilidad, Webhooks y Dashboard; rutas `/admin/*` protegidas por rol `ADMIN`; sincronización con Booking (`/admin/sync/*`).
**Reserva:** la pantalla de Webhooks y varias mejoras del panel están **sin commit**. Súbelas antes de la entrega.

### CE06 — API Gateway
**Estado:** cumple con reservas.
**Evidencia:**
- Proxy a 11 microservicios REST que solo reenvía rutas `/v1` y descarta `x-internal-key` externa (`backend/src/gateway/ms-proxy.ts:5-6,33`).
- Rate limit por tipo de cliente: socio 600, usuario 300, anónimo 120 y login 20 por minuto (`backend/src/gateway/rate-limit.ts:7,23`).
- Prefijo `/api/v3` y `X-Correlation-Id` (`main.ts:19`, `backend/src/common/http.ts`). Swagger en `/api/docs`. Aggregator `detalle-completo`.
**Reservas:**
- El Gateway es un **módulo del backend**, no un producto como Kong. `gateway/kong.yml` es solo referencia y su propio encabezado dice «NO se ha ejecutado contra Kong real» y «NO está desplegado». Si el docente exige Kong real, este punto falla. Si acepta un gateway propio, cumple.
- El rate limit está en memoria (`rate-limit.ts:11`): se reinicia con cada despliegue.
- `/api/v1` y `/api/v2` no aparecen como versiones propias (la auditoría previa indica que redirigen a v3).

### CE07 — Contratos documentados y versionados
**Estado:** cumple, con un pendiente.
**Evidencia:**
- OpenAPI `3.1.0` con versión SemVer (`atracciones-openapi-v3.yaml:4`), proto de inventario, y `schemas/requests.json` por microservicio.
- Verificador de compatibilidad hacia atrás con línea base (`contratos/check-compat.mjs`, `contratos/baseline/`) ejecutado en cada Pull Request (`.github/workflows/contratos.yml`).
- Esquemas validados en ejecución con Ajv (backend y `microservicios/_shared/rest.mjs:24`).
**Pendientes:**
- Según `AUDITORIA.md` (hallazgo 4), **17 rutas implementadas no están en el YAML** (admin, clientes, `detalle-completo`, trazabilidad, `.ics`). Los webhooks nuevos tampoco. NO VERIFICADO que ya se hayan agregado.
- No hay AsyncAPI para los eventos del bus.
- El YAML solo valida 2 operaciones en ejecución (`CreateReservaRequestV3` y promociones); el resto de entradas se valida a mano.

### CE08 — Pruebas de integración
**Estado:** cumple.
**Evidencia:**
- `backend/scripts/e2e.mjs` (flujo completo, anti-sobreventa, cancelación, check-in, Outbox), `e2e-ms.mjs`, `e2e-resiliencia.mjs`, `test-bus.mjs`, `test-schemas.mjs`, `e2e-rest-stock.mjs`.
- Suite independiente `pruebas/ejecutar-pruebas.mjs` con coeficiente Kappa: último informe guardado (14-nov-2026) con 100 de 100 aprobadas, κ = 1,000. Es una foto de esa fecha.
**Reservas:**
- No hay Jest ni pruebas unitarias con framework dentro de `backend/src` (solo 2 coincidencias de `it(`/`test(`).
- No hay *contract testing* consumidor-proveedor (Pact). Tus contratos se validan por esquema, que no es lo mismo.
- La integración con Booking se prueba contra un simulador.
- CI solo corre contratos; no corre las pruebas ni despliega.
**Acción:** vuelve a ejecutar `node pruebas/ejecutar-pruebas.mjs` el día antes y guarda el informe.

### CE09 — Seguridad
**Estado:** cumple con reservas.
**Evidencia:**
- JWT propio con roles (`auth.service.ts:18-19`), `X-API-Key` con comparación segura para socios (`auth.guard.ts:24-27`), roles ADMIN, OPERADOR, PARTNER y CLIENTE.
- Contraseñas con bcrypt, comparación en tiempo constante aunque el usuario no exista, y freno tras 5 intentos de login (`auth.service.ts:29-31`).
- Webhooks con HMAC-SHA256 (`webhooks.service.ts:176`); bitácora sin datos personales (`observabilidad/bitacora.ts:1-4`).
**Reservas (de `AUDITORIA.md`, hallazgos 1 a 3, 7 a 11):**
- El token sigue válido hasta 8 h aunque se desactive la cuenta.
- Un ADMIN puede desactivar a otro, incluida la cuenta principal.
- El registro público no verifica el correo.
- `JWT_SECRET` tiene valor por defecto conocido y `CORS_ORIGINS` vale `*` por defecto; NO VERIFICADO que Azure los cambie.
- Faltan CSP, HSTS y helmet.

### CE10 — Desplegado y accesible
**Estado:** depende de la defensa.
**Evidencia:** `deploy/azure-deploy.ps1` (App Service Linux B1, HTTPS obligatorio, TLS 1.2, Always On, health check `/api/v3/atracciones/health`) y `deploy/azure-start.mjs`. Hoy el health estuvo `UP` (dato tuyo).
**Riesgos reales:**
- **Neon gratis:** el límite mensual de cómputo se agotó y la API cayó. `DB_KEEPALIVE_MS` de 15 s (`backend/src/db/db.service.ts:39`, `config.ts:13`) mantiene la base despierta y es la causa probable del consumo. Puede repetirse antes de la defensa.
- No hay pipeline de despliegue automático (`.github/workflows/` solo tiene `contratos.yml`) ni Dockerfile.
- Hay cambios locales sin subir. NO VERIFICADO que lo desplegado coincida con tu carpeta.
**Acción:** revisa el consumo de Neon antes de la defensa y despierta la API 10 minutos antes.

### CE11 — Dominio técnico (defensa)
**Estado:** depende de ti. El código es defendible porque la documentación (`README.md`, `ARQUITECTURA.md`, `AUDITORIA.md`) admite sus limitaciones. Prepárate para responder:
1. ¿Por qué un solo contenedor si dices microservicios? (CE02)
2. ¿Qué pasa si Neon se cae? (te pasó; ya lo viviste)
3. ¿Cómo evitas vender más cupos de los que hay? (anti-sobreventa con aforo 5 y 12 compradores: 5 OK y 7 con 409)
4. ¿Por qué gRPC para el stock y REST para las compras?
5. ¿Qué hace la idempotencia y qué pasa si se repite la `Idempotency-Key`? (`reservas.service.ts:33-47`, 24 h)
6. ¿Cuándo se puede cancelar? (hasta N horas antes del turno y antes del check-in; `reservas.service.ts:262-263`)
7. ¿Qué no implementaste y por qué? (Kong real, Kafka, Pact, OpenTelemetry)

## 3. Consideraciones teóricas del informe de Booking, aplicadas a tu tienda

| Requisito | Resultado en tu código |
|---|---|
| gRPC para stock y REST para compras | **Cumple.** gRPC en `grpc-inventory.service.ts`; compras por REST. |
| Base de datos por servicio | **Cumple** en los 16 microservicios. El backend conserva su base propia. |
| Check-in y no cancelar después | **Cumple** en atracciones: `reservas.service.ts:262-263` (409 `RESERVATION_NOT_CANCELLABLE`); check-in idempotente (`:328`). Autos, vuelos y alojamiento no aplican a tu tienda. |
| Categorías recursivas con banderas | **Cumple:** `cat_padre_id` autorreferenciado y `cat_incluye_comida` / `cat_incluye_transporte` (migración 001, líneas 189-196; guía vía tabla de guías). |
| Saga con compensación LIFO | **Cumple** (`microservicios.service.ts:20-22`) con cortacircuitos y modo degradado. |
| RabbitMQ + Kafka | **Parcial.** Solo RabbitMQ (con DLQ). Sin Kafka. |
| Logs solo en archivos, no en la base de datos | **Parcial.** La bitácora va a consola y a un buffer en memoria; **no** escribe a la base (bien), pero tampoco a archivos JSON Lines ni con rotación. Se pierde al reiniciar. |
| Trazabilidad con Correlation-ID | **Cumple** (`X-Correlation-Id`). Sin OpenTelemetry/Jaeger en la tienda; `traceparent` de los eventos es aleatorio. |
| Promociones con descuento máximo | **Cumple** en el contrato: `GET · PUT /atracciones/promociones/contrato` validado con Ajv (`promociones.service.ts:27`). |
| Ajv y resiliencia | **Cumple** (Ajv en ejecución; `e2e-resiliencia.mjs`). |

## 4. Plan de acción antes de la defensa (en orden de riesgo)

1. **Subir a Git** el código local (webhooks, panel, `pruebas/`, `mobile_react_native/`, README) y confirmar que Azure tiene esa misma versión.
2. **Neon:** revisar consumo y decidir sobre `DB_KEEPALIVE_MS` con calma (afecta el health check de Azure).
3. **Reserva real desde Booking** y capturas del stock en ambos lados (CE01).
4. **Confirmar en Azure:** `NODE_ENV=production`, `JWT_SECRET` propio, `CORS_ORIGINS`, `BOOKING_STOCK_MODE` y `AMQP_URL` conectada.
5. **Actualizar el YAML** con las 17 rutas faltantes y los webhooks (CE07).
6. **Volver a correr** `pruebas/ejecutar-pruebas.mjs` y guardar el informe.
7. Despertar la API 10 minutos antes de la defensa y preparar las 7 preguntas de CE11.
8. Declarar abiertamente: gateway propio sin Kong, un solo contenedor, sin Kafka, sin Pact, simuladores de pago y facturación.

## 5. Conclusión

Tu tienda tiene un diseño más completo de lo que pide una tienda individual (contratos con control de compatibilidad, Saga, Outbox, webhooks, pruebas con Kappa, app móvil). Lo que puede costarte puntos no es el código: es **no poder demostrarlo en vivo** (base caída, Booking sin probar de punta a punta, versión desplegada distinta de la local) y presentar como hecho algo que aún está «no verificado». Cierra los puntos 1 a 4 del plan y el informe pasa a cumple en CE01 y CE10.

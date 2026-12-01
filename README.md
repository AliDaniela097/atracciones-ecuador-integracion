# Atracciones Ecuador

Tienda de **atracciones turísticas** de las ciudades con aeropuerto del Ecuador, integrada con **Booking Prototipo**. Incluye un sitio web para turistas, un panel de administración, una app móvil y la integración con Booking (REST, gRPC, eventos y webhooks).

Proyecto individual de **Integración de Sistemas** (PUCE, Ingeniería en Sistemas de Información).

| Dato | Valor |
|---|---|
| Autora | Alisson Basantes |
| Nodo en Booking | `NODE_ATR_ALISSON` |
| Sitio en producción | https://alisson-atracciones-api.azurewebsites.net/ |
| Documentación de la API (Swagger) | https://alisson-atracciones-api.azurewebsites.net/api/docs |
| Estado del servicio (health) | https://alisson-atracciones-api.azurewebsites.net/api/v3/atracciones/health |
| Versión de la API | `v3` (`/api/v3`) |
| Última actualización de este documento | 2026-12-01 |

---

## Tabla de contenidos

1. [Qué es y qué hace](#1-qué-es-y-qué-hace)
2. [Conceptos clave explicados fácil](#2-conceptos-clave-explicados-fácil)
3. [Arquitectura](#3-arquitectura)
4. [Cómo viaja una reserva](#4-cómo-viaja-una-reserva)
5. [Estructura de carpetas](#5-estructura-de-carpetas)
6. [Tecnologías](#6-tecnologías)
7. [Roles y seguridad](#7-roles-y-seguridad)
8. [La API REST v3](#8-la-api-rest-v3)
9. [Base de datos](#9-base-de-datos)
10. [Microservicios](#10-microservicios)
11. [Contratos y compatibilidad (Semana 7)](#11-contratos-y-compatibilidad-semana-7)
12. [Gateway (Semana 8)](#12-gateway-semana-8)
13. [Variables de entorno](#13-variables-de-entorno)
14. [Puesta en marcha local](#14-puesta-en-marcha-local)
15. [App móvil (React Native)](#15-app-móvil-react-native)
16. [Pruebas](#16-pruebas)
17. [Despliegue en Azure](#17-despliegue-en-azure)
18. [Problemas frecuentes](#18-problemas-frecuentes)
19. [Estado real y limitaciones conocidas](#19-estado-real-y-limitaciones-conocidas)
20. [Documentos del repositorio](#20-documentos-del-repositorio)
21. [Créditos y licencias](#21-créditos-y-licencias)

---

## 1. Qué es y qué hace

La tienda vende **experiencias turísticas con cupos por turno**: tours guiados, entradas, excursiones de un día, etc. Cada atracción tiene tarifas (adulto y niño), horarios y un cupo máximo por turno. Booking Prototipo (la plataforma central del curso) consulta y reserva en esta tienda a través de una API con contrato público.

**Tres formas de usarla:**

| Parte | Para quién | Qué permite |
|---|---|---|
| **Sitio web público** | Turistas | Buscar atracciones por nombre o ciudad, ver detalle y cupos en vivo por turno, reservar, descargar el archivo de calendario (`.ics`), ver y cancelar sus reservas. |
| **Panel de administración** (dentro de la misma web, ruta `/admin`) | Administradores y operadores | Crear y editar atracciones, tarifas, horarios y turnos; ver stock; reservas y check-in; usuarios; webhooks; indicadores y bitácora de observabilidad en tiempo real. |
| **App móvil** (`mobile_react_native/`) | Turistas | Catálogo, detalle, reserva con código y QR, «Mis reservas» y cancelación. Solo consume la API ya publicada. |

**Integración con Booking:**

- **REST v3** con contrato OpenAPI (Booking llama a la tienda con una clave `X-API-Key`).
- **Aviso de stock** hacia Booking por gRPC, REST o RabbitMQ (según `BOOKING_STOCK_MODE`).
- **Bus de eventos RabbitMQ**: la tienda escucha eventos de Booking (`order.confirmed`, `saga.compensate`, `payment.refunded`).
- **Outbox**: los avisos se guardan primero en la base de datos y se entregan después, para no perderlos si Booking no responde.
- **Webhooks salientes**: la tienda puede avisar a terceros cuando se crea, confirma o cancela una reserva, o cambia el stock.

---

## 2. Conceptos clave explicados fácil

Si es tu primera vez con estos temas, esta tabla traduce los términos que aparecen en el documento.

| Concepto | Qué significa, sin jerga | Dónde se ve en este proyecto |
|---|---|---|
| **API REST** | Una forma de que dos programas se hablen por internet usando direcciones (`/atracciones`) y verbos (GET para leer, POST para crear). | `backend/` expone `/api/v3/...` |
| **Contrato OpenAPI** | Un documento que dice exactamente qué rutas existen, qué datos reciben y qué responden. Es el «acuerdo» con Booking. | `backend/contracts/atracciones-openapi-v3.yaml` |
| **gRPC** | Otra forma de comunicarse entre programas, más rápida y binaria, definida por un archivo `.proto`. | Aviso de stock a Booking y microservicios internos |
| **Microservicio** | Un programa pequeño que hace una sola cosa y tiene su propia base de datos. | `microservicios/ms_*` (16) |
| **Database-per-service** | Cada microservicio guarda sus datos en **su propia** base y no mira la de los demás. | Una base por servicio en Neon |
| **JWT (token)** | Una «credencial» firmada que la app recibe al iniciar sesión y envía en cada petición para demostrar quién es. | `Authorization: Bearer <token>` |
| **Idempotencia** | Si repites la misma petición (por ejemplo, un reintento por mala señal), el resultado es el mismo y **no se duplica** la reserva. | Cabecera `Idempotency-Key` |
| **Saga** | Una operación larga repartida en varios servicios. Si un paso falla, se **deshacen** los pasos anteriores (compensación). | Reserva: inventario → orden → booking |
| **Outbox** | Un «buzón de salida» en la base de datos: el aviso se guarda junto con la reserva y se envía después. Así no se pierde. | Tabla `outbox_evento` |
| **Cortacircuitos (circuit breaker)** | Si un servicio falla varias veces, se deja de llamarlo un rato para no quedarse esperando. | Hacia los microservicios (15 s) |
| **Modo degradado** | Si los microservicios caen, la tienda **sigue vendiendo** y marca la reserva como degradada. | `reserva.res_ms_ref` |
| **RabbitMQ / bus de eventos** | Un buzón compartido donde los sistemas dejan y recogen mensajes sin conocerse entre sí. | `booking.events` en CloudAMQP |
| **DLQ (cola de mensajes muertos)** | Donde van los mensajes que no se pudieron procesar tras varios intentos. | Bus de eventos |
| **Webhook** | La tienda avisa a una dirección web de un tercero cuando ocurre algo. | `backend/src/webhooks/` |
| **Gateway** | La «puerta de entrada» única: limita peticiones por minuto, reenvía y pone un identificador de seguimiento. | `backend/src/gateway/` |
| **Correlation-ID** | Un número que acompaña a una petición de principio a fin para poder seguirla en los registros. | Cabecera `X-Correlation-Id` |
| **RFC 7807** | Formato estándar para los errores de la API (`type`, `title`, `status`, `detail`, `code`). | Todas las respuestas de error |
| **Rate limit (429)** | Límite de peticiones por minuto; si te pasas, el servidor responde 429. | Gateway |

---

## 3. Arquitectura

```mermaid
flowchart LR
    subgraph Clientes
        WEB["Sitio web y panel admin<br/>(React 18 + Vite)"]
        MOV["App móvil<br/>(React Native + Expo)"]
        BK["Booking Prototipo<br/>(plataforma central)"]
    end

    subgraph AZ["Azure App Service (un solo contenedor)"]
        BE["Backend NestJS<br/>API v3 · Gateway · Outbox · Webhooks<br/>sirve también la web (backend/public)"]
        G3["3 microservicios gRPC<br/>ms_inventory · ms_order · ms_booking"]
        HUB["Hub: 13 microservicios nuevos<br/>(un solo proceso)"]
    end

    DB[("Neon PostgreSQL<br/>una base por servicio")]
    MQ[("RabbitMQ<br/>CloudAMQP: booking.events")]

    WEB -->|REST /api/v3| BE
    MOV -->|REST /api/v3| BE
    BK -->|REST + X-API-Key| BE
    BE -->|gRPC| G3
    BE -->|REST /v1| HUB
    BE --> DB
    G3 --> DB
    HUB --> DB
    BE <-->|eventos| MQ
    G3 -->|aviso de stock: gRPC| BK
    BE -->|stock y check-in: REST o gRPC| BK
```

**Cómo leer el diagrama:**

- Los clientes (web, móvil y Booking) hablan **solo con el backend**; nunca directo con los microservicios.
- El backend valida el contrato, aplica seguridad y límites, y reparte el trabajo a los microservicios.
- Cada servicio guarda sus datos en **su propia base de datos** Neon. Los 13 microservicios nuevos usan una base cada uno dentro del mismo servidor que `ms_inventory`.
- RabbitMQ no está en el camino de las peticiones: si el bus se cae, la API sigue funcionando.

**Dos cosas importantes a declarar (ver [sección 19](#19-estado-real-y-limitaciones-conocidas)):** las carpetas son independientes, pero **el despliegue no lo es** (todo corre en un solo contenedor), y el Gateway vive dentro del backend.

---

## 4. Cómo viaja una reserva

**Crear una reserva (`POST /api/v3/atracciones/reservas`):**

1. El cliente envía la petición con el token JWT (o la clave de socio) y la cabecera `Idempotency-Key` con un UUID. Sin esa cabecera la API responde 400.
2. El backend valida el cuerpo contra el contrato `CreateReservaRequestV3` y revisa el turno y la cédula (con `VALIDATE_CEDULA=true` valida el módulo 10; si falla, 422).
3. Registra la clave de idempotencia (válida 24 h). Si llega la misma clave con el mismo cuerpo, devuelve la respuesta ya guardada; con otro cuerpo responde 409.
4. Reserva el cupo del turno y guarda la reserva en la base de la tienda.
5. Si los microservicios están activos, ejecuta la **Saga**: `ms_inventory` (descuenta cupo) → `ms_order` (orden) → `ms_booking` (reserva). Si algo falla en la secuencia, se deshace lo hecho.
6. Si los microservicios no responden, la reserva **continúa en modo degradado**: queda confirmada en la tienda, marcada como `degradado`, y la bitácora registra un aviso. Los errores de negocio (por ejemplo, sin cupo → 409) **no** se ocultan.
7. Se escribe un evento en el **Outbox** (`RESERVA_CREADA`/`RESERVA_CONFIRMADA`) y el nuevo stock se avisa a Booking.
8. La respuesta incluye el código de reserva, el total, el estado, el enlace `.ics` y la política de cancelación.

**Cancelar una reserva (`POST /api/v3/atracciones/reservas/{id}/cancel`):**

- Regla: se permite hasta **N horas antes del turno** (`atr_horas_cancelacion`, 24 h en las atracciones creadas desde el panel) y **mientras no haya check-in**. La hora del turno se toma en horario de Ecuador (UTC-5).
- Si ya hubo check-in o está vencida → 409 `RESERVATION_NOT_CANCELLABLE`. Si pasó el plazo → 409 `CANCELLATION_WINDOW_EXPIRED`. Si la atracción no admite cancelación gratuita → 409 `CANCELLATION_NOT_ALLOWED`.
- En una sola transacción: cambia el estado a `CANCELLED`, devuelve los cupos al turno, crea el **reembolso simulado del 100 %** y escribe los eventos `RESERVA_CANCELADA` y de stock en el Outbox.
- Después deshace la orden y la reserva en los microservicios (una reserva degradada nunca pasó por ellos).
- La cancelación es idempotente: cancelar dos veces no duplica el reembolso.

**Check-in (`POST /api/v3/atracciones/reservas/{id}/checkin`):** lo hacen ADMIN, OPERADOR o PARTNER; después avisa a Booking.

---

## 5. Estructura de carpetas

```text
Proyecto_Atracciones_Web/
├─ backend/                  API pública v3 (NestJS): contrato de Booking, reservas, administración, bus y gRPC saliente
│  ├─ contracts/             OpenAPI v3 y inventory.proto (fuente de verdad del contrato público)
│  ├─ db/
│  │  ├─ migrations/         001_modelo_relacional.sql, 002_webhooks.sql
│  │  └─ seeds/              001_catalogos.sql, 002_demo.sql (datos de demostración)
│  ├─ scripts/               db.mjs (migrate/seed/reset), pruebas e2e, verificador de contrato
│  └─ src/
│     ├─ admin/              Panel: atracciones, horarios, turnos, categorías, operadores, usuarios, sincronización
│     ├─ auth/               Registro, login y guard de JWT / API Key
│     ├─ catalog/            Catálogo, detalle, disponibilidad, aggregator
│     ├─ reservas/           Crear, consultar, cancelar y hacer check-in
│     ├─ checkin/            Aviso de check-in a Booking
│     ├─ clientes/           Clientes (uso de socios)
│     ├─ promociones/        Contrato de promociones
│     ├─ eventos/            Feed de eventos
│     ├─ webhooks/           Suscripciones y entregas con reintentos
│     ├─ bus/                RabbitMQ: consumo, publicación, DLQ
│     ├─ grpc/               Cliente gRPC hacia Booking (stock)
│     ├─ microservicios/     Cliente de los microservicios (Saga y cortacircuitos)
│     ├─ gateway/            Rate limit y proxy a los microservicios REST
│     ├─ observabilidad/     Bitácora en memoria
│     ├─ health/             Estado del servicio
│     ├─ contract/           Validación con Ajv contra el OpenAPI
│     ├─ common/ · db/       Utilidades, errores RFC 7807 y acceso a PostgreSQL
│     ├─ config.ts · main.ts Configuración y arranque
├─ frontend/                 Sitio y panel de administración (React 18 + Vite); se compila y se copia a backend/public al empaquetar (deploy/build-package.mjs)
│  └─ src/pages/             Catalogo, Detalle, Auth, MisReservas y admin/ (10 pantallas)
├─ mobile_react_native/      App móvil (Expo + TypeScript); cliente puro de la API
├─ microservicios/           16 microservicios, cada uno con su src/, db/ y schemas/ (y proto/ en los gRPC)
│  ├─ _shared/               Código común (validación, gRPC, errores)
│  └─ scripts/               start-hub.mjs, start-all.mjs, demo.mjs, e2e.mjs
├─ contratos/                Índice, verificador de compatibilidad y referencia (baseline/)
├─ gateway/                  Documento de cumplimiento y kong.yml de referencia (no desplegado)
├─ deploy/                   Empaquetado y arranque para Azure (azure-start.mjs, build-package.mjs, etc.)
├─ pruebas/                  Pruebas automatizadas con coeficiente Kappa e informes en pruebas/resultados/
├─ .github/workflows/        contratos.yml (chequeo de compatibilidad en cada Pull Request)
├─ ARQUITECTURA.md           Qué se cumple, qué se cae si algo se cae y con qué evidencia
├─ AUDITORIA.md              Auditoría técnica de solo lectura
├─ CREDITOS-FOTOS.md         Autores y licencias de las fotos
└─ _to_delete/               Respaldos locales (ignorada por Git; borrar antes de entregar)
```

---

## 6. Tecnologías

| Capa | Tecnología |
|---|---|
| Backend | NestJS (Node.js 22, TypeScript), REST v3 + gRPC |
| Acceso a datos | SQL escrito a mano sobre `pg` y `@neondatabase/serverless` (no se usa TypeORM) |
| Base de datos | PostgreSQL en Neon |
| Mensajería | RabbitMQ (CloudAMQP) |
| Frontend web | React 18 + Vite + React Router |
| App móvil | React Native 0.88 + Expo SDK 58 + TypeScript, `axios`, `react-navigation` |
| Microservicios | 16 servicios (gRPC, REST y uno SOAP), cada uno con su base de datos y su contrato |
| Validación de contratos | Ajv (JSON Schema) en ejecución |
| Despliegue | Azure App Service (Linux, B1) |
| Integración continua | GitHub Actions (compatibilidad de contratos) |

---

## 7. Roles y seguridad

**Roles:** `CLIENTE` (turista, se asigna al registrarse), `ADMIN`, `OPERADOR` y `PARTNER` (Booking). Cada ruta indica qué roles la pueden usar.

| Mecanismo | Cómo funciona |
|---|---|
| Autenticación de usuarios | `POST /auth/login` y `POST /auth/register` entregan un **JWT**; se envía como `Authorization: Bearer <token>`. La duración se define con `JWT_EXPIRES_IN`. |
| Autenticación de socios (Booking) | Cabecera `X-API-Key`; las claves válidas están en `BOOKING_API_KEYS`. |
| Rate limit por minuto | Socio (API Key) 600 · usuario (JWT) 300 · anónimo 120 · login/registro 20. Al pasarse responde **429** con `Retry-After`. |
| Validación de entradas | Ajv contra el contrato OpenAPI; errores con formato RFC 7807 y `invalid_params`. |
| Idempotencia | `Idempotency-Key` obligatoria al reservar y cancelar. |
| Contraseñas | Guardadas con `bcrypt`. |
| Webhooks | Firmados con HMAC; bloquean direcciones privadas salvo `WEBHOOK_ALLOW_PRIVATE=true` (solo pruebas locales). |
| Secretos | `.env`, cadenas de conexión, claves de API y `deploy/azure-settings.json` **no se suben a Git** (ver `.gitignore`). Solo se versionan los archivos `.env.example`. |

Los hallazgos de seguridad pendientes están en [`AUDITORIA.md`](AUDITORIA.md).

---
## 8. La API REST v3

Base: `https://alisson-atracciones-api.azurewebsites.net/api/v3`. La documentación interactiva está en `/api/docs`. Los errores siguen el formato RFC 7807 (`type`, `title`, `status`, `detail`, `code`, `correlation_id`, `timestamp`). Todas las respuestas llevan el `X-Correlation-Id` para seguir una petición en los registros.

### Públicas (sin sesión)

| Método y ruta | Qué hace |
|---|---|
| `GET /atracciones?q&page&limit` | Catálogo con búsqueda y paginación (`data[]` y `metadata.total_results`). |
| `GET /atracciones/{id}` | Detalle de una atracción. |
| `GET /atracciones/{id}/disponibilidad?date=YYYY-MM-DD` | Turnos del día con cupos disponibles y precios. |
| `GET /atracciones/{id}/detalle-completo` | Aggregator: detalle, disponibilidad y reseñas en una sola llamada. |
| `GET /atracciones/categorias` · `/categorias/arbol` | Categorías en lista o en árbol. |
| `POST /atracciones/search` | Búsqueda por cuerpo. |
| `GET /atracciones/health` · `GET /health` | Estado del servicio, la base de datos y el bus. |
| `POST /auth/login` · `POST /auth/register` | Inicio de sesión y registro (entregan el token JWT). |
| `GET /atracciones/reservas/{id}/evento.ics` | Archivo de calendario de la reserva. |

### Del cliente o de socios (requieren token o API Key)

| Método y ruta | Qué hace |
|---|---|
| `GET /auth/me` | Datos de la sesión. |
| `POST /atracciones/reservas` | Crea una reserva (requiere `Idempotency-Key`). |
| `GET /atracciones/reservas/{id}` | Consulta una reserva. El cliente solo accede a las suyas. |
| `GET /atracciones/reservas/{id}/trazabilidad` | Ids que tuvo la reserva en los microservicios. |
| `POST /atracciones/reservas/{id}/cancel` | Cancela con reembolso simulado del 100 % (requiere `Idempotency-Key`). |
| `POST /atracciones/reservas/{id}/checkin` | Check-in (ADMIN, OPERADOR o PARTNER). |
| `GET · POST /clientes` | Búsqueda y alta de clientes (ADMIN, OPERADOR, PARTNER). |
| `GET /atracciones/eventos` | Feed de eventos (ADMIN, OPERADOR, PARTNER). |
| `GET · PUT /atracciones/promociones/contrato` | Contrato de promociones. |

### Administración (rol ADMIN, ruta `/admin/...`)

| Tema | Rutas |
|---|---|
| Atracciones | `GET · POST /admin/atracciones`, `GET · PUT · DELETE /admin/atracciones/{id}`, `POST .../publicar`, `POST .../despublicar` |
| Horarios y turnos | `POST /admin/atracciones/{id}/horarios`, `PATCH /admin/horarios/{id}`, `POST .../turnos/generar`, `GET .../turnos`, `PATCH /admin/turnos/{id}` |
| Fechas bloqueadas | `GET · POST /admin/atracciones/{id}/fechas-bloqueadas`, `DELETE /admin/fechas-bloqueadas/{id}` |
| Catálogos | categorías, operadores, guías, ciudades y provincias |
| Reservas y personas | `GET /admin/reservas`, `GET /admin/clientes`, `GET /admin/personas`, `POST · PATCH · DELETE` de personas |
| Usuarios | `GET /admin/usuarios`, `PATCH /admin/usuarios/{id}` |
| Observabilidad | `GET /admin/dashboard`, `GET /admin/bitacora` |
| Sincronización con Booking | `GET /admin/sync/estado`, `POST .../enviar-pendientes`, `.../reenviar-todo`, `.../conciliar` |
| Webhooks | `GET · POST /admin/webhooks/suscripciones`, `PATCH · DELETE .../{id}`, `GET .../entregas`, `POST .../entregas/{id}/reintentar` |

### Microservicios REST a través del Gateway

`/api/v3/ms/<servicio>/v1/...` reenvía a 11 microservicios REST (solo la parte `/v1`, nunca `/internal`). Ver [sección 12](#12-gateway-semana-8).

### Cabeceras importantes

| Cabecera | Para qué sirve |
|---|---|
| `Authorization: Bearer <token>` | Sesión del usuario. |
| `X-API-Key` | Clave del socio (Booking). |
| `Idempotency-Key` | UUID único por intención de compra o cancelación. |
| `X-Correlation-Id` | Seguimiento de punta a punta (si no se envía, el servidor crea uno `cid-xxxxxxxx`). |

---

## 9. Base de datos

PostgreSQL en Neon. Las tablas del backend se crean con `backend/db/migrations/` y se llenan con `backend/db/seeds/`.

| Grupo | Tablas |
|---|---|
| Geografía | `region`, `provincia`, `ciudad`, `aeropuerto` |
| Usuarios y operadores | `rol`, `usuario`, `usuario_rol`, `operador`, `operador_usuario`, `guia` |
| Catálogo | `categoria`, `idioma`, `inclusion`, `atraccion`, `atraccion_categoria`, `atraccion_idioma`, `atraccion_inclusion`, `atraccion_foto`, `atraccion_itinerario` |
| Precios y cupos | `tarifa`, `horario`, `turno`, `fecha_bloqueada` |
| Clientes y reservas | `cliente`, `estado_reserva`, `reserva`, `reserva_boleto`, `reembolso`, `resena` |
| Promociones | `acuerdo_promocion`, `acuerdo_promocion_destino` |
| Integración | `idempotencia`, `outbox_evento`, `webhook_suscripcion`, `webhook_entrega` |

**Qué es un turno:** una atracción tiene **horarios** (por ejemplo, 09:00 con un cupo de 10). El sistema **genera turnos** por fecha a partir de esos horarios; el turno guarda el cupo total y el reservado.

Cada microservicio tiene además su propia base con su `db/schema.sql` (ver [sección 10](#10-microservicios)).

---

## 10. Microservicios

Son 16 servicios, cada uno con **su carpeta, su base de datos y su contrato**. Se dividen en dos grupos.

### Los 3 microservicios gRPC de la Saga

| Servicio | Qué hace | Tablas (su base) | Puerto local | Contrato |
|---|---|---|---|---|
| `ms_inventory` | Horarios, cupos por fecha, días bloqueados; reserva y libera cupos; avisa el stock a Booking | `horario`, `disponibilidad`, `fecha_bloqueada` | 50061 | `ms_inventory/proto/ms_inventory.proto` |
| `ms_order` | Órdenes, líneas, cupones aplicados e idempotencia | `estado`, `orden`, `orden_detalle`, `orden_cupon`, `idempotencia` | 50062 | `ms_order/proto/ms_order.proto` |
| `ms_booking` | Reservas y pasajeros | `estado`, `reserva`, `reserva_pasajero` | 50063 | `ms_booking/proto/ms_booking.proto` |

### Los 13 microservicios nuevos (hub)

Corren en **un solo proceso** (el hub, puerto 50100) para ahorrar memoria, cada uno con su servidor, su puerto y su base de datos propios. El Gateway expone los 11 REST.

| Servicio | Protocolo | Tablas |
|---|---|---|
| `ms_audit` | REST | `bitacora` |
| `ms_billing_profile` | REST | `dato_facturacion` |
| `ms_cart` | REST | `carrito`, `carrito_item` |
| `ms_catalog` | REST | `operador`, `operador_usuario`, `categoria`, `idioma`, `inclusion`, `atraccion` y sus relaciones, `atraccion_foto` |
| `ms_coupon` | REST | `cupon` |
| `ms_identity` | REST | `rol`, `usuario`, `usuario_rol`, `sesion`, `token_verificacion` |
| `ms_invoicing` | SOAP | `estado`, `factura`, `factura_detalle` |
| `ms_location` | REST | `region`, `provincia`, `ciudad` |
| `ms_payment` | REST | `metodo_pago`, `estado`, `pago`, `pago_tarjeta`, `pago_transferencia` |
| `ms_pricing` | gRPC | `tarifa` |
| `ms_refund` | REST | `reembolso` |
| `ms_review` | REST | `resena` |
| `ms_support` | REST | `mensaje_contacto` |

**Tolerancia a fallos (probado):** si un microservicio gRPC se cae, la tienda sigue vendiendo en modo degradado. Si uno del hub se cae, el hub lo reinicia solo con espera creciente sin afectar a los demás. El detalle y la evidencia están en [`ARQUITECTURA.md`](ARQUITECTURA.md). Cómo ejecutarlos por separado: [`microservicios/README.md`](microservicios/README.md).

---

## 11. Contratos y compatibilidad (Semana 7)

Cada contrato es un **archivo versionado en Git** y se **hace cumplir** en ejecución, no solo se documenta.

| Contrato | Dónde | Cómo se hace cumplir |
|---|---|---|
| API pública v3 (Booking) | `backend/contracts/atracciones-openapi-v3.yaml` | Ajv en ejecución (`backend/src/contract/`) y `npm run check:contract` |
| Stock hacia Booking (gRPC) | `backend/contracts/proto/inventory.proto` | Se carga desde el `.proto` |
| `ms_booking`, `ms_inventory`, `ms_order`, `ms_pricing` | `microservicios/<ms>/proto/*.proto` y `schemas/requests.json` | Ajv en ejecución y `test:schemas` |
| Los otros 12 microservicios | `microservicios/<ms>/schemas/requests.json` (generado desde `src/definicion.mjs`) | Ajv en ejecución con el mismo esquema que se exporta |

**Versionado (SemVer):** la versión va en la cabecera de cada esquema o `.proto` (`1.0.0`). Agregar un campo opcional es MINOR; quitar un campo o cambiar un tipo es MAJOR.

**Verificar compatibilidad hacia atrás (desde la raíz del proyecto):**

```bash
node contratos/test-compat.mjs                # pruebas del verificador
node contratos/check-compat.mjs               # compara con contratos/baseline/ (falla si algo rompe)
node contratos/exportar-esquemas.mjs          # regenera los schemas de los servicios code-first
node contratos/check-compat.mjs --update      # solo tras revisar un cambio deliberado
```

`.github/workflows/contratos.yml` ejecuta estas comprobaciones en cada Pull Request. Límites: es una heurística (no sigue `$ref` ni `oneOf`) y no verifica comportamiento (eso es *contract testing*, Semana 9). Más detalle en [`contratos/README.md`](contratos/README.md).

---

## 12. Gateway (Semana 8)

El Gateway vive **dentro del backend** (`backend/src/gateway/`), no es un componente aparte como Kong.

| Función | Estado | Dónde |
|---|---|---|
| Proxy a microservicios | Sí | `ms-proxy.ts`: `/api/v3/ms/<servicio>/v1/...` |
| Correlation-ID en el borde | Sí | `backend/src/common/http.ts` |
| Rate limit diferenciado | Sí | `rate-limit.ts` (en memoria: se reinicia con el servidor) |
| Aggregator | Sí | `GET /atracciones/{id}/detalle-completo` |
| Kong / Nginx real | No | Solo `gateway/kong.yml` de referencia, sin probar |
| BFF, caché, canary | No | Decisión consciente; ver `gateway/README.md` |
| Service Mesh | No, a propósito | Con pocos servicios y un solo equipo la complejidad supera el beneficio |

El Gateway **no contiene reglas de negocio**: descuentos, cupos y estados viven en cada dominio.

---

## 13. Variables de entorno

Se configuran en `backend/.env` (copiado de `backend/.env.example`) y, en producción, en las variables del App Service. **Nunca subas valores reales a Git.**

| Variable | Para qué sirve |
|---|---|
| `DATABASE_URL` | Cadena de conexión de la base principal en Neon (debe terminar en `?sslmode=require`). |
| `PORT` | Puerto del servidor. |
| `PUBLIC_BASE_URL` | URL pública de la tienda; Booking la usa para `/health` y los enlaces `.ics`. |
| `JWT_SECRET` · `JWT_EXPIRES_IN` | Secreto largo y duración de los tokens. |
| `BOOKING_API_KEYS` | Claves `X-API-Key` que Booking usa para llamar a la tienda (separadas por coma). |
| `ADMIN_EMAIL` · `ADMIN_PASSWORD` | Administrador inicial que crea `npm run db:seed`. |
| `CORS_ORIGINS` | Orígenes permitidos del frontend (`*` solo en desarrollo). |
| `SERVICE_ID` · `NODE_ID` · `PROVIDER_ID` · `PROVIDER_NAME` | Identidad de la tienda ante Booking. |
| `GRPC_ENABLED` · `BOOKING_GRPC_TARGET` · `BOOKING_GRPC_TLS` | gRPC hacia Booking (destino y TLS). |
| `GRPC_DISPATCH_INTERVAL_MS` · `GRPC_RETRY_MS` | Cada cuánto se envían y reintentan los avisos de stock. |
| `BOOKING_STOCK_MODE` | Cómo se informa el stock: `grpc`, `rest` o `amqp`. |
| `BOOKING_REST_STOCK_URL` · `BOOKING_API_KEY` | Destino y clave cuando el stock se envía por REST. |
| `BOOKING_CHECKIN_URL` · `BOOKING_CHECKIN_ID` | Aviso de check-in a Booking. |
| `VALIDATE_CEDULA` | `true` valida la cédula (módulo 10; el contrato exige 422). |
| `AMQP_URL` | Cadena del bus RabbitMQ. **Secreta**: solo en las variables de Azure. Sin ella el bus queda desactivado. |
| `AMQP_EXCHANGE` · `AMQP_QUEUE` · `AMQP_BIND_KEYS` · `AMQP_ID_FIELDS` | Exchange, cola, eventos escuchados y dónde viaja el id de la reserva. |
| `MS_ENABLED` | Activa el uso de los microservicios. |
| `MS_INVENTORY_DATABASE_URL` · `MS_ORDER_DATABASE_URL` · `MS_BOOKING_DATABASE_URL` | Base de cada microservicio gRPC (Azure). |
| `MS_DB_BASE_URL` | Servidor base donde el hub crea las bases de los 13 microservicios nuevos. |
| `MS_DEGRADE_ON_FAILURE` | `false` activa el modo estricto (503 si un microservicio falla). |
| `DB_OVER_WS` | Conexión a la base por WebSocket (`false` en Azure). |
| `DB_KEEPALIVE_MS` | Cada cuánto la API consulta la base para mantenerla despierta (por defecto 15000). |
| `WEBHOOK_INTERVAL_MS` · `WEBHOOK_TIMEOUT_MS` · `WEBHOOK_ALLOW_PRIVATE` | Ajustes de los webhooks salientes. |
| `NODE_ENV` | `production` en Azure (activa validaciones de arranque). |

La app móvil usa una sola variable propia: `EXPO_PUBLIC_API_URL` (ver [sección 15](#15-app-móvil-react-native)).

---

## 14. Puesta en marcha local

**Requisitos:** Node.js 22 y una base PostgreSQL (por ejemplo, un proyecto gratuito de Neon).

**1. Backend**

```bash
cd backend
npm install
cp .env.example .env        # en Windows: copy .env.example .env  y completa los valores
npm run db:migrate          # crea las tablas
npm run db:seed             # catálogos, administrador y datos de demostración
npm run build
npm start                   # http://localhost:3000   ·   Swagger: /api/docs
```

> `db:seed` también carga `002_demo.sql`, que son datos de demostración (solo desarrollo).

**2. Frontend (durante el desarrollo)**

```bash
cd frontend
npm install
npm run dev                 # http://localhost:5173 (usa el backend en el puerto 3150 por defecto)
```

Para apuntar el frontend a otro backend: `VITE_API_TARGET=https://su-backend npm run dev`.

**3. Microservicios (opcional en local)**

Las instrucciones paso a paso, con las tres bases de Neon y los comandos de demostración, están en [`microservicios/README.md`](microservicios/README.md).

---
## 15. App móvil (React Native)

Carpeta: [`mobile_react_native/`](mobile_react_native/). Es el cliente móvil para el **turista** (Expo + TypeScript). Solo consume la API `/api/v3` ya desplegada: **no modifica el backend, los contratos ni la web**. La administración se hace solo en la web.

| Pantalla | Qué hace | Ruta de la API |
|---|---|---|
| Catálogo | Lista y busca atracciones | `GET /atracciones?q&page&limit` |
| Detalle | Ficha, turnos y cupos (se actualizan solos cada 12 s) | `GET /atracciones/{id}` · `.../disponibilidad?date=` |
| Acceso | Ingresar o crear cuenta | `POST /auth/login` · `POST /auth/register` |
| Confirmación | Reserva y muestra el voucher con código QR | `POST /atracciones/reservas` |
| Mis reservas | Consulta y cancela reservas | `GET /atracciones/reservas/{id}` · `POST .../cancel` |

**Decisiones de diseño**

- **Login obligatorio para reservar**, igual que la web.
- **Mis reservas:** el backend no tiene una ruta «listar mis reservas», así que el teléfono guarda los ids de las reservas de cada cuenta y consulta cada una (si el servidor responde 404, se quita de la lista).
- **Cancelación:** la regla la calcula el backend (hasta N horas antes del turno y sin check-in). La app solo muestra u oculta el botón y siempre muestra el mensaje del servidor si rechaza.
- **Una `Idempotency-Key` por intento de compra:** si el usuario reintenta con los mismos datos no se duplica la reserva.
- **El token** se guarda en `expo-secure-store` (almacenamiento seguro del teléfono).
- **QR del voucher:** `BOOKING-RESERVA:<código>`.
- **Tiempos de espera:** 20 s para leer y 45 s para reservar o cancelar.

**Probarla en tu computadora**

```bash
cd mobile_react_native
npm install
npx expo start          # escanea el QR con la app Expo Go (celular y PC en la misma red)
```

La URL del backend está en `src/config.ts` (por defecto, la de Azure). Para cambiarla, copia `.env.example` a `.env` y ajusta `EXPO_PUBLIC_API_URL`.

**Generar el APK** (necesita cuenta gratuita de Expo; el perfil `preview` genera un `.apk`):

```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview
```

Si Android muestra «Play Protect» al instalar, toca **Más detalles → Instalar de todos modos** (es normal con un APK que no viene de Google Play). Más detalle en [`mobile_react_native/README.md`](mobile_react_native/README.md).

---

## 16. Pruebas

| Comando | Qué prueba | Dónde |
|---|---|---|
| `node pruebas/ejecutar-pruebas.mjs` | Unitarias, de integración y E2E, con coeficiente Kappa de Cohen | raíz del proyecto |
| `npm run test:e2e` | Flujo completo del backend | `backend/` |
| `npm run check:contract` | Valida el OpenAPI v3 (rutas, esquemas y `$ref`) | `backend/` |
| `npm run test:ms` | Microservicios (Saga y contratos) | `backend/` |
| `npm run test:resiliencia` | Caída y recuperación de microservicios (modo degradado) | `backend/` |
| `npm run test:bus` · `npm run smoke:bus` | Bus RabbitMQ (necesitan `AMQP_URL`) | `backend/` |
| `node contratos/test-compat.mjs` · `node contratos/check-compat.mjs` | Compatibilidad hacia atrás de los contratos | raíz del proyecto |

**La suite principal** (`pruebas/ejecutar-pruebas.mjs`) es de solo lectura: no cambia el sistema. Por defecto prueba la web publicada en Azure.

```bash
node pruebas/ejecutar-pruebas.mjs                                   # contra Azure
node pruebas/ejecutar-pruebas.mjs --api http://localhost:3000/api/v3 --front http://localhost:3000
node pruebas/ejecutar-pruebas.mjs --escritura                       # crea y cancela una reserva de prueba (necesita API_KEY)
```

Opciones: `--rondas <n>` (repeticiones para medir repetibilidad, mínimo 2), `--sin-ui` (sin pruebas de navegador), `--dist <ruta>`. Las credenciales se pasan por variables de entorno (`API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`) y nunca se guardan en el informe.

**Qué es el coeficiente Kappa (κ):** cada prueba tiene una decisión *esperada* (ACEPTA o RECHAZA, según la especificación) y una *observada* (lo que hizo el sistema). κ compara ambas y descuenta los aciertos por casualidad: 1 es acuerdo perfecto y 0 es no ser mejor que el azar.

**Último informe guardado** (`pruebas/resultados/informe-20261114-220839.md`, 14 de noviembre de 2026, contra Azure, 2 rondas, con escritura): 100 pruebas aprobadas de 100 ejecutadas (62 unitarias, 28 de integración y 10 E2E; 9 E2E se omitieron), κ = 1,000 y repetibilidad 1,000. Es una fotografía de esa fecha: **vuelve a ejecutar la suite** para tener datos actuales.

---

## 17. Despliegue en Azure

El despliegue real es **un solo App Service Linux B1** con un contenedor que corre el backend, la web (compilada y copiada a `backend/public` por `deploy/build-package.mjs`; esa carpeta no existe en Git) y los 16 microservicios. Lo arranca [`deploy/azure-start.mjs`](deploy/azure-start.mjs).

| Archivo | Para qué sirve |
|---|---|
| `deploy/azure-deploy.ps1` | Crea el grupo de recursos, el plan B1, la aplicación (Node 22) y aplica HTTPS, TLS 1.2, Always On y el health check; luego sube el paquete. |
| `deploy/make-settings.mjs` | Genera `azure-settings.json` leyendo tus `.env` (**no se sube a Git**). |
| `deploy/build-package.mjs` · `deploy/make-zip.py` | Arman el paquete `deploy.zip` (backend compilado, web y microservicios). |
| `deploy/azure-start.mjs` | Comando de inicio: levanta los microservicios y el backend en el mismo contenedor. |
| `deploy/actualizar-bases-azure.mjs` | Actualiza las bases de los microservicios. |
| `deploy/cargar-atracciones.mjs` · `deploy/cargar-fotos.mjs` | Cargan las atracciones de las ciudades con aeropuerto y sus fotos (ver [`CREDITOS-FOTOS.md`](CREDITOS-FOTOS.md)). |

**Despliegue (PowerShell, desde la carpeta del proyecto):**

```powershell
.\deploy\azure-deploy.ps1 -App alisson-atracciones-api
```

Requisitos: `az login` con la suscripción *Azure for Students*, Node 22 y Python. **Health check de Azure:** `/api/v3/atracciones/health`. Para ver errores en producción: portal de Azure → App Service → *Supervisión* → *Secuencia de registro* (Log stream).

---

## 18. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| La web o la app muestran «Ocurrió un error inesperado» y el health dice `DOWN` o `database_connected: false` | La base de datos no responde. Con Neon gratis puede ser el **límite mensual de cómputo (100 CU-horas por proyecto)**: la API consulta la base cada `DB_KEEPALIVE_MS` (15 s por defecto) y eso mantiene el cómputo encendido. | Entra a Neon → proyecto → *Monitoring* y revisa si dice «Limit reached». Se restablece al inicio de mes (00:00 UTC). Considera subir `DB_KEEPALIVE_MS` (ver [sección 19](#19-estado-real-y-limitaciones-conocidas)). |
| Error 500 `INTERNAL_ERROR` en toda la API | Igual que arriba, o falta una variable en Azure. | Revisa el *Log stream* de Azure y el health. |
| `Idempotency-Key` requerida (400) al reservar o cancelar | Falta la cabecera. | Envía un UUID único por intento. |
| 409 al reservar | No quedan cupos en ese turno. | Elige otro turno u otra fecha. |
| 422 al reservar | Datos inválidos (por ejemplo, cédula con `VALIDATE_CEDULA=true`). | Revisa el `detail` de la respuesta. |
| No se puede cancelar | Pasó el plazo de N horas antes del turno, o ya hubo check-in. | El mensaje del servidor lo indica. |
| El rate limit responde 429 | Demasiadas peticiones (anónimos 120/min, usuarios 300/min, socios 600/min, login y registro 20/min). | Espera un minuto. |
| `npx expo start` no abre en el celular | PC y celular en redes distintas. | Usa la misma red Wi-Fi. No uses `--tunnel` sin iniciar sesión en Expo. |
| El APK no se instala | Play Protect. | **Más detalles → Instalar de todos modos**. |

---

## 19. Estado real y limitaciones conocidas

Esta sección dice lo que **sí está** y lo que **no**, sin adornos. El detalle está en [`AUDITORIA.md`](AUDITORIA.md) (fecha 2026-11-08, sobre el commit `adf516f`), así que algunos puntos pueden haber cambiado desde entonces.

**Lo que hay**

- Catálogo, disponibilidad, reservas con idempotencia, cancelación con reembolso simulado y check-in.
- Panel de administración, webhooks salientes con firma HMAC y reintentos, bitácora y sincronización con Booking.
- Los 16 microservicios, la Saga con modo degradado y el contrato OpenAPI v3 validado en ejecución.
- App móvil con APK generado.

**Limitaciones (honestas)**

- **No usa TypeORM:** el SQL se escribe a mano sobre `pg`/`@neondatabase/serverless`. El id de usuario es numérico; solo la reserva usa UUID. Los microservicios son JavaScript `.mjs`.
- **Despliegue monolítico:** el backend, la web y los 16 microservicios corren en un solo App Service B1. 13 microservicios comparten un proceso (hub). Hay puntos únicos de falla: el App Service y las bases de Neon.
- **Neon gratuito:** tiene tope mensual de cómputo. Si se agota, la API cae hasta el reinicio del mes. El `DB_KEEPALIVE_MS` de 15 s es la causa probable del consumo; cambiarlo afecta el health check de Azure, por eso conviene decidirlo con calma.
- **Seguridad pendiente (según la auditoría):** el JWT sigue válido hasta 8 h aunque se desactive la cuenta; un ADMIN puede desactivar a otro; el registro público no verifica el correo; faltan cabeceras como CSP y HSTS; el rate limit está en memoria (se reinicia con cada despliegue).
- **Webhooks:** el módulo `backend/src/webhooks/`, la migración `002_webhooks.sql` y la pantalla de administración están **en tu copia local sin enviar a Git** (`git status`); confirma que estén desplegados antes de depender de ellos.
- **Bus RabbitMQ:** `AMQP_URL` solo existe en Azure; la auditoría marcó como *no verificado* que esté conectado en producción.
- **Gateway:** no hay Kong ni Nginx reales; el Gateway es código del backend.
- **Cancelación:** el reembolso es simulado (no mueve dinero real).
- **Pagos y facturación:** `ms_payment` e `ms_invoicing` son simulaciones académicas, no pasarelas reales.

---

## 20. Documentos del repositorio

| Documento | Contenido |
|---|---|
| [`ARQUITECTURA.md`](ARQUITECTURA.md) | Arquitectura de servicios, Saga, tolerancia a fallos y evidencias. |
| [`AUDITORIA.md`](AUDITORIA.md) | Auditoría técnica de solo lectura con hallazgos y severidad. |
| [`microservicios/README.md`](microservicios/README.md) | Cómo ejecutar y probar los microservicios. |
| [`contratos/README.md`](contratos/README.md) | Verificador de compatibilidad hacia atrás. |
| [`gateway/README.md`](gateway/README.md) | Qué hace y qué no hace el Gateway. |
| [`mobile_react_native/README.md`](mobile_react_native/README.md) | App móvil. |
| [`CREDITOS-FOTOS.md`](CREDITOS-FOTOS.md) | Autores y licencias de las fotos. |
| `backend/.env.example` | Variables de entorno del backend (sin valores reales). |

---

## 21. Créditos y licencias

- **Autora:** Alisson Basantes, PUCE, Ingeniería en Sistemas de Información, materia Integración de Sistemas.
- **Fotos:** de Wikimedia Commons con licencias libres (CC BY-SA 2.0, 3.0 y 4.0, y dominio público). Autores y enlaces en [`CREDITOS-FOTOS.md`](CREDITOS-FOTOS.md).
- **Licencia del código:** el repositorio no incluye un archivo `LICENSE`; es un proyecto académico y todos los derechos quedan reservados a la autora hasta que se indique otra cosa.

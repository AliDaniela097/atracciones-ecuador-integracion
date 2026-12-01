# Atracciones Ecuador – App móvil (React Native + Expo, RDA3)

Cliente móvil del backend ya desplegado. **No modifica el backend, ni los contratos, ni la web.**
Solo consume la API (`/api/v3`). Sin carrito, sin datos de ejemplo, sin consola de administración.

## Cómo correrla (en tu PC)

```bash
cd mobile_react_native
npm install
npx expo start        # escanea el QR con la app Expo Go (Android)
```

URL del backend: por defecto la de Azure (`src/config.ts`). Para cambiarla copia `.env.example` a `.env`.

## Generar el APK (necesita cuenta gratuita de Expo)

```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview     # entrega un enlace de descarga del .apk
```

## Rutas reales que usa la app (todas bajo `/api/v3`)

| Pantalla | Método y ruta | Auth |
|---|---|---|
| Catálogo | `GET /atracciones?q&page&limit` | No |
| Detalle | `GET /atracciones/{id}` | No |
| Turnos y cupos (sondeo 12 s) | `GET /atracciones/{id}/disponibilidad?date=YYYY-MM-DD` | No |
| Ingresar / Registro | `POST /auth/login`, `POST /auth/register` | No |
| Reservar | `POST /atracciones/reservas` + `Idempotency-Key` | Bearer |
| Voucher / Mis reservas | `GET /atracciones/reservas/{id}` | Bearer |
| Cancelar | `POST /atracciones/reservas/{id}/cancel` + `Idempotency-Key` | Bearer |

## Decisiones importantes

- **Login obligatorio para reservar**: el backend protege las reservas con JWT (igual que la web).
- **Mis reservas**: el backend no tiene «listar mis reservas»; igual que la web, se guardan en el teléfono los IDs de
  las reservas hechas por cada cuenta y se consulta cada una por ID (si el backend responde 404, se quita de la lista).
- **Cancelación**: la política la calcula el backend (`cancellation_policy`). Se permite hasta N horas antes del turno y
  mientras no haya check-in; la app solo muestra u oculta el botón y siempre muestra el mensaje del backend si rechaza.
- **Idempotency-Key**: una por intención de compra (`expo-crypto`). Se reutiliza en reintentos con los mismos datos y se renueva
  al confirmar o cuando cambia el pedido.
- **Timeouts**: 20 s lectura, 45 s reserva/cancelación. Errores en español usando el `detail` (RFC 7807) del backend.
- **Anti-stale**: cada pantalla con sondeo usa un contador de época para que una respuesta atrasada no pise datos nuevos.
- **QR del voucher**: `BOOKING-RESERVA:<código>`.
- El token se guarda en `expo-secure-store`.

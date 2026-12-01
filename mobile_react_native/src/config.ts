// Única configuración de la app. La URL del backend se toma de la variable EXPO_PUBLIC_API_URL (archivo .env).
// Si no existe, se usa la URL de producción del proyecto (Azure). La app no contiene datos de negocio.
const DEFAULT_API_URL = 'https://alisson-atracciones-api.azurewebsites.net';

export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL).replace(/\/+$/, '');
export const API_BASE = `${API_URL}/api/v3`;

export const TIMEOUT_LECTURA_MS = 20_000;   // GET
export const TIMEOUT_RESERVA_MS = 45_000;   // POST de reserva y cancelación
export const SONDEO_MS = 12_000;            // sondeo de cupos / estado (sin saturar el rate limit)
export const QR_PREFIJO = 'BOOKING-RESERVA:';

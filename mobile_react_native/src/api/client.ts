import axios, { AxiosError } from 'axios';
import { API_BASE, TIMEOUT_LECTURA_MS } from '../config';

// Error del cliente con el mensaje listo para mostrar (campo `detail` del RFC 7807 que devuelve el backend).
export class ApiError extends Error {
  status: number;
  code?: string;
  params: { name?: string; reason?: string }[];
  constructor(status: number, mensaje: string, code?: string, params: { name?: string; reason?: string }[] = []) {
    super(mensaje);
    Object.setPrototypeOf(this, ApiError.prototype);
    this.status = status; this.code = code; this.params = params;
  }
}

let obtenerToken: () => string | null = () => null;
let alExpirar: () => void = () => {};
export function configurarSesionHttp(f: { token: () => string | null; expirada: () => void }) {
  obtenerToken = f.token; alExpirar = f.expirada;
}

const http = axios.create({ baseURL: API_BASE, headers: { Accept: 'application/json' } });

interface Opciones {
  body?: unknown;
  query?: Record<string, string | number | undefined | null>;
  headers?: Record<string, string>;
  auth?: boolean;
  timeout?: number;
  signal?: AbortSignal;
}

const mensajeDeEstado = (s: number): string => {
  if (s === 429) return 'Demasiadas solicitudes. Espera unos segundos e inténtalo de nuevo.';
  if (s === 401) return 'Tu sesión expiró. Ingresa de nuevo.';
  if (s === 404) return 'No se encontró el recurso solicitado.';
  if (s >= 500) return 'El servidor tuvo un problema. Inténtalo de nuevo en un momento.';
  return `Error ${s}`;
};

export async function api<T = unknown>(metodo: 'GET' | 'POST', ruta: string, o: Opciones = {}): Promise<T> {
  const { body, query, headers = {}, auth = true, timeout = TIMEOUT_LECTURA_MS, signal } = o;
  const h: Record<string, string> = { ...headers };
  const token = obtenerToken();
  if (auth && token) h.Authorization = `Bearer ${token}`;
  const params = query ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : undefined;
  try {
    const r = await http.request<T>({ method: metodo, url: ruta, data: body, params, headers: h, timeout, signal });
    return r.data;
  } catch (e) {
    if (axios.isCancel(e)) throw e;
    const ax = e as AxiosError<{ detail?: string; message?: string; code?: string; invalid_params?: { name?: string; reason?: string }[] }>;
    if (ax.response) {
      const s = ax.response.status;
      if (s === 401 && auth && token) alExpirar();
      const d = ax.response.data;
      throw new ApiError(s, d?.detail || d?.message || mensajeDeEstado(s), d?.code, d?.invalid_params ?? []);
    }
    if (ax.code === 'ECONNABORTED') throw new ApiError(0, 'El servidor tardó demasiado en responder. Inténtalo de nuevo.');
    throw new ApiError(0, 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.');
  }
}

// No se usa `instanceof ApiError` porque en Hermes una subclase de Error puede perder su prototipo; se detecta por forma.
export const esApiError = (e: unknown): e is ApiError =>
  !!e && typeof e === 'object' && typeof (e as ApiError).status === 'number' && typeof (e as ApiError).message === 'string';

export const mensajeError = (e: unknown): string => {
  if (esApiError(e)) {
    const params = Array.isArray(e.params) ? e.params : [];
    const extra = params.map((p) => [p.name, p.reason].filter(Boolean).join(': ')).filter(Boolean).join(' · ');
    return extra && e.status === 400 ? `${e.message} (${extra})` : e.message;
  }
  if (e instanceof Error && e.message) return `Error inesperado: ${e.message}`;
  return 'Ocurrió un error inesperado.';
};

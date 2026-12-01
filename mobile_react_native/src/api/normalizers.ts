// Convierten las respuestas del backend a los tipos de la app. NUNCA lanzan: si falta un dato queda null / '' / 0
// y la pantalla muestra «no disponible». No se inventa ningún valor.
import type { Atraccion, PoliticaCancelacion, Reserva, Turno, Usuario } from '../types';

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const o = (x: unknown): Obj => (x && typeof x === 'object' ? (x as Obj) : {});
const s = (x: unknown): string => (typeof x === 'string' ? x : x === null || x === undefined ? '' : String(x));
const n = (x: unknown): number | null => (x === null || x === undefined || x === '' || Number.isNaN(Number(x)) ? null : Number(x));
const n0 = (x: unknown): number => n(x) ?? 0;

export function normalizarAtraccion(raw: unknown): Atraccion {
  const a = o(raw);
  return {
    id: s(a.id),
    name: s(a.name ?? a.nombre),
    city: s(a.city ?? a.ciudad),
    duration: s(a.duration ?? a.duracion),
    shortDescription: s(a.short_description),
    description: s(a.description ?? a.descripcion ?? a.short_description),
    meetingPoint: s(a.meeting_point ?? a.punto_encuentro),
    photo: Array.isArray(a.photos) && typeof a.photos[0] === 'string' && a.photos[0] ? a.photos[0] : null,
    priceAdult: n(o(a.price).adult),
    freeCancellation: a.free_cancellation === true,
  };
}

export function normalizarCatalogo(raw: unknown): { items: Atraccion[]; total: number | null; pagina: number; paginas: number } {
  const r = o(raw);
  const items = Array.isArray(r.data) ? r.data.map(normalizarAtraccion).filter((a) => a.id) : [];
  const m = o(r.metadata);
  return { items, total: n(m.total_results), pagina: n0(m.page) || 1, paginas: n0(m.total_pages) || 1 };
}

export function normalizarTurnos(raw: unknown): Turno[] {
  const t = o(raw).time_slots;
  if (!Array.isArray(t)) return [];
  return t.map((x) => {
    const q = o(x);
    return {
      slotId: s(q.slot_id), time: s(q.time), time24: s(q.time_24h).slice(0, 5) || s(q.time),
      available: n0(q.available_slots), total: n0(q.total_slots), status: s(q.status),
      priceAdult: n(q.price_adult), priceChild: n(q.price_child),
    };
  }).filter((x) => x.slotId);
}

function politica(raw: unknown): PoliticaCancelacion | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = o(raw);
  return {
    deadlineHours: n(p.deadline_hours),
    freeCancellation: typeof p.free_cancellation === 'boolean' ? p.free_cancellation : null,
    cancellableUntil: s(p.cancellable_until) || null,
  };
}

export function normalizarReserva(raw: unknown): Reserva {
  const r = o(raw);
  const adultos = n0(r.adult_count); const ninos = n0(r.child_count);
  return {
    id: s(r.reservation_id), code: s(r.reservation_code), status: s(r.status),
    attractionName: s(r.attraction_name), date: s(r.date), time: s(r.time),
    adults: adultos, children: ninos, tickets: n(r.ticket_count) ?? adultos + ninos,
    totalPrice: n(r.total_price), icsUrl: s(r.ics_calendar_url) || null, policy: politica(r.cancellation_policy),
    refundId: s(r.reembolso_id ?? o(r.refund).refund_id) || null,
    refundedAmount: n(r.monto_reembolsado ?? o(r.refund).amount),
  };
}

export function normalizarUsuario(raw: unknown): Usuario {
  const u = o(raw);
  return { nombre: s(u.nombre), apellido: s(u.apellido), email: s(u.email), roles: Array.isArray(u.roles) ? u.roles.map(s) : [] };
}

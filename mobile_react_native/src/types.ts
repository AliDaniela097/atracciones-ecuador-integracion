export interface Atraccion {
  id: string;
  name: string;
  city: string;
  duration: string;
  shortDescription: string;
  description: string;
  meetingPoint: string;
  photo: string | null;
  priceAdult: number | null;
  freeCancellation: boolean;
}

export interface Turno {
  slotId: string;
  time: string;       // hora para mostrar
  time24: string;     // HH:mm que espera el backend
  available: number;
  total: number;
  status: string;
  priceAdult: number | null;
  priceChild: number | null;
}

export interface PoliticaCancelacion {
  deadlineHours: number | null;
  freeCancellation: boolean | null;
  cancellableUntil: string | null;
}

export interface Reserva {
  id: string;
  code: string;
  status: string;
  attractionName: string;
  date: string;
  time: string;
  adults: number;
  children: number;
  tickets: number;
  totalPrice: number | null;
  icsUrl: string | null;
  policy: PoliticaCancelacion | null;
  refundId: string | null;
  refundedAmount: number | null;
}

export interface Usuario { nombre: string; apellido: string; email: string; roles: string[] }
export interface Sesion { token: string; user: Usuario }

export type RootStackParamList = {
  Catalogo: undefined;
  Detalle: { id: string; nombre?: string };
  Confirmacion: { reserva: Reserva };
  MisReservas: undefined;
  Acceso: { modo?: 'login' | 'registro' } | undefined;
};

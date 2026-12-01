import React, { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { api, mensajeError } from '../api/client';
import { normalizarReserva } from '../api/normalizers';
import { TIMEOUT_RESERVA_MS } from '../config';
import type { Reserva } from '../types';
import { fechaHoraEC, usd } from '../utils';
import { Aviso, Boton } from './ui';

// Regla del RDA2: se cancela (reembolso simulado 100%) hasta N horas ANTES del turno y mientras no haya check-in.
// La política la calcula el backend (`cancellation_policy`); aquí solo se muestra u oculta el botón. El backend decide siempre.
export type EstadoCancelacion =
  | { tipo: 'cancelada' } | { tipo: 'checkin' } | { tipo: 'otro' } | { tipo: 'no_permitida' }
  | { tipo: 'fuera_plazo'; horas: number | null } | { tipo: 'cancelable'; horas: number | null; hasta: string | null };

export function estadoCancelacion(r: Reserva, ahora = Date.now()): EstadoCancelacion {
  if (r.status === 'CANCELLED') return { tipo: 'cancelada' };
  if (r.status === 'CHECKED_IN' || r.status === 'COMPLETED') return { tipo: 'checkin' };
  if (r.status !== 'CONFIRMED') return { tipo: 'otro' };
  const p = r.policy;
  if (p && p.freeCancellation === false) return { tipo: 'no_permitida' };
  if (p?.cancellableUntil && ahora > new Date(p.cancellableUntil).getTime()) return { tipo: 'fuera_plazo', horas: p.deadlineHours };
  return { tipo: 'cancelable', horas: p?.deadlineHours ?? null, hasta: p?.cancellableUntil ?? null };
}

// `onCancelada` recibe la reserva ya actualizada. La clave de idempotencia de la cancelación se crea al pulsar «Sí, cancelar»
// y se conserva mientras la petición esté fallando, para que un reintento no cancele dos veces.
export default function Cancelacion({ reserva, onCancelada }: { reserva: Reserva; onCancelada: (r: Reserva) => void }) {
  const [enviando, setEnviando] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const claveRef = React.useRef<string | null>(null);
  const est = estadoCancelacion(reserva);

  const ejecutar = async () => {
    setErr(null); setEnviando(true);
    if (!claveRef.current) claveRef.current = Crypto.randomUUID();
    try {
      const c = await api<unknown>('POST', `/atracciones/reservas/${reserva.id}/cancel`, {
        headers: { 'Idempotency-Key': claveRef.current },
        body: { solicitante: 'CLIENTE', reason: 'Cancelada por el cliente desde la app móvil' }, timeout: TIMEOUT_RESERVA_MS });
      claveRef.current = null; // intención cumplida: la próxima será otra
      const nueva = normalizarReserva(c);
      onCancelada({ ...reserva, ...(nueva.id ? nueva : {}), id: reserva.id, status: nueva.status || 'CANCELLED',
        attractionName: nueva.attractionName || reserva.attractionName, code: nueva.code || reserva.code,
        date: nueva.date || reserva.date, time: nueva.time || reserva.time, totalPrice: nueva.totalPrice ?? reserva.totalPrice,
        tickets: nueva.tickets || reserva.tickets, policy: nueva.policy ?? reserva.policy });
    } catch (x) { setErr(mensajeError(x)); } finally { setEnviando(false); }
  };

  const confirmar = () => Alert.alert(
    `¿Cancelar la reserva ${reserva.code}?`,
    `Se anulará la reserva de ${reserva.tickets} ${reserva.tickets === 1 ? 'persona' : 'personas'} en «${reserva.attractionName}» y se liberarán los cupos. Reembolso simulado del 100% (${usd(reserva.totalPrice)}).`,
    [{ text: 'Volver', style: 'cancel' }, { text: 'Sí, cancelar reserva', style: 'destructive', onPress: () => { void ejecutar(); } }]);

  return (
    <View>
      {err && <Aviso tipo="error">{err}</Aviso>}
      {est.tipo === 'cancelable' && (
        <View>
          <Text style={{ color: '#5B6675', marginVertical: 6 }}>
            {est.hasta ? `Puedes cancelar hasta el ${fechaHoraEC(est.hasta)}${est.horas ? ` (${est.horas} h antes del turno)` : ''}, siempre que no hayas hecho check-in. Reembolso simulado del 100%.`
              : `Puedes cancelar${est.horas ? ` hasta ${est.horas} h antes del turno` : ' antes del turno'}, siempre que no hayas hecho check-in. Reembolso simulado del 100%.`}
          </Text>
          <Boton titulo="Cancelar reserva" tipo="peligro" onPress={confirmar} cargando={enviando} />
        </View>
      )}
      {est.tipo === 'fuera_plazo' && <Aviso tipo="aviso">Cancelación no disponible: ya pasó el plazo{est.horas ? ` (hasta ${est.horas} h antes del inicio)` : ''}.</Aviso>}
      {est.tipo === 'checkin' && <Aviso tipo="aviso">Check-in realizado: servicio iniciado, no cancelable.</Aviso>}
      {est.tipo === 'no_permitida' && <Aviso tipo="aviso">Esta atracción no admite cancelación.</Aviso>}
      {est.tipo === 'cancelada' && (
        <Aviso tipo="ok">Reserva cancelada.{reserva.refundId ? ` Reembolso simulado del 100%${reserva.refundedAmount != null ? ` (${usd(reserva.refundedAmount)})` : ''}, código ${reserva.refundId}.` : ''}</Aviso>
      )}
    </View>
  );
}

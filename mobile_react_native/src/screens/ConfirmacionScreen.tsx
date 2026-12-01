import React, { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api } from '../api/client';
import { normalizarReserva } from '../api/normalizers';
import Cancelacion from '../components/Cancelacion';
import { Boton, colores, estilos, etiquetaEstado } from '../components/ui';
import { QR_PREFIJO, SONDEO_MS } from '../config';
import { useSondeo } from '../hooks/useSondeo';
import type { Reserva, RootStackParamList } from '../types';
import { fechaCorta, usd } from '../utils';

// Voucher de la reserva. Se refresca cada 12 s (por si el estado cambia, p. ej. check-in) sin pisar una cancelación reciente.
export default function ConfirmacionScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Confirmacion'>) {
  const [r, setR] = useState<Reserva>(route.params.reserva);
  const epochRef = useRef(0);

  const refrescar = async () => {
    const ep = epochRef.current;
    const nueva = normalizarReserva(await api('GET', `/atracciones/reservas/${r.id}`));
    if (ep !== epochRef.current || !nueva.id) return; // una cancelación posterior invalida esta respuesta
    setR((prev) => (prev.status !== 'CONFIRMED' && nueva.status === 'CONFIRMED' ? prev : nueva));
  };
  useEffect(() => { void refrescar().catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useSondeo(refrescar, SONDEO_MS, r.status === 'CONFIRMED');

  const cancelada = r.status === 'CANCELLED';
  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <Text style={[estilos.titulo, { color: cancelada ? colores.error : colores.ok }]}>{cancelada ? 'Reserva cancelada' : '¡Reserva confirmada!'}</Text>
      <View style={[estilos.tarjeta, { padding: 16, marginTop: 12, gap: 6 }]}>
        <Text style={{ color: colores.suave }}>Código de reserva</Text>
        <Text style={{ fontSize: 24, fontWeight: '800', color: colores.texto }} selectable>{r.code || 'No disponible'}</Text>
        <Text style={{ fontWeight: '600' }}>{r.attractionName}</Text>
        <Text>{fechaCorta(r.date)} · {r.time}</Text>
        <Text>{r.tickets} {r.tickets === 1 ? 'persona' : 'personas'}{r.children ? ` (${r.adults} adultos, ${r.children} niños)` : ''}</Text>
        <Text>Total: {usd(r.totalPrice)}</Text>
        <Text>Estado: <Text style={{ fontWeight: '700' }}>{etiquetaEstado(r.status)}</Text></Text>
        {!cancelada && !!r.code && (
          <View style={{ alignItems: 'center', marginTop: 12 }}>
            <QRCode value={`${QR_PREFIJO}${r.code}`} size={180} />
            <Text style={{ color: colores.suave, marginTop: 8, textAlign: 'center' }}>Presenta este código y tu documento al guía en el punto de encuentro.</Text>
          </View>
        )}
      </View>
      {!cancelada && !!r.icsUrl && <Boton tipo="secundario" titulo="Agregar a mi calendario (.ics)" onPress={() => { void Linking.openURL(r.icsUrl as string); }} />}
      <Cancelacion reserva={r} onCancelada={(c) => { epochRef.current += 1; setR(c); void refrescar().catch(() => undefined); }} />
      <Boton titulo="Ver mis reservas" onPress={() => navigation.navigate('MisReservas')} />
      <Boton tipo="secundario" titulo="Volver al catálogo" onPress={() => navigation.popToTop()} />
    </ScrollView>
  );
}

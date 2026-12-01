import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import * as Crypto from 'expo-crypto';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api, mensajeError } from '../api/client';
import { normalizarAtraccion, normalizarReserva, normalizarTurnos } from '../api/normalizers';
import { Aviso, Boton, Campo, Cargando, Chip, ErrorVista, colores, estilos } from '../components/ui';
import { SONDEO_MS, TIMEOUT_RESERVA_MS } from '../config';
import { useSondeo } from '../hooks/useSondeo';
import { useSesion } from '../session';
import { misReservas } from '../storage/misReservas';
import type { Atraccion, RootStackParamList, Turno } from '../types';
import { aFechaLocal, aIso, fechaCorta, hoyEC, usd } from '../utils';

const DOCS = [['CEDULA', 'Cédula'], ['PASAPORTE', 'Pasaporte'], ['RUC', 'RUC']] as const;
const PAGOS = [['CREDIT_CARD', 'Tarjeta de crédito'], ['DEBIT_CARD', 'Tarjeta de débito'], ['TRANSFER', 'Transferencia'], ['ON_SITE', 'Pago en el sitio']] as const;

function Contador({ etiqueta, valor, min, max, onChange }: { etiqueta: string; valor: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={estilos.etiqueta}>{etiqueta}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pressable accessibilityLabel={`Menos ${etiqueta}`} disabled={valor <= min} onPress={() => onChange(valor - 1)} style={[estilos.chip, valor <= min && { opacity: 0.4 }]}><Text>−</Text></Pressable>
        <Text style={{ fontSize: 18, fontWeight: '700', minWidth: 24, textAlign: 'center' }}>{valor}</Text>
        <Pressable accessibilityLabel={`Más ${etiqueta}`} disabled={valor >= max} onPress={() => onChange(valor + 1)} style={[estilos.chip, valor >= max && { opacity: 0.4 }]}><Text>+</Text></Pressable>
      </View>
    </View>
  );
}

export default function DetalleScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Detalle'>) {
  const { id } = route.params;
  const { sesion } = useSesion();
  const [a, setA] = useState<Atraccion | null>(null); const [errA, setErrA] = useState<string | null>(null);
  const [fecha, setFecha] = useState(hoyEC(1)); const [verPicker, setVerPicker] = useState(false);
  const [turnos, setTurnos] = useState<Turno[] | null>(null); const [errD, setErrD] = useState<string | null>(null); const [cargandoD, setCargandoD] = useState(true);
  const [slotId, setSlotId] = useState<string | null>(null);
  const [adultos, setAdultos] = useState(1); const [ninos, setNinos] = useState(0);
  const [cl, setCl] = useState({ full_name: '', email: '', phone: '', document_type: 'CEDULA', document_id: '' });
  const [pago, setPago] = useState('CREDIT_CARD');
  const [enviando, setEnviando] = useState(false); const [errR, setErrR] = useState<string | null>(null);

  // Anti-stale: cada cambio de fecha sube la época; una respuesta (de carga o de sondeo) de una época anterior se descarta.
  const epochRef = useRef(0);
  // Idempotency-Key: UNA por intención de compra. Se reutiliza en los reintentos con los mismos datos y se renueva
  // cuando la reserva se confirma o cuando cambia algo del pedido.
  const claveRef = useRef<string>(Crypto.randomUUID()); const huellaRef = useRef<string>('');
  const enviandoRef = useRef(false);

  useEffect(() => {
    let vivo = true;
    api('GET', `/atracciones/${id}`, { auth: false }).then((r) => { if (vivo) setA(normalizarAtraccion(r)); }).catch((e) => { if (vivo) setErrA(mensajeError(e)); });
    return () => { vivo = false; };
  }, [id]);

  const cargarDisp = useCallback(async (f: string) => {
    const ep = ++epochRef.current; setErrD(null); setCargandoD(true); setSlotId(null);
    try { const r = normalizarTurnos(await api('GET', `/atracciones/${id}/disponibilidad`, { query: { date: f }, auth: false })); if (ep === epochRef.current) setTurnos(r); }
    catch (e) { if (ep === epochRef.current) { setTurnos(null); setErrD(mensajeError(e)); } }
    finally { if (ep === epochRef.current) setCargandoD(false); }
  }, [id]);
  useEffect(() => { void cargarDisp(fecha); }, [fecha, cargarDisp]);

  // Sondeo silencioso de cupos cada 12 s: no toca el turno elegido ni el formulario.
  useSondeo(async () => {
    const ep = epochRef.current; const f = fecha;
    const r = normalizarTurnos(await api('GET', `/atracciones/${id}/disponibilidad`, { query: { date: f }, auth: false }));
    if (ep !== epochRef.current) return;
    setTurnos(r); setErrD(null);
  }, SONDEO_MS, !enviando);

  useEffect(() => {
    if (sesion?.user) setCl((c) => ({ ...c, full_name: c.full_name || `${sesion.user.nombre} ${sesion.user.apellido}`.trim(), email: c.email || sesion.user.email }));
  }, [sesion]);

  const slot = turnos?.find((t) => t.slotId === slotId) ?? null;
  const personas = adultos + ninos;
  const sinCupo = !!slot && (slot.available < 1 || personas > slot.available);
  const precioOk = !!slot && slot.priceAdult != null && (ninos === 0 || slot.priceChild != null);
  const total = slot && precioOk ? adultos * (slot.priceAdult ?? 0) + ninos * (slot.priceChild ?? 0) : null;

  const cambioFecha = (e: DateTimePickerEvent, d?: Date) => { setVerPicker(false); if (e.type === 'set' && d) setFecha(aIso(d)); };

  const validar = (): string | null => {
    if (!slot) return 'Elige un turno.';
    if (!cl.full_name.trim()) return 'Escribe tu nombre completo.';
    if (!/^\S+@\S+\.\S+$/.test(cl.email.trim())) return 'Escribe un correo válido.';
    if (!cl.phone.replace(/[\s-]/g, '')) return 'Escribe tu teléfono.';
    if (!cl.document_id.trim()) return 'Escribe tu número de documento.';
    return null;
  };

  const reservar = async () => {
    if (enviandoRef.current || !slot || !a) return;
    const v = validar(); if (v) { setErrR(v); return; }
    setErrR(null); enviandoRef.current = true; setEnviando(true);
    const body = {
      attraction_id: a.id, slot_id: slot.slotId, date: fecha, time: slot.time24, adult_count: adultos, child_count: ninos,
      customer: { ...cl, full_name: cl.full_name.trim(), email: cl.email.trim(), phone: cl.phone.replace(/[\s-]/g, ''), document_id: cl.document_id.trim() },
      payment_method: { method: pago } };
    const huella = JSON.stringify(body);
    if (huella !== huellaRef.current) { claveRef.current = Crypto.randomUUID(); huellaRef.current = huella; } // otro pedido => otra clave
    try {
      const r = normalizarReserva(await api('POST', '/atracciones/reservas', { headers: { 'Idempotency-Key': claveRef.current }, body, timeout: TIMEOUT_RESERVA_MS }));
      if (!r.id) throw new Error('El servidor no devolvió la reserva.');
      claveRef.current = Crypto.randomUUID(); huellaRef.current = ''; // compra lograda: la próxima será nueva
      if (sesion?.user.email) await misReservas.agregar(sesion.user.email, r.id);
      void cargarDisp(fecha);
      navigation.navigate('Confirmacion', { reserva: r });
    } catch (x) { setErrR(x instanceof Error && !('status' in x) ? x.message : mensajeError(x)); }
    finally { enviandoRef.current = false; setEnviando(false); }
  };

  if (errA) return <ErrorVista mensaje={errA} onReintentar={() => { setErrA(null); navigation.replace('Detalle', { id }); }} />;
  if (!a) return <Cargando />;
  const set = (k: keyof typeof cl) => (v: string) => setCl((p) => ({ ...p, [k]: v }));

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
        {a.photo && <Image source={{ uri: a.photo }} style={{ height: 180, borderRadius: 12, marginBottom: 12, backgroundColor: '#E8EBEF' }} accessibilityLabel={a.name} />}
        <Text style={estilos.titulo}>{a.name}</Text>
        <Text style={{ color: colores.suave, marginVertical: 4 }}>{[a.city, a.duration].filter(Boolean).join(' · ')}</Text>
        {!!a.meetingPoint && <Text style={{ color: colores.suave }}>Encuentro: {a.meetingPoint}</Text>}
        {!!a.description && <Text style={{ marginVertical: 12, color: colores.texto, lineHeight: 21 }}>{a.description}</Text>}

        <Text style={[estilos.titulo, { fontSize: 17, marginTop: 8 }]}>Fecha</Text>
        <Boton tipo="secundario" titulo={`${fechaCorta(fecha)}  (cambiar)`} onPress={() => setVerPicker(true)} />
        {verPicker && <DateTimePicker value={aFechaLocal(fecha)} mode="date" minimumDate={aFechaLocal(hoyEC(0))} onChange={cambioFecha} />}

        <Text style={[estilos.titulo, { fontSize: 17, marginTop: 8 }]}>Turnos</Text>
        {errD && <ErrorVista mensaje={errD} onReintentar={() => { void cargarDisp(fecha); }} />}
        {cargandoD && !turnos ? <Cargando /> : turnos && !turnos.length ? <Text style={estilos.suave}>No hay turnos para esa fecha.</Text> : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 }}>
            {turnos?.map((t) => (
              <Chip key={t.slotId} activo={t.slotId === slotId} deshabilitado={t.available < 1} onPress={() => setSlotId(t.slotId)}
                texto={`${t.time} · ${t.available < 1 ? 'Agotado' : `${t.available} de ${t.total} cupos`}`} />
            ))}
          </View>
        )}

        {slot && (!sesion ? (
          <View>
            <Aviso tipo="aviso">Para reservar necesitas ingresar o crear una cuenta.</Aviso>
            <Boton titulo="Ingresar o crear cuenta" onPress={() => navigation.navigate('Acceso')} />
          </View>
        ) : (
          <View>
            {slot.available < 1 && <Aviso tipo="aviso">El turno de las {slot.time} se agotó. Elige otro turno; tus datos se conservan.</Aviso>}
            {slot.available >= 1 && personas > slot.available && <Aviso tipo="aviso">Ahora solo quedan {slot.available} {slot.available === 1 ? 'cupo' : 'cupos'} y tu reserva es de {personas}. Reduce la cantidad o elige otro turno.</Aviso>}
            <Text style={[estilos.titulo, { fontSize: 17, marginTop: 8, marginBottom: 8 }]}>Tus entradas</Text>
            <View style={{ flexDirection: 'row', gap: 16, marginBottom: 12 }}>
              <Contador etiqueta="Adultos" valor={adultos} min={1} max={20} onChange={setAdultos} />
              <Contador etiqueta="Niños" valor={ninos} min={0} max={20} onChange={setNinos} />
            </View>
            <Text style={[estilos.titulo, { fontSize: 17, marginBottom: 8 }]}>Tus datos</Text>
            <Campo etiqueta="Nombre completo" value={cl.full_name} onChangeText={set('full_name')} />
            <Campo etiqueta="Correo" value={cl.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
            <Campo etiqueta="Teléfono" value={cl.phone} onChangeText={set('phone')} keyboardType="phone-pad" ayuda="Ej. 0991234567 o +593991234567" />
            <Text style={estilos.etiqueta}>Documento</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>{DOCS.map(([v, t]) => <Chip key={v} texto={t} activo={cl.document_type === v} onPress={() => set('document_type')(v)} />)}</View>
            <Campo etiqueta="Número de documento" value={cl.document_id} onChangeText={set('document_id')} autoCapitalize="characters" />
            <Text style={estilos.etiqueta}>Método de pago</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>{PAGOS.map(([v, t]) => <Chip key={v} texto={t} activo={pago === v} onPress={() => setPago(v)} />)}</View>
            <Text style={{ fontSize: 18, fontWeight: '700', marginVertical: 8 }}>Total estimado: {total != null ? usd(total) : 'Precio no disponible'}</Text>
            {errR && <Aviso tipo="error">{errR}</Aviso>}
            <Boton titulo={enviando ? 'Reservando…' : 'Confirmar reserva'} onPress={reservar} cargando={enviando} deshabilitado={sinCupo || !precioOk} />
            <Text style={{ color: colores.suave, fontSize: 12 }}>Pago simulado: no se hace ningún cobro real.</Text>
          </View>
        ))}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

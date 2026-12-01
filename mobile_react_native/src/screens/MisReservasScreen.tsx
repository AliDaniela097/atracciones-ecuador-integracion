import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api, esApiError } from '../api/client';
import { normalizarReserva } from '../api/normalizers';
import { Aviso, Boton, Cargando, VacioVista, colores, estilos, etiquetaEstado } from '../components/ui';
import { SONDEO_MS } from '../config';
import { useSondeo } from '../hooks/useSondeo';
import { useSesion } from '../session';
import { misReservas } from '../storage/misReservas';
import type { Reserva, RootStackParamList } from '../types';
import { fechaCorta, usd } from '../utils';

const MAX_SONDEO = 12; // solo se consultan las 12 reservas vigentes más recientes (cuida el rate limit)

export default function MisReservasScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'MisReservas'>) {
  const { sesion } = useSesion(); const email = sesion?.user.email;
  const [lista, setLista] = useState<Reserva[] | null>(null); const [aviso, setAviso] = useState('');
  const epochRef = useRef(0);

  const cargar = useCallback(async (silencioso: boolean) => {
    if (!email) return;
    const ep = ++epochRef.current;
    const ids = (await misReservas.leer(email)).slice(0, silencioso ? MAX_SONDEO : 100);
    let fallas = 0;
    const r = await Promise.all(ids.map(async (id) => {
      try { return normalizarReserva(await api('GET', `/atracciones/reservas/${id}`)); }
      catch (e) {
        if (esApiError(e) && e.status === 404) { if (!silencioso) await misReservas.quitar(email, id); return null; }
        fallas += 1; return null;
      }
    }));
    if (ep !== epochRef.current) return; // llegó otra carga más nueva: se descarta esta
    const ok = r.filter((x): x is Reserva => !!x && !!x.id);
    setLista((prev) => {
      const antes = new Map((prev ?? []).map((x) => [x.id, x]));
      // una reserva ya cancelada / con check-in no vuelve a «vigente» por una respuesta atrasada
      const unir = (v: Reserva) => { const a = antes.get(v.id); return a && a.status !== 'CONFIRMED' && v.status === 'CONFIRMED' ? a : v; };
      if (silencioso && prev) return prev.map((x) => { const v = ok.find((y) => y.id === x.id); return v ? unir(v) : x; });
      return ok.map(unir);
    });
    if (!silencioso) setAviso(fallas ? 'No se pudieron cargar algunas reservas. Pulsa «Actualizar» para reintentar.' : '');
  }, [email]);

  useFocusEffect(useCallback(() => { void cargar(false); }, [cargar]));
  useEffect(() => { if (!email) setLista(null); }, [email]);
  useSondeo(() => cargar(true), SONDEO_MS, !!email && !!lista?.some((x) => x.status === 'CONFIRMED'));

  if (!sesion) return (
    <VacioVista mensaje="Para ver tus reservas, ingresa o crea una cuenta." onReintentar={() => navigation.navigate('Acceso')} />
  );
  if (!lista) return <Cargando />;

  return (
    <View style={{ flex: 1 }}>
      <Text style={{ color: colores.suave, padding: 12, paddingBottom: 0 }}>Aquí aparecen las reservas hechas con tu cuenta desde este teléfono.</Text>
      {!!aviso && <View style={{ paddingHorizontal: 12 }}><Aviso tipo="aviso">{aviso}</Aviso></View>}
      <FlatList data={lista} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 12 }}
        ListEmptyComponent={<Text style={[estilos.suave, { marginTop: 24 }]}>Todavía no tienes reservas.</Text>}
        ListFooterComponent={<Boton tipo="secundario" titulo="Actualizar" onPress={() => { void cargar(false); }} />}
        renderItem={({ item: r }) => (
          <Pressable accessibilityRole="button" onPress={() => navigation.navigate('Confirmacion', { reserva: r })} style={[estilos.tarjeta, { padding: 14, gap: 4 }]}>
            <Text style={{ fontWeight: '700', fontSize: 16 }}>{r.attractionName || 'Reserva'}</Text>
            <Text style={{ color: colores.suave }}>Código {r.code || 'no disponible'}</Text>
            <Text>{fechaCorta(r.date)} · {r.time} · {r.tickets} {r.tickets === 1 ? 'persona' : 'personas'}</Text>
            <Text>Total {usd(r.totalPrice)} · <Text style={{ fontWeight: '700', color: r.status === 'CANCELLED' ? colores.error : colores.ok }}>{etiquetaEstado(r.status)}</Text></Text>
          </Pressable>
        )} />
    </View>
  );
}

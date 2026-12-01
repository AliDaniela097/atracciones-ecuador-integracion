import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Image, Pressable, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { api, mensajeError } from '../api/client';
import { normalizarCatalogo } from '../api/normalizers';
import { Cargando, ErrorVista, VacioVista, colores, estilos } from '../components/ui';
import type { Atraccion, RootStackParamList } from '../types';
import { usd } from '../utils';

const LIMITE = 9;

function Tarjeta({ a, onPress }: { a: Atraccion; onPress: () => void }) {
  const [falla, setFalla] = useState(false);
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={estilos.tarjeta}>
      {a.photo && !falla
        ? <Image source={{ uri: a.photo }} style={{ height: 150, backgroundColor: '#E8EBEF' }} onError={() => setFalla(true)} accessibilityLabel={a.name} />
        : <View style={{ height: 60, backgroundColor: '#E8EBEF', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: colores.suave }}>Sin foto</Text></View>}
      <View style={{ padding: 12, gap: 4 }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colores.texto }}>{a.name}</Text>
        <Text style={{ color: colores.suave }}>{[a.city, a.duration].filter(Boolean).join(' · ')}</Text>
        {!!a.shortDescription && <Text style={{ color: colores.texto }} numberOfLines={3}>{a.shortDescription}</Text>}
        <Text style={{ fontWeight: '700', color: colores.primario }}>{a.priceAdult != null ? `Desde ${usd(a.priceAdult)}` : 'Precio no disponible'}{a.freeCancellation ? '  ·  Cancelación gratuita' : ''}</Text>
      </View>
    </Pressable>
  );
}

export default function CatalogoScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'Catalogo'>) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Atraccion[]>([]);
  const [pagina, setPagina] = useState(1); const [paginas, setPaginas] = useState(1);
  const [cargando, setCargando] = useState(true); const [mas, setMas] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ultima = useRef(0);

  const buscar = useCallback(async (texto: string, p: number) => {
    const n = ++ultima.current; // ignora respuestas atrasadas
    setErr(null); if (p === 1) setCargando(true); else setMas(true);
    try {
      const r = normalizarCatalogo(await api('GET', '/atracciones', { query: { q: texto.trim(), page: p, limit: LIMITE }, auth: false }));
      if (n !== ultima.current) return;
      setItems((prev) => (p === 1 ? r.items : [...prev, ...r.items.filter((x) => !prev.some((y) => y.id === x.id))]));
      setPagina(r.pagina); setPaginas(r.paginas);
    } catch (x) { if (n === ultima.current) { setErr(mensajeError(x)); if (p === 1) setItems([]); } }
    finally { if (n === ultima.current) { setCargando(false); setMas(false); } }
  }, []);

  useEffect(() => { const t = setTimeout(() => { void buscar(q, 1); }, q ? 350 : 0); return () => clearTimeout(t); }, [q, buscar]);

  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 12, paddingBottom: 0 }}>
        <TextInput value={q} onChangeText={setQ} placeholder="Buscar por nombre o ciudad" accessibilityLabel="Buscar atracciones"
          style={estilos.input} placeholderTextColor="#98A1AD" returnKeyType="search" autoCorrect={false} />
      </View>
      {cargando && !items.length ? <Cargando /> : err && !items.length ? <ErrorVista mensaje={err} onReintentar={() => { void buscar(q, 1); }} />
        : !items.length ? <VacioVista mensaje="No hay servicios disponibles." onReintentar={() => { void buscar(q, 1); }} /> : (
        <FlatList data={items} keyExtractor={(a) => a.id} contentContainerStyle={{ padding: 12 }}
          renderItem={({ item }) => <Tarjeta a={item} onPress={() => navigation.navigate('Detalle', { id: item.id, nombre: item.name })} />}
          onEndReachedThreshold={0.4} onEndReached={() => { if (!mas && !cargando && pagina < paginas) void buscar(q, pagina + 1); }}
          refreshing={cargando} onRefresh={() => { void buscar(q, 1); }}
          ListFooterComponent={mas ? <Cargando texto="Cargando más…" /> : err ? <Text style={estilos.error}>{err}</Text> : <View />} />
      )}
    </View>
  );
}

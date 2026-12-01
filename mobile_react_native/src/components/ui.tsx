import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';

export const colores = { fondo: '#F6F7F9', tarjeta: '#FFFFFF', texto: '#1B2430', suave: '#5B6675', primario: '#0B6E4F', primarioTxt: '#FFFFFF', borde: '#D9DEE5', error: '#B3261E', errorFondo: '#FDECEA', aviso: '#8A5A00', avisoFondo: '#FFF4DB', ok: '#0B6E4F', okFondo: '#E3F4EC' };

export const Cargando = ({ texto = 'Cargando…' }: { texto?: string }) => (
  <View style={estilos.centro}><ActivityIndicator size="large" color={colores.primario} /><Text style={estilos.suave}>{texto}</Text></View>
);

export const ErrorVista = ({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) => (
  <View style={estilos.centro}>
    <Text style={estilos.error} accessibilityRole="alert">{mensaje}</Text>
    {onReintentar && <Boton titulo="Reintentar" onPress={onReintentar} />}
  </View>
);

export const VacioVista = ({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) => (
  <View style={estilos.centro}>
    <Text style={estilos.suave}>{mensaje}</Text>
    {onReintentar && <Boton titulo="Reintentar" onPress={onReintentar} />}
  </View>
);

export const Aviso = ({ tipo, children }: { tipo: 'error' | 'aviso' | 'ok'; children: React.ReactNode }) => {
  const c = tipo === 'error' ? [colores.errorFondo, colores.error] : tipo === 'aviso' ? [colores.avisoFondo, colores.aviso] : [colores.okFondo, colores.ok];
  return <View style={[estilos.aviso, { backgroundColor: c[0], borderColor: c[1] }]}><Text style={{ color: c[1] }}>{children}</Text></View>;
};

interface BotonProps { titulo: string; onPress: () => void; deshabilitado?: boolean; cargando?: boolean; tipo?: 'primario' | 'secundario' | 'peligro' }
export const Boton = ({ titulo, onPress, deshabilitado, cargando, tipo = 'primario' }: BotonProps) => {
  const off = deshabilitado || cargando;
  const fondo = tipo === 'primario' ? colores.primario : tipo === 'peligro' ? colores.error : 'transparent';
  const txt = tipo === 'secundario' ? colores.primario : colores.primarioTxt;
  return (
    <Pressable accessibilityRole="button" disabled={off} onPress={onPress}
      style={[estilos.boton, { backgroundColor: fondo, borderColor: tipo === 'secundario' ? colores.primario : fondo, opacity: off ? 0.5 : 1 }]}>
      {cargando ? <ActivityIndicator color={txt} /> : <Text style={{ color: txt, fontWeight: '600', fontSize: 16 }}>{titulo}</Text>}
    </Pressable>
  );
};

export const Campo = ({ etiqueta, ayuda, ...p }: TextInputProps & { etiqueta: string; ayuda?: string }) => (
  <View style={{ marginBottom: 12 }}>
    <Text style={estilos.etiqueta}>{etiqueta}</Text>
    <TextInput {...p} accessibilityLabel={etiqueta} style={estilos.input} placeholderTextColor="#98A1AD" />
    {ayuda ? <Text style={estilos.ayuda}>{ayuda}</Text> : null}
  </View>
);

export const Chip = ({ texto, activo, onPress, deshabilitado }: { texto: string; activo?: boolean; onPress: () => void; deshabilitado?: boolean }) => (
  <Pressable accessibilityRole="button" disabled={deshabilitado} onPress={onPress}
    style={[estilos.chip, activo && { backgroundColor: colores.primario, borderColor: colores.primario }, deshabilitado && { opacity: 0.4 }]}>
    <Text style={{ color: activo ? '#fff' : colores.texto }}>{texto}</Text>
  </Pressable>
);

export const etiquetaEstado = (e: string): string =>
  ({ CONFIRMED: 'Reservada', CHECKED_IN: 'Check-in realizado', COMPLETED: 'Completada', CANCELLED: 'Cancelada' } as Record<string, string>)[e] ?? e;

export const estilos = StyleSheet.create({
  centro: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  suave: { color: colores.suave, textAlign: 'center' },
  error: { color: colores.error, textAlign: 'center' },
  aviso: { borderWidth: 1, borderRadius: 8, padding: 10, marginVertical: 8 },
  boton: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', minHeight: 46, marginVertical: 4 },
  etiqueta: { color: colores.texto, fontWeight: '600', marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colores.borde, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff', color: colores.texto, fontSize: 16 },
  ayuda: { color: colores.suave, fontSize: 12, marginTop: 2 },
  chip: { borderWidth: 1, borderColor: colores.borde, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fff' },
  tarjeta: { backgroundColor: colores.tarjeta, borderRadius: 12, borderWidth: 1, borderColor: colores.borde, overflow: 'hidden', marginBottom: 12 },
  titulo: { fontSize: 20, fontWeight: '700', color: colores.texto },
});

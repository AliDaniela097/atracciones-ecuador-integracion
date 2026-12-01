import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { mensajeError } from '../api/client';
import { Aviso, Boton, Campo, colores, estilos } from '../components/ui';
import { useSesion } from '../session';
import type { RootStackParamList } from '../types';

export default function AccesoScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'Acceso'>) {
  const { entrar, registrar } = useSesion();
  const [modo, setModo] = useState<'login' | 'registro'>(route.params?.modo ?? 'login');
  const [f, setF] = useState({ nombre: '', apellido: '', email: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const enviar = async () => {
    setErr(null);
    const email = f.email.trim();
    if (!email || !f.password) return setErr('Escribe tu correo y contraseña.');
    if (modo === 'registro' && (!f.nombre.trim() || !f.apellido.trim())) return setErr('Escribe tu nombre y apellido.');
    setCargando(true);
    try {
      if (modo === 'login') await entrar(email, f.password);
      else await registrar({ nombre: f.nombre.trim(), apellido: f.apellido.trim(), email, password: f.password });
      if (navigation.canGoBack()) navigation.goBack(); else navigation.replace('Catalogo');
    } catch (x) { setErr(x instanceof Error && !('status' in x) ? x.message : mensajeError(x)); } finally { setCargando(false); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Text style={estilos.titulo}>{modo === 'login' ? 'Ingresar' : 'Crear cuenta'}</Text>
        <Text style={{ color: colores.suave, marginBottom: 12 }}>Necesitas una cuenta para reservar.</Text>
        {err && <Aviso tipo="error">{err}</Aviso>}
        {modo === 'registro' && <>
          <Campo etiqueta="Nombre" value={f.nombre} onChangeText={set('nombre')} />
          <Campo etiqueta="Apellido" value={f.apellido} onChangeText={set('apellido')} />
        </>}
        <Campo etiqueta="Correo" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
        <Campo etiqueta="Contraseña" value={f.password} onChangeText={set('password')} secureTextEntry autoCapitalize="none"
          ayuda={modo === 'registro' ? 'Mínimo 8 caracteres, con letras y números.' : undefined} />
        <Boton titulo={modo === 'login' ? 'Ingresar' : 'Crear cuenta'} onPress={enviar} cargando={cargando} />
        <View style={{ marginTop: 8 }}>
          <Boton tipo="secundario" titulo={modo === 'login' ? '¿No tienes cuenta? Regístrate' : '¿Ya tienes cuenta? Ingresa'}
            onPress={() => { setErr(null); setModo(modo === 'login' ? 'registro' : 'login'); }} deshabilitado={cargando} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

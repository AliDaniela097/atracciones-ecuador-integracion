import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Cargando, colores } from './src/components/ui';
import AccesoScreen from './src/screens/AccesoScreen';
import CatalogoScreen from './src/screens/CatalogoScreen';
import ConfirmacionScreen from './src/screens/ConfirmacionScreen';
import DetalleScreen from './src/screens/DetalleScreen';
import MisReservasScreen from './src/screens/MisReservasScreen';
import { SesionProvider, useSesion } from './src/session';
import type { RootStackParamList } from './src/types';

const Stack = createNativeStackNavigator<RootStackParamList>();

function Navegacion() {
  const { sesion, cargando, salir } = useSesion();
  if (cargando) return <Cargando />;
  const accion = (nav: { navigate: (n: 'MisReservas' | 'Acceso') => void }) => (
    <View style={{ flexDirection: 'row', gap: 16 }}>
      <Pressable accessibilityRole="button" onPress={() => nav.navigate('MisReservas')}><Text style={{ color: colores.primario, fontWeight: '600' }}>Mis reservas</Text></Pressable>
      {sesion
        ? <Pressable accessibilityRole="button" onPress={() => { void salir(); }}><Text style={{ color: colores.suave }}>Salir</Text></Pressable>
        : <Pressable accessibilityRole="button" onPress={() => nav.navigate('Acceso')}><Text style={{ color: colores.primario, fontWeight: '600' }}>Ingresar</Text></Pressable>}
    </View>
  );
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ contentStyle: { backgroundColor: colores.fondo } }}>
        <Stack.Screen name="Catalogo" component={CatalogoScreen} options={({ navigation }) => ({ title: 'Atracciones Ecuador', headerRight: () => accion(navigation) })} />
        <Stack.Screen name="Detalle" component={DetalleScreen} options={({ route }) => ({ title: route.params.nombre ?? 'Atracción' })} />
        <Stack.Screen name="Confirmacion" component={ConfirmacionScreen} options={{ title: 'Tu reserva' }} />
        <Stack.Screen name="MisReservas" component={MisReservasScreen} options={{ title: 'Mis reservas' }} />
        <Stack.Screen name="Acceso" component={AccesoScreen} options={{ title: 'Cuenta' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <SesionProvider>
        <Navegacion />
        <StatusBar style="dark" />
      </SesionProvider>
    </SafeAreaProvider>
  );
}

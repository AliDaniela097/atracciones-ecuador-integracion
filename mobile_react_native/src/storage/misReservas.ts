// El backend no tiene un endpoint «listar mis reservas», así que (igual que la web) se guardan en el teléfono los IDs
// de las reservas hechas por cada cuenta y luego se consulta cada una por su ID.
import AsyncStorage from '@react-native-async-storage/async-storage';

const clave = (email: string) => `atr_mis_reservas:${email.trim().toLowerCase()}`;

export const misReservas = {
  async leer(email: string): Promise<string[]> {
    try { const v = JSON.parse((await AsyncStorage.getItem(clave(email))) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
  },
  async agregar(email: string, id: string): Promise<void> {
    if (!email || !id) return;
    try { const l = await this.leer(email); if (!l.includes(id)) await AsyncStorage.setItem(clave(email), JSON.stringify([id, ...l])); } catch { /* sin almacenamiento */ }
  },
  async quitar(email: string, id: string): Promise<void> {
    try { const l = await this.leer(email); await AsyncStorage.setItem(clave(email), JSON.stringify(l.filter((x) => x !== id))); } catch { /* sin almacenamiento */ }
  },
};

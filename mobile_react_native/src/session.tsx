import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { api, configurarSesionHttp } from './api/client';
import { normalizarUsuario } from './api/normalizers';
import type { Sesion } from './types';

const CLAVE = 'atr_sesion';

interface Ctx {
  sesion: Sesion | null;
  cargando: boolean;
  entrar: (email: string, password: string) => Promise<void>;
  registrar: (d: { nombre: string; apellido: string; email: string; password: string }) => Promise<void>;
  salir: () => Promise<void>;
}
const SesionCtx = createContext<Ctx | null>(null);
export const useSesion = (): Ctx => {
  const c = useContext(SesionCtx);
  if (!c) throw new Error('useSesion debe usarse dentro de SesionProvider');
  return c;
};

interface RespAuth { access_token?: string; user?: unknown }

export function SesionProvider({ children }: { children: React.ReactNode }) {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [cargando, setCargando] = useState(true);
  const tokenRef = useRef<string | null>(null);

  const guardar = useCallback(async (s: Sesion | null) => {
    tokenRef.current = s?.token ?? null;
    setSesion(s);
    try { if (s) await SecureStore.setItemAsync(CLAVE, JSON.stringify(s)); else await SecureStore.deleteItemAsync(CLAVE); } catch { /* almacenamiento no disponible */ }
  }, []);

  useEffect(() => {
    configurarSesionHttp({ token: () => tokenRef.current, expirada: () => { void guardar(null); } });
    (async () => {
      try {
        const txt = await SecureStore.getItemAsync(CLAVE);
        if (txt) {
          const p = JSON.parse(txt) as { token?: string; user?: unknown };
          if (p.token) { tokenRef.current = p.token; setSesion({ token: p.token, user: normalizarUsuario(p.user) }); }
        }
      } catch { /* sin sesión guardada */ } finally { setCargando(false); }
    })();
  }, [guardar]);

  const completar = useCallback(async (r: RespAuth) => {
    if (!r?.access_token) throw new Error('El servidor no devolvió una sesión válida.');
    await guardar({ token: r.access_token, user: normalizarUsuario(r.user) });
  }, [guardar]);

  const valor = useMemo<Ctx>(() => ({
    sesion, cargando,
    entrar: async (email, password) => completar(await api<RespAuth>('POST', '/auth/login', { body: { email, password }, auth: false })),
    registrar: async (d) => completar(await api<RespAuth>('POST', '/auth/register', { body: d, auth: false })),
    salir: async () => { await guardar(null); },
  }), [sesion, cargando, completar, guardar]);

  return <SesionCtx.Provider value={valor}>{children}</SesionCtx.Provider>;
}

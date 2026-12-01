import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

// Ejecuta `fn` cada `cadaMs` mientras la app está activa y `activo` sea true. Siempre limpia el intervalo al desmontar.
// Un ciclo no empieza si el anterior sigue en curso (evita acumular peticiones).
export function useSondeo(fn: () => Promise<void> | void, cadaMs: number, activo = true) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => {
    if (!activo) return undefined;
    let enCurso = false;
    const id = setInterval(async () => {
      if (enCurso || AppState.currentState !== 'active') return;
      enCurso = true;
      try { await ref.current(); } catch { /* el sondeo es silencioso */ } finally { enCurso = false; }
    }, cadaMs);
    return () => clearInterval(id);
  }, [cadaMs, activo]);
}

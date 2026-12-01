// Fecha de hoy en Ecuador (UTC-5, sin horario de verano) + dias, en formato YYYY-MM-DD.
export const hoyEC = (dias = 0): string =>
  new Date(Date.now() - 5 * 3600e3 + dias * 86400e3).toISOString().slice(0, 10);

export const usd = (n: number | null | undefined): string => {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return 'Precio no disponible';
  return `US$ ${Number(n).toFixed(2)}`;
};

// 'YYYY-MM-DD' -> Date local a mediodía (evita saltos de día por zona horaria).
export const aFechaLocal = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1, 12, 0, 0);
};
export const aIso = (f: Date): string =>
  `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}-${String(f.getDate()).padStart(2, '0')}`;

export const fechaCorta = (iso?: string | null): string =>
  iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '';

export const fechaHoraEC = (iso: string): string => {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

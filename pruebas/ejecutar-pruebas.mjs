#!/usr/bin/env node
/**
 * PRUEBAS AUTOMATIZADAS · Atracciones Ecuador  (unitarias + integración + E2E, con coeficiente Kappa de Cohen)
 *
 * Es SOLO LECTURA sobre tu sistema: no modifica ni importa nada para cambiarlo; no toca frontend/ ni backend/.
 *   · Unitarias:   importan las funciones reales de backend/dist/common/util.js (solo las leen y las llaman).
 *   · Integración: llaman a la API por HTTP (por defecto, solo consultas y peticiones que el servidor debe rechazar).
 *   · E2E:         recorren flujos completos (catálogo → detalle → disponibilidad → reserva/cancelación) y,
 *                  si Playwright está instalado, la interfaz web real en un navegador.
 *
 * USO (desde la carpeta del proyecto):
 *   node pruebas/ejecutar-pruebas.mjs                       → contra la web publicada en Azure
 *   node pruebas/ejecutar-pruebas.mjs --api http://localhost:3000/api/v3 --front http://localhost:3000
 *
 * OPCIONES:
 *   --api <url>      Base de la API.            (por defecto https://alisson-atracciones-api.azurewebsites.net/api/v3)
 *   --front <url>    Dirección de la web.       (por defecto https://alisson-atracciones-api.azurewebsites.net)
 *   --rondas <n>     Repeticiones de la suite para el Kappa de repetibilidad (por defecto 2, mínimo 2).
 *   --escritura      Activa las pruebas que CREAN y luego CANCELAN una reserva de prueba (requiere API_KEY).
 *   --sin-ui         No ejecuta las pruebas de navegador aunque Playwright esté instalado.
 *   --dist <ruta>    Carpeta backend/dist (por defecto ../backend/dist junto a esta carpeta).
 *
 * VARIABLES DE ENTORNO (opcionales; nunca se imprimen ni se guardan en el informe):
 *   API_KEY          X-API-Key de Booking: habilita pruebas de reserva con credencial de socio.
 *   ADMIN_EMAIL, ADMIN_PASSWORD   habilitan las pruebas del panel de administración.
 *   Ejemplo PowerShell:   $env:ADMIN_EMAIL="admin@..."; $env:ADMIN_PASSWORD="..."; node pruebas/ejecutar-pruebas.mjs
 *
 * COEFICIENTE KAPPA (κ de Cohen):
 *   Cada caso de prueba tiene una DECISIÓN ESPERADA (según la especificación) y una DECISIÓN OBSERVADA (lo que el sistema hizo):
 *     ACEPTA   = el sistema acepta la entrada / responde 2xx / la pantalla avanza.
 *     RECHAZA  = el sistema rechaza la entrada / responde 4xx / la pantalla bloquea.
 *     ERROR    = fallo del servidor (5xx), caída o tiempo agotado.
 *   Se comparan ambas clasificaciones con κ = (po − pe) / (1 − pe), donde po es la concordancia observada y pe la esperada por azar
 *   (según los totales marginales). κ corrige el "acierto por casualidad": 1 = acuerdo perfecto, 0 = no mejor que el azar.
 *   Además se mide la REPETIBILIDAD: κ entre la ronda 1 y la ronda 2 de las decisiones observadas (detecta resultados inestables).
 *   Interpretación (Landis y Koch, 1977): <0 sin acuerdo · 0–0,20 leve · 0,21–0,40 aceptable · 0,41–0,60 moderado ·
 *   0,61–0,80 sustancial · 0,81–1,00 casi perfecto.
 *
 * Requisitos: Node 18 o superior. Sin dependencias (Playwright es opcional, solo para las pruebas de navegador).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execSync } from 'node:child_process';
if (process.platform === 'win32') { try { execSync('chcp 65001', { stdio: 'ignore' }); } catch { /* sin efecto */ } }

// ───────────────────────────── Configuración ─────────────────────────────
const AQUI = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n, def) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def; };
const flag = (n) => args.includes(`--${n}`);
const AZURE = 'https://alisson-atracciones-api.azurewebsites.net';
const API = (opt('api', process.env.API_URL || `${AZURE}/api/v3`)).replace(/\/+$/, '');
const FRONT = (opt('front', process.env.FRONT_URL || new URL(API).origin)).replace(/\/+$/, '');
const RONDAS = Math.max(2, Number(opt('rondas', 2)) || 2);
const ESCRITURA = flag('escritura');
const SIN_UI = flag('sin-ui');
const DIST = path.resolve(opt('dist', path.join(AQUI, '..', 'backend', 'dist')));
const API_KEY = process.env.API_KEY || '';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TIMEOUT_MS = 20000;
const PAUSA_MS = 200; // cortesía con el servidor (evita el límite de peticiones)

// Datos de prueba fijos (cédula válida generada con el algoritmo oficial; NO es de una persona real).
const QA = { full_name: 'QA Automatizado Kappa', email: 'qa.kappa@example.com', phone: '0990000000', document_type: 'CEDULA', document_id: '1700000019' };

// ───────────────────────────── Utilidades ─────────────────────────────
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const enEcuador = (d = new Date()) => new Date(d.getTime() - 5 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);
const fechaMas = (dias) => new Date(Date.now() - 5 * 3600_000 + dias * 864e5).toISOString().slice(0, 10);
const uuid = () => globalThis.crypto.randomUUID();
const falso = () => `qa.falso.${Date.now()}.${Math.floor(Math.random() * 1e6)}@example.com`; // un correo distinto por intento
const decisionHttp = (status) => (status >= 200 && status < 300 ? 'ACEPTA' : status === 429 ? 'ERROR' : status >= 400 && status < 500 ? 'RECHAZA' : 'ERROR'); // 429 = límite de peticiones, no es una decisión funcional

async function http(metodo, ruta, { token, key, body, base = API, headers = {} } = {}) {
  const url = ruta.startsWith('http') ? ruta : `${base}${ruta}`;
  const h = { Accept: 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (key) h['X-API-Key'] = key;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  for (let intento = 0; intento < 4; intento++) {
    await dormir(PAUSA_MS);
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(url, { method: metodo, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ac.signal, redirect: 'manual' });
      if (r.status === 429 && intento < 3) { await dormir((Math.min(65, Number(r.headers.get('retry-after')) || 20) + 1) * 1000); continue; }
      const texto = await r.text(); let json = null; try { json = JSON.parse(texto); } catch { /* no es JSON */ }
      return { status: r.status, json, texto, headers: r.headers };
    } catch (e) { return { status: 0, error: e?.name === 'AbortError' ? 'tiempo agotado' : (e?.cause?.code || e?.message || 'sin conexión'), json: null, texto: '' }; }
    finally { clearTimeout(t); }
  }
  return { status: 429, json: null, texto: '' };
}

// ───────────────────────────── Registro de casos ─────────────────────────────
/** Un caso: { nivel, id, nombre, esperado: 'ACEPTA'|'RECHAZA', run: async () => { decision, detalle?, extraOk?, extraMsg? } | { omitido: 'motivo' } } */
const CASOS = [];
const caso = (nivel, id, nombre, esperado, run) => CASOS.push({ nivel, id, nombre, esperado, run });
const NIVELES = { UNITARIA: 'Pruebas unitarias', INTEGRACION: 'Pruebas de integración', E2E: 'Pruebas E2E' };

// Contexto compartido entre casos (se rellena al ejecutar; no hay estado entre rondas salvo lo indicado).
const ctx = { util: null, utilError: '', pw: null, pwError: '', navegador: null, token: '', atraccion: null };

// ═════════════════════════ 1) PRUEBAS UNITARIAS ═════════════════════════
// Se llama a las funciones reales del backend (solo lectura). La decisión es lo que la función "decide" para cada entrada.
const U = (nombre) => async () => {
  if (!ctx.util) return { omitido: ctx.utilError };
  const f = ctx.util[nombre]; if (typeof f !== 'function') return { omitido: `backend/dist no exporta ${nombre}()` };
  return { f };
};
const valida = (nombre, entrada) => async () => { const r = await U(nombre)(); if (r.omitido) return r; try { const v = r.f(entrada); return { decision: v ? 'ACEPTA' : 'RECHAZA', detalle: `${nombre}(${JSON.stringify(entrada)}) → ${v}` }; } catch (e) { return { decision: 'ERROR', detalle: String(e?.message ?? e) }; } };
const unit = (idn, fn, entrada, esperado, nota) => caso('UNITARIA', `U-${idn}`, `${fn}(${JSON.stringify(entrada)}) ${nota}`, esperado, valida(fn, entrada));

// Cédula ecuatoriana (provincia 01–24 o 30, 3.er dígito < 6, verificador módulo 10)
[['1700000019', 'cédula válida (Pichincha)'], ['0100000025', 'cédula válida (Azuay)'], ['2400000036', 'cédula válida (Santa Elena)'], ['3000000046', 'cédula válida (ecuatoriano en el exterior)'], ['1712345675', 'cédula válida']]
  .forEach(([c, n], i) => unit(`CED-OK${i + 1}`, 'cedulaValida', c, 'ACEPTA', `→ ${n}`));
[['1700000010', 'dígito verificador incorrecto'], ['2500000016', 'provincia 25 inexistente'], ['1760000016', 'tercer dígito 6'], ['0000000000', 'solo ceros'], ['123', 'muy corta'], ['abcdefghij', 'letras'], ['17000000161', 'once dígitos'], ['', 'vacía']]
  .forEach(([c, n], i) => unit(`CED-NO${i + 1}`, 'cedulaValida', c, 'RECHAZA', `→ ${n}`));
// Teléfono (celular 09xxxxxxxx o internacional +…)
[['0991234567', 'celular'], ['+593991234567', 'internacional'], ['099 123 4567', 'con espacios'], ['099-123-4567', 'con guiones']]
  .forEach(([c, n], i) => unit(`TEL-OK${i + 1}`, 'telefonoValido', c, 'ACEPTA', `→ ${n}`));
[['123', 'muy corto'], ['0891234567', 'no empieza con 09'], ['09912345', 'incompleto'], ['', 'vacío'], ['abcdefghij', 'letras'], ['+12', 'internacional muy corto']]
  .forEach(([c, n], i) => unit(`TEL-NO${i + 1}`, 'telefonoValido', c, 'RECHAZA', `→ ${n}`));
// Correo
[['ali@gmail.com', 'simple'], ['a.b+c@dominio.ec', 'con punto y +'], ['qa_1@sub.dominio.com.ec', 'subdominios']]
  .forEach(([c, n], i) => unit(`MAIL-OK${i + 1}`, 'correoValido', c, 'ACEPTA', `→ ${n}`));
[['sin-arroba.com', 'sin @'], ['a@b', 'sin dominio de nivel superior'], ['a@b.c', 'TLD de 1 letra'], ['@x.com', 'sin usuario'], ['a b@x.com', 'con espacio'], ['', 'vacío']]
  .forEach(([c, n], i) => unit(`MAIL-NO${i + 1}`, 'correoValido', c, 'RECHAZA', `→ ${n}`));
// Fecha real
[['2026-02-28', 'fecha normal'], ['2024-02-29', 'año bisiesto']].forEach(([c, n], i) => unit(`FECHA-OK${i + 1}`, 'isRealDate', c, 'ACEPTA', `→ ${n}`));
[['2026-02-30', '30 de febrero'], ['2026-02-29', '29 de febrero sin bisiesto'], ['2026-13-01', 'mes 13'], ['hoy', 'texto'], ['2026-1-5', 'formato sin ceros']]
  .forEach(([c, n], i) => unit(`FECHA-NO${i + 1}`, 'isRealDate', c, 'RECHAZA', `→ ${n}`));
// Hora (acepta "10:30 a.m.", "10:30 AM", "10:30:00", "10:30", "1030" → "HH:MM")
const hora = (idn, entrada, esperado, valorEsperado) => caso('UNITARIA', `U-HORA-${idn}`, `parseTime(${JSON.stringify(entrada)}) → ${valorEsperado ?? 'rechazada'}`, esperado, async () => {
  const r = await U('parseTime')(); if (r.omitido) return r;
  try { const v = r.f(entrada); return { decision: v === null ? 'RECHAZA' : 'ACEPTA', detalle: `→ ${JSON.stringify(v)}`, extraOk: valorEsperado === undefined ? true : v === valorEsperado, extraMsg: `se esperaba ${JSON.stringify(valorEsperado)}` }; } catch (e) { return { decision: 'ERROR', detalle: String(e?.message ?? e) }; }
});
hora('1', '09:00', 'ACEPTA', '09:00'); hora('2', '10:30 PM', 'ACEPTA', '22:30'); hora('3', '10:30 a.m.', 'ACEPTA', '10:30'); hora('4', '1030', 'ACEPTA', '10:30'); hora('5', '12:00 am', 'ACEPTA', '00:00');
hora('6', '25:00', 'RECHAZA'); hora('7', '10:75', 'RECHAZA'); hora('8', 'abc', 'RECHAZA'); hora('9', '13:00 pm', 'RECHAZA');
// Identificador de turno (slot) y paginación
const slot = (idn, entrada, esperado, valor) => caso('UNITARIA', `U-SLOT-${idn}`, `parseSlot(${JSON.stringify(entrada)})`, esperado, async () => {
  const r = await U('parseSlot')(); if (r.omitido) return r;
  try { const v = r.f(entrada); return { decision: v ? 'ACEPTA' : 'RECHAZA', detalle: JSON.stringify(v), extraOk: !valor || (v && v.date === valor.date && v.time === valor.time), extraMsg: `se esperaba ${JSON.stringify(valor)}` }; } catch (e) { return { decision: 'ERROR', detalle: String(e?.message ?? e) }; }
});
slot('1', 'slot-20261120-0900', 'ACEPTA', { date: '2026-11-20', time: '09:00' }); slot('2', 'slot-20261231-2359', 'ACEPTA', { date: '2026-12-31', time: '23:59' });
slot('3', 'basura', 'RECHAZA'); slot('4', 'slot-20260230-0900', 'RECHAZA'); slot('5', 'slot-20261120-2575', 'RECHAZA');
caso('UNITARIA', 'U-SLOT-ID', 'slotId("2026-11-20","09:00") ↔ parseSlot (ida y vuelta)', 'ACEPTA', async () => {
  if (!ctx.util?.slotId) return { omitido: ctx.utilError || 'sin slotId' };
  const id = ctx.util.slotId('2026-11-20', '09:00'); const v = ctx.util.parseSlot(id);
  return { decision: v ? 'ACEPTA' : 'RECHAZA', detalle: `${id} → ${JSON.stringify(v)}`, extraOk: id === 'slot-20261120-0900' && v?.date === '2026-11-20' && v?.time === '09:00', extraMsg: 'el identificador no coincide' };
});
const paginacion = (idn, q, esperado, check) => caso('UNITARIA', `U-PAG-${idn}`, `pageQuery(${JSON.stringify(q)})`, esperado, async () => {
  if (!ctx.util?.pageQuery) return { omitido: ctx.utilError || 'sin pageQuery' };
  try { const v = ctx.util.pageQuery(q); return { decision: 'ACEPTA', detalle: JSON.stringify(v), extraOk: !check || check(v), extraMsg: 'valores de paginación incorrectos' }; } catch (e) { return { decision: 'RECHAZA', detalle: String(e?.message ?? e) }; }
});
paginacion('1', { page: '2', limit: '10' }, 'ACEPTA', (v) => v.page === 2 && v.limit === 10 && v.offset === 10);
paginacion('2', {}, 'ACEPTA', (v) => v.page === 1 && v.limit === 10 && v.offset === 0);
paginacion('3', { limit: '0' }, 'RECHAZA'); paginacion('4', { page: '-1' }, 'RECHAZA'); paginacion('5', { limit: '51' }, 'RECHAZA'); paginacion('6', { page: '1.5' }, 'RECHAZA');
caso('UNITARIA', 'U-PAG-META', 'pageMeta(25, página 2 de 10) → 3 páginas', 'ACEPTA', async () => {
  if (!ctx.util?.pageMeta) return { omitido: ctx.utilError || 'sin pageMeta' };
  const m = ctx.util.pageMeta(25, { page: 2, limit: 10, offset: 10 });
  return { decision: 'ACEPTA', detalle: JSON.stringify(m), extraOk: m.total_pages === 3 && m.total_results === 25 && !!m.next_cursor, extraMsg: 'metadatos incorrectos' };
});
caso('UNITARIA', 'U-LIKE', 'escapeLike("50%_off") neutraliza comodines SQL', 'ACEPTA', async () => {
  if (!ctx.util?.escapeLike) return { omitido: ctx.utilError || 'sin escapeLike' };
  const v = ctx.util.escapeLike('50%_off\\');
  return { decision: 'ACEPTA', detalle: v, extraOk: v === '50\\%\\_off\\\\', extraMsg: 'no escapa % _ \\' };
});

// ═════════════════════════ 2) PRUEBAS DE INTEGRACIÓN (API ↔ base de datos, por HTTP) ═════════════════════════
const llamada = (idn, nombre, esperado, estadoEsperado, req, verificar) => caso('INTEGRACION', `I-${idn}`, nombre, esperado, async () => {
  const p = typeof req === 'function' ? await req() : req; if (p?.omitido) return p;
  const r = await http(p.metodo ?? 'GET', p.ruta, p.opts ?? {});
  const extra = verificar ? verificar(r) : null;
  return { decision: r.status === 0 ? 'ERROR' : decisionHttp(r.status), detalle: `HTTP ${r.status || r.error}`, estado: r.status, estadoEsperado, extraOk: extra ? extra.ok : true, extraMsg: extra?.msg };
});
const necesitaAdmin = () => (!ADMIN_EMAIL || !ADMIN_PASSWORD ? { omitido: 'define ADMIN_EMAIL y ADMIN_PASSWORD' } : !ctx.token ? { omitido: 'no se pudo iniciar sesión como administrador' } : null);
const necesitaKey = () => (!API_KEY ? { omitido: 'define API_KEY (X-API-Key de Booking)' } : null);

llamada('01', 'GET /health responde UP', 'ACEPTA', 200, { ruta: '/health' }, (r) => ({ ok: r.json?.status === 'UP', msg: 'status distinto de UP' }));
llamada('02', 'GET /atracciones?limit=2 devuelve página con metadatos', 'ACEPTA', 200, { ruta: '/atracciones?limit=2' }, (r) => ({ ok: Array.isArray(r.json?.data) && r.json.data.length <= 2 && r.json?.metadata?.limit === 2, msg: 'estructura de página incorrecta' }));
llamada('03', 'GET /atracciones?q=quito filtra por texto', 'ACEPTA', 200, { ruta: '/atracciones?q=quito&limit=5' }, (r) => ({ ok: Array.isArray(r.json?.data), msg: 'sin data' }));
llamada('04', 'GET /atracciones?q=zzzxxqq (sin coincidencias) devuelve lista vacía', 'ACEPTA', 200, { ruta: '/atracciones?q=zzzxxqq&limit=5' }, (r) => ({ ok: r.json?.metadata?.total_results === 0, msg: 'debería haber 0 resultados' }));
llamada('05', 'GET /atracciones/{id} de una atracción existente', 'ACEPTA', 200, async () => { const a = await primeraAtraccion(); return a ? { ruta: `/atracciones/${a.id}` } : { omitido: 'el catálogo está vacío o no responde' }; }, (r) => ({ ok: !!r.json?.id && !!r.json?.name, msg: 'sin id/name' }));
llamada('06', 'GET /atracciones/{id}/disponibilidad con fecha futura', 'ACEPTA', 200, async () => { const a = await primeraAtraccion(); return a ? { ruta: `/atracciones/${a.id}/disponibilidad?date=${fechaMas(15)}` } : { omitido: 'sin atracciones' }; }, (r) => ({ ok: Array.isArray(r.json?.time_slots), msg: 'sin time_slots' }));
llamada('07', 'Disponibilidad de una fecha pasada (válida) responde sin turnos', 'ACEPTA', 200, async () => { const a = await primeraAtraccion(); return a ? { ruta: `/atracciones/${a.id}/disponibilidad?date=2020-01-01` } : { omitido: 'sin atracciones' }; }, (r) => ({ ok: r.json?.time_slots?.length === 0, msg: 'una fecha pasada no debería tener turnos' }));
llamada('08', 'La documentación de la API está publicada (/api/docs)', 'ACEPTA', 200, { ruta: `${new URL(API).origin}/api/docs/`, opts: {} });
llamada('09', 'GET /atracciones/NOEXISTE999 → no encontrada', 'RECHAZA', 404, { ruta: '/atracciones/NOEXISTE999' });
llamada('10', 'GET /atracciones?limit=0 → solicitud inválida', 'RECHAZA', 400, { ruta: '/atracciones?limit=0' });
llamada('11', 'GET /atracciones?page=-1 → solicitud inválida', 'RECHAZA', 400, { ruta: '/atracciones?page=-1' });
llamada('12', 'Disponibilidad con fecha inexistente (no-es-fecha) → 400', 'RECHAZA', 400, async () => { const a = await primeraAtraccion(); return a ? { ruta: `/atracciones/${a.id}/disponibilidad?date=no-es-fecha` } : { omitido: 'sin atracciones' }; });
llamada('13', 'Disponibilidad sin el parámetro date → 400', 'RECHAZA', 400, async () => { const a = await primeraAtraccion(); return a ? { ruta: `/atracciones/${a.id}/disponibilidad` } : { omitido: 'sin atracciones' }; });
llamada('14', 'GET /admin/reservas sin credenciales → 401', 'RECHAZA', 401, { ruta: '/admin/reservas' });
llamada('15', 'GET /admin/personas sin credenciales → 401', 'RECHAZA', 401, { ruta: '/admin/personas' });
llamada('16', 'GET /admin/webhooks/suscripciones sin credenciales → 401', 'RECHAZA', 401, { ruta: '/admin/webhooks/suscripciones' });
llamada('17', 'POST /atracciones/reservas sin credenciales → 401', 'RECHAZA', 401, { metodo: 'POST', ruta: '/atracciones/reservas', opts: { body: {} } });
llamada('18', 'POST /auth/login con credenciales falsas → 401', 'RECHAZA', 401, { metodo: 'POST', ruta: '/auth/login', opts: { body: { email: falso(), password: 'incorrecta123' } } });
llamada('19', 'POST /auth/login sin datos → 400', 'RECHAZA', 400, { metodo: 'POST', ruta: '/auth/login', opts: { body: {} } });
llamada('20', 'POST /auth/register con correo y clave inválidos → 400 (no crea cuenta)', 'RECHAZA', 400, { metodo: 'POST', ruta: '/auth/register', opts: { body: { nombre: 'QA', apellido: 'QA', email: 'no-es-correo', password: 'abc' } } });
llamada('21', 'Con clave de socio: reserva sin datos del cliente → rechazada (no crea nada)', 'RECHAZA', null, async () => necesitaKey() ?? { metodo: 'POST', ruta: '/atracciones/reservas', opts: { key: API_KEY, headers: { 'Idempotency-Key': uuid() }, body: { attraction_id: 'x' } } });
llamada('22', 'Con clave de socio: consultar una reserva inexistente → 404', 'RECHAZA', 404, async () => necesitaKey() ?? { ruta: '/atracciones/reservas/999999999', opts: { key: API_KEY } });
llamada('23', 'Con clave de socio: reserva con cédula inválida → rechazada (no crea nada)', 'RECHAZA', null, async () => {
  const k = necesitaKey(); if (k) return k;
  const h = await buscarTurno(2); if (!h) return { omitido: 'no hay ningún turno con cupo en las primeras 10 atracciones (próximos 60 días)' };
  const a = h.a; const t = h.t;
  return { metodo: 'POST', ruta: '/atracciones/reservas', opts: { key: API_KEY, headers: { 'Idempotency-Key': uuid() }, body: cuerpoReserva(a.id, t, 1, { document_id: '1700000010' }) } };
});
llamada('24', 'Administrador: login y GET /admin/reservas responde 200', 'ACEPTA', 200, async () => necesitaAdmin() ?? { ruta: '/admin/reservas?limit=1', opts: { token: ctx.token } }, (r) => ({ ok: Array.isArray(r.json?.data), msg: 'sin data' }));
llamada('25', 'Administrador: GET /admin/personas (usuarios) responde 200', 'ACEPTA', 200, async () => necesitaAdmin() ?? { ruta: '/admin/personas?limit=1', opts: { token: ctx.token } }, (r) => ({ ok: Array.isArray(r.json?.data), msg: 'sin data' }));
llamada('26', 'Administrador: GET /admin/webhooks/suscripciones responde 200', 'ACEPTA', 200, async () => necesitaAdmin() ?? { ruta: '/admin/webhooks/suscripciones', opts: { token: ctx.token } }, (r) => ({ ok: Array.isArray(r.json?.data), msg: 'sin data' }));
llamada('27', 'Administrador: GET /admin/webhooks/entregas responde 200 con resumen', 'ACEPTA', 200, async () => necesitaAdmin() ?? { ruta: '/admin/webhooks/entregas?limit=1', opts: { token: ctx.token } }, (r) => ({ ok: !!r.json?.resumen, msg: 'sin resumen' }));
caso('INTEGRACION', 'I-28', 'Administrador: crear webhook con URL interna (SSRF 169.254.x) → rechazado', 'RECHAZA', async () => {
  if (!ESCRITURA) return { omitido: 'usa --escritura (si el servidor lo aceptara por error, la prueba lo elimina)' };
  const a = necesitaAdmin(); if (a) return a;
  const r = await http('POST', '/admin/webhooks/suscripciones', { token: ctx.token, body: { operador_id: 1, url: 'http://169.254.169.254/latest' } });
  if (r.status >= 200 && r.status < 300 && r.json?.id) await http('DELETE', `/admin/webhooks/suscripciones/${r.json.id}`, { token: ctx.token }); // limpieza
  return { decision: r.status === 0 ? 'ERROR' : decisionHttp(r.status), detalle: `HTTP ${r.status || r.error}`, estado: r.status, estadoEsperado: 400 };
});

// ═════════════════════════ 3) PRUEBAS E2E (flujos completos) ═════════════════════════
let _atr = null; let _atrIntentado = false;
async function primeraAtraccion() {
  if (_atr || _atrIntentado) return _atr;
  const r = await http('GET', '/atracciones?limit=10');
  if (r.status === 200 && r.json?.data?.length) _atr = r.json.data.find((a) => a.id) ?? null; else _atrIntentado = !!r.status && r.status < 500;
  return _atr;
}
/** Busca un turno con al menos `minimo` cupos: recorre hasta 10 atracciones y fechas de 2 a 60 días (el stock real no siempre está en la primera). */
async function buscarTurno(minimo) {
  const lista = await http('GET', '/atracciones?limit=20', { key: API_KEY || undefined });
  for (const a of (lista.json?.data ?? []).filter((x) => x.id).slice(0, 10)) {
    for (const d of [2, 5, 10, 15, 20, 30, 45, 60]) {
      const f = fechaMas(d); const r = await http('GET', `/atracciones/${a.id}/disponibilidad?date=${f}`, { key: API_KEY || undefined });
      const t = (r.json?.time_slots ?? []).find((x) => x.available_slots >= minimo);
      if (t) return { a, t: { fecha: f, ...t } };
    }
  }
  return null;
}
const cuerpoReserva = (id, t, adultos, cliente = {}) => ({
  attraction_id: id, slot_id: t.slot_id, date: t.fecha, time: String(t.time_24h ?? t.time).slice(0, 5), adult_count: adultos, child_count: 0,
  customer: { ...QA, ...cliente }, payment_method: { method: 'CREDIT_CARD' },
});

const e2e = (idn, nombre, esperado, run) => caso('E2E', `E-${idn}`, nombre, esperado, run);
const flujoConsulta = (n, indice) => e2e(`FLUJO${n}`, `Flujo completo de consulta #${n}: catálogo → detalle → disponibilidad (coherentes)`, 'ACEPTA', async () => {
  const lista = await http('GET', '/atracciones?limit=10'); if (lista.status !== 200) return { decision: decisionHttp(lista.status || 500), detalle: `catálogo HTTP ${lista.status || lista.error}` };
  const a = lista.json?.data?.[indice]; if (!a) return { omitido: `el catálogo tiene menos de ${indice + 1} atracciones` };
  const det = await http('GET', `/atracciones/${a.id}`); if (det.status !== 200) return { decision: decisionHttp(det.status || 500), detalle: `detalle HTTP ${det.status || det.error}` };
  const disp = await http('GET', `/atracciones/${a.id}/disponibilidad?date=${fechaMas(20 + indice)}`); if (disp.status !== 200) return { decision: decisionHttp(disp.status || 500), detalle: `disponibilidad HTTP ${disp.status || disp.error}` };
  const coherente = det.json?.id === a.id && det.json?.name === a.name && det.json?.price?.adult === a.price?.adult && Array.isArray(disp.json?.time_slots)
    && disp.json.time_slots.every((t) => t.available_slots >= 0 && t.available_slots <= t.total_slots);
  return { decision: 'ACEPTA', detalle: `${a.name}: ${disp.json.time_slots.length} turno(s)`, extraOk: coherente, extraMsg: 'datos del catálogo, detalle y cupos no son coherentes' };
});
flujoConsulta(1, 0); flujoConsulta(2, 1); flujoConsulta(3, 2);
e2e('FLUJO-NOEXISTE', 'Flujo con atracción inexistente: el detalle y la disponibilidad se rechazan', 'RECHAZA', async () => {
  const det = await http('GET', '/atracciones/NOEXISTE999'); const disp = await http('GET', `/atracciones/NOEXISTE999/disponibilidad?date=${fechaMas(20)}`);
  const d = decisionHttp(det.status || 500); return { decision: d === 'RECHAZA' && decisionHttp(disp.status || 500) === 'RECHAZA' ? 'RECHAZA' : d === 'ACEPTA' ? 'ACEPTA' : 'ERROR', detalle: `detalle ${det.status || det.error} · disponibilidad ${disp.status || disp.error}` };
});
e2e('FRONT-HTML', 'La web publicada responde con la aplicación React (index.html con #root)', 'ACEPTA', async () => {
  const r = await http('GET', `${FRONT}/`, { headers: { Accept: 'text/html' } });
  return { decision: r.status === 0 ? 'ERROR' : decisionHttp(r.status), detalle: `HTTP ${r.status || r.error}`, extraOk: /id=["']root["']/.test(r.texto), extraMsg: 'no se encontró <div id="root">' };
});
e2e('FRONT-JS', 'El script principal de la web se descarga correctamente', 'ACEPTA', async () => {
  const h = await http('GET', `${FRONT}/`, { headers: { Accept: 'text/html' } }); const m = /<script[^>]+src=["']([^"']+)["']/.exec(h.texto);
  if (!m) return { decision: h.status === 0 ? 'ERROR' : 'RECHAZA', detalle: 'index.html no referencia ningún script' };
  const r = await http('GET', new URL(m[1], `${FRONT}/`).href, { headers: { Accept: '*/*' } });
  return { decision: r.status === 0 ? 'ERROR' : decisionHttp(r.status), detalle: `${m[1]} → HTTP ${r.status || r.error}`, extraOk: r.texto.length > 1000, extraMsg: 'el script está vacío' };
});
e2e('FRONT-ASSET-NO', 'Un archivo estático inexistente no se sirve como si existiera', 'RECHAZA', async () => {
  const r = await http('GET', `${FRONT}/assets/no-existe-${Date.now()}.js`, { headers: { Accept: '*/*' } });
  const esHtml = /<!doctype html/i.test(r.texto ?? '');
  return { decision: r.status === 0 ? 'ERROR' : (r.status >= 200 && r.status < 300 && !esHtml ? 'ACEPTA' : r.status >= 400 || esHtml ? 'RECHAZA' : decisionHttp(r.status)), detalle: `HTTP ${r.status || r.error}` };
});
e2e('ADMIN-SIN-SESION', 'Recorrido sin sesión: el panel de administración no entrega datos', 'RECHAZA', async () => {
  const [a, b, c] = await Promise.all(['/admin/reservas', '/admin/personas', '/admin/webhooks/suscripciones'].map((p) => http('GET', p)));
  const todos = [a, b, c].map((x) => x.status);
  return { decision: todos.every((s) => s === 401 || s === 403) ? 'RECHAZA' : todos.some((s) => s >= 200 && s < 300) ? 'ACEPTA' : 'ERROR', detalle: `estados ${todos.join('/')}` };
});
// Flujo con escritura: crea UNA reserva de prueba y la cancela (restituye el cupo). Solo con --escritura y API_KEY.
e2e('RESERVA-CANCELA', 'Reserva de punta a punta: reservar → idempotencia → consultar → cupo baja → cancelar → cupo se restituye', 'ACEPTA', async () => {
  if (!ESCRITURA) return { omitido: 'usa --escritura (crea y cancela una reserva de prueba)' };
  const k = necesitaKey(); if (k) return k;
  const h = await buscarTurno(2); if (!h) return { omitido: 'no hay ningún turno con al menos 2 cupos en las primeras 10 atracciones (próximos 60 días)' };
  const a = h.a; const t = h.t;
  const cupos = async () => (await http('GET', `/atracciones/${a.id}/disponibilidad?date=${t.fecha}`, { key: API_KEY })).json?.time_slots?.find((x) => x.slot_id === t.slot_id)?.available_slots;
  const antes = await cupos(); const idem = uuid(); const body = cuerpoReserva(a.id, t, 1);
  const r1 = await http('POST', '/atracciones/reservas', { key: API_KEY, headers: { 'Idempotency-Key': idem }, body });
  if (r1.status < 200 || r1.status >= 300) return { decision: decisionHttp(r1.status || 500), detalle: `crear reserva → HTTP ${r1.status || r1.error}` };
  const id = r1.json?.reservation_id; let limpio = false;
  try {
    const r2 = await http('POST', '/atracciones/reservas', { key: API_KEY, headers: { 'Idempotency-Key': idem }, body });
    const g = await http('GET', `/atracciones/reservas/${id}`, { key: API_KEY });
    const durante = await cupos();
    const c = await http('POST', `/atracciones/reservas/${id}/cancel`, { key: API_KEY, body: { solicitante: 'BOOKING', reason: 'prueba automatizada' } });
    const c2 = await http('POST', `/atracciones/reservas/${id}/cancel`, { key: API_KEY, body: { solicitante: 'BOOKING', reason: 'prueba automatizada' } });
    const despues = await cupos(); limpio = c.status === 200;
    const pasos = { idempotencia: r2.json?.reservation_id === id, consulta: g.status === 200 && g.json?.status === 'CONFIRMED', cupoBaja: durante === antes - 1, cancela: c.status === 200, cancelIdempotente: c2.status === 200, cupoVuelve: despues === antes };
    const mal = Object.entries(pasos).filter(([, v]) => !v).map(([n]) => n);
    return { decision: 'ACEPTA', detalle: `reserva ${r1.json?.reservation_code ?? id}; cupos ${antes}→${durante}→${despues}`, extraOk: !mal.length, extraMsg: `fallaron: ${mal.join(', ')}` };
  } finally { if (!limpio && id) await http('POST', `/atracciones/reservas/${id}/cancel`, { key: API_KEY, body: { solicitante: 'BOOKING', reason: 'limpieza de prueba' } }); }
});
e2e('RESERVA-EXCESO', 'Reservar más personas que los cupos disponibles se rechaza y no crea reserva', 'RECHAZA', async () => {
  if (!ESCRITURA) return { omitido: 'usa --escritura' };
  const k = necesitaKey(); if (k) return k;
  const h = await buscarTurno(1); if (!h) return { omitido: 'no hay ningún turno con cupo en las primeras 10 atracciones (próximos 60 días)' };
  const a = h.a; const t = h.t;
  const r = await http('POST', '/atracciones/reservas', { key: API_KEY, headers: { 'Idempotency-Key': uuid() }, body: cuerpoReserva(a.id, t, t.available_slots + 5) });
  if (r.status >= 200 && r.status < 300 && r.json?.reservation_id) await http('POST', `/atracciones/reservas/${r.json.reservation_id}/cancel`, { key: API_KEY, body: { solicitante: 'BOOKING', reason: 'limpieza de prueba' } });
  return { decision: r.status === 0 ? 'ERROR' : decisionHttp(r.status), detalle: `HTTP ${r.status || r.error}` };
});

// ── E2E de interfaz (Playwright, opcional) ──
const ui = (idn, nombre, esperado, fn) => e2e(`UI-${idn}`, `[navegador] ${nombre}`, esperado, async () => {
  if (SIN_UI) return { omitido: 'desactivado con --sin-ui' };
  if (!ctx.navegador) return { omitido: ctx.pwError };
  const contexto = await ctx.navegador.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-EC' }); const pagina = await contexto.newPage(); pagina.setDefaultTimeout(15000);
  try { return await fn(pagina, contexto); } catch (e) { return { decision: 'ERROR', detalle: String(e?.message ?? e).split('\n')[0] }; } finally { await contexto.close(); }
});
const ir = (p, ruta) => p.goto(`${FRONT}/#${ruta}`, { waitUntil: 'domcontentloaded' });
ui('HOME', 'La página principal muestra tarjetas del catálogo', 'ACEPTA', async (p) => { await ir(p, '/'); await p.waitForSelector('article.tarjeta'); const n = await p.locator('article.tarjeta').count(); return { decision: n > 0 ? 'ACEPTA' : 'RECHAZA', detalle: `${n} tarjeta(s)` }; });
ui('DETALLE', 'Al abrir una tarjeta se muestra el detalle con su título', 'ACEPTA', async (p) => { await ir(p, '/'); await p.waitForSelector('article.tarjeta'); await p.locator('article.tarjeta a').first().click(); await p.waitForSelector('h1'); const t = (await p.locator('h1').first().textContent())?.trim(); return { decision: t && /#\/atraccion\//.test(p.url()) ? 'ACEPTA' : 'RECHAZA', detalle: t }; });
ui('MOVIL', 'En un móvil (390 px) la página principal no se desborda horizontalmente', 'ACEPTA', async (p) => { await p.setViewportSize({ width: 390, height: 844 }); await ir(p, '/'); await p.waitForSelector('article.tarjeta'); const [ancho, vp] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); return { decision: ancho <= vp + 1 ? 'ACEPTA' : 'RECHAZA', detalle: `ancho ${ancho} / pantalla ${vp}` }; });
ui('BUSCA-VACIO', 'Buscar un texto sin coincidencias no muestra tarjetas', 'RECHAZA', async (p) => { await ir(p, '/'); await p.waitForSelector('article.tarjeta'); await p.fill('input[type=search]', 'zzzxxqqnoexiste'); await p.waitForTimeout(1500); const n = await p.locator('article.tarjeta').count(); return { decision: n === 0 ? 'RECHAZA' : 'ACEPTA', detalle: `${n} tarjeta(s)` }; });
ui('LOGIN-MALO', 'Un login con credenciales falsas no inicia sesión y muestra error', 'RECHAZA', async (p) => { await ir(p, '/login'); await p.fill('input[type=email]', falso()); await p.fill('input[type=password]', 'incorrecta123'); await p.click('form button'); await p.waitForTimeout(2000); const sesion = await p.evaluate(() => sessionStorage.getItem('atr_sesion')); return { decision: sesion ? 'ACEPTA' : 'RECHAZA', detalle: /#\/login/.test(p.url()) ? 'se queda en /login' : p.url() }; });
ui('ADMIN-REDIR', 'Entrar a /admin sin sesión redirige al login de administración', 'RECHAZA', async (p) => { await ir(p, '/admin'); await p.waitForTimeout(1500); return { decision: /#\/login/.test(p.url()) ? 'RECHAZA' : 'ACEPTA', detalle: p.url().split('#')[1] }; });
ui('RUTA-NO', 'Una ruta inexistente muestra "Página no encontrada"', 'RECHAZA', async (p) => { await ir(p, '/ruta-que-no-existe'); await p.waitForTimeout(800); const txt = await p.locator('body').innerText(); return { decision: /no encontrada/i.test(txt) ? 'RECHAZA' : 'ACEPTA', detalle: 'mensaje de ruta inexistente' }; });
const loginAdminUI = async (p) => { await ir(p, '/login?admin=1'); await p.fill('input[type=email]', ADMIN_EMAIL); await p.fill('input[type=password]', ADMIN_PASSWORD); await p.click('form button'); await p.waitForFunction(() => !!sessionStorage.getItem('atr_sesion'), null, { timeout: 15000 }); };
ui('ADMIN-PANEL', 'Administrador: inicia sesión y ve el menú de administración sin "Mis reservas"', 'ACEPTA', async (p) => {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return { omitido: 'define ADMIN_EMAIL y ADMIN_PASSWORD' };
  await loginAdminUI(p); await p.waitForSelector('header nav a'); const menu = await p.$$eval('header nav a', (a) => a.map((x) => x.textContent.trim()));
  return { decision: 'ACEPTA', detalle: menu.join(' · '), extraOk: menu.includes('Usuarios') && menu.includes('Webhooks') && !menu.includes('Mis reservas'), extraMsg: 'el menú no es el esperado' };
});
ui('ADMIN-RESERVAS', 'Administrador: Reservas y check-in carga y se actualiza solo', 'ACEPTA', async (p) => {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return { omitido: 'define ADMIN_EMAIL y ADMIN_PASSWORD' };
  await loginAdminUI(p); await ir(p, '/admin/reservas'); await p.waitForSelector('h1'); let n = 0; p.on('request', (r) => { if (r.url().includes('/admin/reservas')) n++; });
  await p.waitForSelector('.en-vivo', { timeout: 15000 }); await p.waitForTimeout(9500);
  return { decision: 'ACEPTA', detalle: `${n} consulta(s) automática(s) en 9,5 s`, extraOk: n >= 1, extraMsg: 'la página no se refrescó sola' };
});

// ───────────────────────────── Estadística: Kappa de Cohen ─────────────────────────────
const CATS = ['ACEPTA', 'RECHAZA', 'ERROR'];
/** Matriz de confusión K×K entre dos clasificadores (filas: A = esperado/ronda 1; columnas: B = observado/ronda 2). */
function matriz(pares) { const m = {}; CATS.forEach((a) => { m[a] = {}; CATS.forEach((b) => { m[a][b] = 0; }); }); pares.forEach(([a, b]) => { m[a][b]++; }); return m; }
function kappa(pares) {
  const n = pares.length; if (!n) return { n: 0, k: null, nota: 'sin casos' };
  const m = matriz(pares); const fila = {}; const col = {}; let acierto = 0;
  CATS.forEach((c) => { fila[c] = CATS.reduce((s, d) => s + m[c][d], 0); col[c] = CATS.reduce((s, d) => s + m[d][c], 0); acierto += m[c][c]; });
  const po = acierto / n; const pe = CATS.reduce((s, c) => s + (fila[c] / n) * (col[c] / n), 0);
  const usadas = CATS.filter((c) => fila[c] > 0 || col[c] > 0).length;
  if (1 - pe < 1e-12) return { n, po, pe, k: po === 1 ? 1 : null, m, nota: usadas < 2 ? 'Una sola categoría presente: κ no está definido (0/0); se reporta 1 si el acuerdo es total.' : 'κ no definido', ic: null, interp: po === 1 ? 'acuerdo total' : 'no definido' };
  const k = (po - pe) / (1 - pe); const ee = Math.sqrt((po * (1 - po)) / (n * (1 - pe) ** 2)); // error estándar aproximado
  return { n, po, pe, k, m, ee, ic: [Math.max(-1, k - 1.96 * ee), Math.min(1, k + 1.96 * ee)], interp: interpreta(k), nota: '' };
}
function interpreta(k) { return k < 0 ? 'sin acuerdo (peor que el azar)' : k <= 0.2 ? 'leve' : k <= 0.4 ? 'aceptable' : k <= 0.6 ? 'moderado' : k <= 0.8 ? 'sustancial' : 'casi perfecto'; }
const f3 = (x) => (x === null || x === undefined ? 'n/d' : x.toFixed(3).replace('.', ','));
const pct = (x) => (x === null || x === undefined ? 'n/d' : `${(x * 100).toFixed(1).replace('.', ',')} %`);

// ───────────────────────────── Preparación del entorno ─────────────────────────────
async function prepararUnitarias() {
  const f = path.join(DIST, 'common', 'util.js');
  if (!fs.existsSync(f)) { ctx.utilError = `no existe ${f} (compila el backend una vez o usa --dist)`; return; }
  try { ctx.util = await import(pathToFileURL(f).href); } catch (e) { ctx.utilError = `no se pudo cargar util.js: ${String(e?.message ?? e).split('\n')[0]}`; }
}
async function prepararNavegador() {
  if (SIN_UI) { ctx.pwError = 'desactivado con --sin-ui'; return; }
  const bases = [AQUI, path.join(AQUI, '..', 'frontend'), path.join(AQUI, '..', 'backend'), path.join(AQUI, '..'), process.cwd(), process.env.USERPROFILE || process.env.HOME || AQUI];
  let lib = null;
  for (const b of bases) { try { const req = createRequire(path.join(path.resolve(b), 'x.js')); lib = req('playwright'); break; } catch { /* siguiente */ } }
  if (!lib) { ctx.pwError = 'Playwright no está instalado (opcional): cd pruebas && npm init -y && npm i playwright && npx playwright install chromium'; return; }
  try { ctx.navegador = await lib.chromium.launch(); } catch (e) { ctx.pwError = `Playwright no pudo abrir Chromium: ${String(e?.message ?? e).split('\n')[0]} (ejecuta: npx playwright install chromium)`; }
}
async function prepararAdmin() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return;
  const r = await http('POST', '/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  ctx.token = r.json?.access_token ?? '';
}

// ───────────────────────────── Ejecución ─────────────────────────────
async function ejecutarRonda(lista, mostrar) {
  const res = [];
  for (const c of lista) {
    let r; const ini = Date.now();
    try { r = await c.run(); } catch (e) { r = { decision: 'ERROR', detalle: String(e?.message ?? e).split('\n')[0] }; }
    const base = { id: c.id, nivel: c.nivel, nombre: c.nombre, esperado: c.esperado, ms: Date.now() - ini };
    if (r?.omitido) { res.push({ ...base, omitido: r.omitido }); if (mostrar) console.log(`  ○ ${c.id.padEnd(22)} omitida · ${r.omitido}`); continue; }
    const decisionOk = r.decision === c.esperado; const estadoOk = r.estadoEsperado ? r.estado === r.estadoEsperado : true; const extraOk = r.extraOk !== false;
    const ok = decisionOk && estadoOk && extraOk;
    const motivo = !decisionOk ? `se esperaba ${c.esperado} y el sistema hizo ${r.decision}` : !estadoOk ? `se esperaba HTTP ${r.estadoEsperado} y llegó ${r.estado}` : !extraOk ? (r.extraMsg ?? 'verificación adicional fallida') : '';
    res.push({ ...base, observado: r.decision, ok, detalle: r.detalle ?? '', motivo });
    if (mostrar) console.log(`  ${ok ? '✔' : '✘'} ${c.id.padEnd(22)} ${c.nombre.slice(0, 92)}${ok ? '' : `\n      ↳ ${motivo}${r.detalle ? ` · ${r.detalle}` : ''}`}`);
  }
  return res;
}

const salir = async (codigo) => { try { await ctx.navegador?.close(); } catch { /* nada */ } process.exit(codigo); };

(async () => {
  const t0 = Date.now();
  console.log('═'.repeat(78)); console.log(' PRUEBAS AUTOMATIZADAS · Atracciones Ecuador · unitarias + integración + E2E + Kappa'); console.log('═'.repeat(78));
  console.log(` API:        ${API}\n Web:        ${FRONT}\n Backend:    ${DIST}\n Rondas:     ${RONDAS}   · Escritura: ${ESCRITURA ? 'SÍ (crea y cancela 1 reserva de prueba)' : 'no (solo lectura)'}\n Admin:      ${ADMIN_EMAIL && ADMIN_PASSWORD ? 'credenciales recibidas' : 'sin credenciales (se omiten sus pruebas)'}   · Clave de socio: ${API_KEY ? 'recibida' : 'no'}\n Hora (Ecuador): ${enEcuador()}\n`);
  // El servidor de Azure puede estar "dormido": se despierta antes de medir.
  let vivo = false; for (let i = 0; i < 4 && !vivo; i++) { const r = await http('GET', '/health'); vivo = r.status === 200; if (!vivo) { console.log(` · esperando a la API (${r.status || r.error})…`); await dormir(5000); } }
  if (!vivo) { console.error(`\n✘ La API no responde en ${API}. Revisa la dirección (--api) o que el servidor esté encendido.`); await salir(2); }
  await prepararUnitarias(); await prepararNavegador(); await prepararAdmin();
  if (ADMIN_EMAIL && ADMIN_PASSWORD && !ctx.token) console.log(' ⚠ No se pudo iniciar sesión como administrador: se omitirán esas pruebas.\n');

  const rondas = [];
  for (let n = 1; n <= RONDAS; n++) {
    console.log(`\n────────── RONDA ${n} de ${RONDAS} ──────────`);
    const res = [];
    for (const nivel of Object.keys(NIVELES)) {
      const delNivel = CASOS.filter((c) => c.nivel === nivel);
      if (n === 1) console.log(`\n▶ ${NIVELES[nivel]} (${delNivel.length} casos)`);
      res.push(...await ejecutarRonda(delNivel, n === 1));
    }
    if (n < RONDAS) { console.log(' (pausa de 20 s para no superar el límite de peticiones del servidor)'); await dormir(20000); }
    if (n > 1) { const ok = res.filter((r) => !r.omitido && r.ok).length; const tot = res.filter((r) => !r.omitido).length; console.log(` ronda ${n}: ${ok}/${tot} aprobadas`); }
    rondas.push(res);
  }
  try { await ctx.navegador?.close(); } catch { /* nada */ }

  // ── Estadística por nivel y global ──
  const r1 = rondas[0]; const resumen = {};
  for (const nivel of [...Object.keys(NIVELES), 'GLOBAL']) {
    const casos = r1.filter((r) => nivel === 'GLOBAL' || r.nivel === nivel);
    const ejecutados = casos.filter((r) => !r.omitido); const omitidos = casos.length - ejecutados.length;
    const pares = ejecutados.map((r) => [r.esperado, r.observado]);
    const idsEj = new Set(ejecutados.map((r) => r.id));
    // repetibilidad: decisiones observadas de ronda 1 vs ronda 2 (mismos casos ejecutados en ambas)
    const parRep = []; for (let n = 1; n < rondas.length; n++) rondas[n].forEach((r, i) => { const a = r1[i]; if (!r.omitido && !a.omitido && idsEj.has(a.id) && (nivel === 'GLOBAL' || a.nivel === nivel)) parRep.push([a.observado, r.observado]); });
    resumen[nivel] = { total: casos.length, ejecutados: ejecutados.length, omitidos, aprobados: ejecutados.filter((r) => r.ok).length, fallidos: ejecutados.filter((r) => !r.ok), kappa: kappa(pares), repetibilidad: kappa(parRep), pares: pares.length };
  }

  // ── Consola ──
  console.log('\n' + '═'.repeat(78)); console.log(' RESULTADOS (ronda 1)  ·  κ = acuerdo entre la decisión ESPERADA y la OBSERVADA'); console.log('═'.repeat(78));
  for (const [nivel, s] of Object.entries(resumen)) {
    const titulo = nivel === 'GLOBAL' ? 'TOTAL' : NIVELES[nivel];
    console.log(`\n ${titulo}\n   casos: ${s.total}  ejecutados: ${s.ejecutados}  omitidos: ${s.omitidos}  aprobados: ${s.aprobados}  fallidos: ${s.fallidos.length}`);
    const k = s.kappa; console.log(`   κ (esperado vs observado) = ${f3(k.k)}  [${k.ic ? `IC95 % ${f3(k.ic[0])} a ${f3(k.ic[1])}` : 'IC n/d'}]  ·  po = ${pct(k.po)}  pe = ${pct(k.pe)}  ·  acuerdo: ${k.interp ?? 'n/d'}${k.nota ? `\n   ⚠ ${k.nota}` : ''}`);
    const rp = s.repetibilidad; console.log(`   κ repetibilidad (ronda 1 vs ronda ${RONDAS}) = ${f3(rp.k)}  ·  concordancia ${pct(rp.po)}  ·  ${rp.interp ?? 'n/d'}${rp.nota ? ` (${rp.nota})` : ''}`);
  }
  const g = resumen.GLOBAL;
  if (g.fallidos.length) { console.log('\n FALLOS DETECTADOS:'); g.fallidos.forEach((r) => console.log(`   ✘ ${r.id}: ${r.nombre}\n       ${r.motivo}${r.detalle ? ` · ${r.detalle}` : ''}`)); }
  const omit = r1.filter((r) => r.omitido); if (omit.length) { console.log('\n OMITIDAS (no cuentan en el κ):'); const por = {}; omit.forEach((r) => { (por[r.omitido] ||= []).push(r.id); }); Object.entries(por).forEach(([m, ids]) => console.log(`   ○ ${ids.length} caso(s) · ${m}`)); }

  // ── Informe en archivos ──
  const sello = enEcuador().replace(/[-: ]/g, '').replace(/^(\d{8})(\d{6})$/, '$1-$2'); const dir = path.join(AQUI, 'resultados'); fs.mkdirSync(dir, { recursive: true });
  const md = informe(resumen, rondas, Date.now() - t0); const base = path.join(dir, `informe-${sello}`);
  fs.writeFileSync(`${base}.md`, md, 'utf8');
  fs.writeFileSync(`${base}.json`, JSON.stringify({ generado_ecuador: enEcuador(), api: API, web: FRONT, rondas: RONDAS, escritura: ESCRITURA, resumen: Object.fromEntries(Object.entries(resumen).map(([n, s]) => [n, { total: s.total, ejecutados: s.ejecutados, omitidos: s.omitidos, aprobados: s.aprobados, kappa: { ...s.kappa }, repetibilidad: { ...s.repetibilidad } }])), casos: rondas }, null, 2), 'utf8');
  console.log(`\n Informe guardado en:\n   ${base}.md\n   ${base}.json\n Duración: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await salir(g.fallidos.length ? 1 : 0);
})().catch(async (e) => { console.error('\n✘ Error inesperado en el script de pruebas:', e); await salir(3); });

// ───────────────────────────── Informe Markdown ─────────────────────────────
function informe(resumen, rondas, ms) {
  const L = []; const g = resumen.GLOBAL;
  L.push('# Informe de pruebas automatizadas · Atracciones Ecuador', '');
  L.push(`- **Generado (hora de Ecuador, UTC-5):** ${enEcuador()}`, `- **API probada:** ${API}`, `- **Web probada:** ${FRONT}`, `- **Rondas:** ${RONDAS} · **Pruebas con escritura:** ${ESCRITURA ? 'sí (reserva de prueba creada y cancelada)' : 'no (solo lectura)'}`, `- **Duración:** ${(ms / 1000).toFixed(1)} s`, '');
  L.push('## Método', '', 'Cada caso de prueba tiene una **decisión esperada** según la especificación (ACEPTA, RECHAZA) y una **decisión observada** en el sistema (ACEPTA, RECHAZA o ERROR si hubo caída o 5xx). Ambas clasificaciones se comparan con el **coeficiente κ de Cohen**:', '', '```', 'κ = (po − pe) / (1 − pe)', 'po = concordancia observada = casos con la misma decisión / total', 'pe = concordancia esperada por azar = Σ (marginal esperado_i × marginal observado_i)', 'IC 95 % ≈ κ ± 1,96 · √( po(1−po) / (n(1−pe)²) )   (aproximación)', '```', '', 'Además se calcula la **repetibilidad**: κ entre las decisiones de la ronda 1 y las de la ronda siguiente. Un valor menor que 1 indica resultados inestables.', '', 'Escala de Landis y Koch (1977): < 0 sin acuerdo · 0–0,20 leve · 0,21–0,40 aceptable · 0,41–0,60 moderado · 0,61–0,80 sustancial · 0,81–1,00 casi perfecto.', '');
  L.push('## Resumen', '', '| Nivel | Casos ejecutados | Aprobados | po | pe | κ | IC 95 % | Interpretación | κ repetibilidad |', '|---|---:|---:|---:|---:|---:|---|---|---:|');
  for (const [n, s] of Object.entries(resumen)) { const k = s.kappa; L.push(`| ${n === 'GLOBAL' ? '**Total**' : NIVELES[n]} | ${s.ejecutados} (omitidos ${s.omitidos}) | ${s.aprobados} | ${pct(k.po)} | ${pct(k.pe)} | **${f3(k.k)}** | ${k.ic ? `${f3(k.ic[0])} a ${f3(k.ic[1])}` : 'n/d'} | ${k.interp ?? 'n/d'} | ${f3(s.repetibilidad.k)} |`); }
  L.push('', 'Nota: "aprobado" exige además que el código HTTP y los valores devueltos sean los esperados; κ mide solo la concordancia de la decisión (acepta/rechaza).', '');
  for (const [n, s] of Object.entries(resumen)) {
    if (!s.kappa.m) continue; L.push(`### Matriz de confusión · ${n === 'GLOBAL' ? 'Total' : NIVELES[n]}`, '', '| Esperado \\ Observado | ACEPTA | RECHAZA | ERROR |', '|---|---:|---:|---:|');
    CATS.forEach((a) => L.push(`| ${a} | ${CATS.map((b) => s.kappa.m[a][b]).join(' | ')} |`)); if (s.kappa.nota) L.push('', `> ${s.kappa.nota}`); L.push('');
  }
  if (g.fallidos.length) { L.push('## Fallos detectados', ''); g.fallidos.forEach((r) => L.push(`- **${r.id}** · ${r.nombre}  \n  ${r.motivo}${r.detalle ? ` · ${r.detalle}` : ''}`)); L.push(''); }
  const omit = rondas[0].filter((r) => r.omitido); if (omit.length) { L.push('## Casos omitidos (no cuentan en el κ)', ''); omit.forEach((r) => L.push(`- ${r.id} · ${r.nombre} — ${r.omitido}`)); L.push(''); }
  L.push('## Detalle de casos (ronda 1)', '', '| Id | Nivel | Caso | Esperado | Observado | Resultado |', '|---|---|---|---|---|---|');
  rondas[0].forEach((r) => L.push(`| ${r.id} | ${NIVELES[r.nivel].replace('Pruebas ', '')} | ${r.nombre.replace(/\|/g, '\\|')} | ${r.esperado} | ${r.omitido ? '—' : r.observado} | ${r.omitido ? 'omitido' : r.ok ? '✔' : '✘ ' + r.motivo.replace(/\|/g, '\\|')} |`));
  L.push('');
  return L.join('\n');
}

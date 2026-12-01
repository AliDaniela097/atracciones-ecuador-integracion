import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { Db } from '../db/db.service.js';
import { badRequest, notFound } from '../common/problem.js';
import { pageMeta, pageQuery } from '../common/util.js';
import { bitacora } from '../observabilidad/bitacora.js';

export const EVENTOS_WEBHOOK = ['RESERVA_CREADA', 'RESERVA_CONFIRMADA', 'RESERVA_CANCELADA', 'STOCK_ACTUALIZADO'] as const;
/** Espera tras cada fallo: 1 min, 5 min, 30 min, 2 h, 6 h. Después del 6.º intento fallido la entrega queda MUERTA. */
export const REINTENTOS_S = [60, 300, 1800, 7200, 21600];
const INTERVALO_MS = Number(process.env.WEBHOOK_INTERVAL_MS ?? 15000);
const TIMEOUT_MS = Number(process.env.WEBHOOK_TIMEOUT_MS ?? 8000);
const PERMITIR_PRIVADAS = process.env.WEBHOOK_ALLOW_PRIVATE === 'true'; // solo para pruebas locales

/** Mismo SQL que db/migrations/002_webhooks.sql (idempotente), embebido para no depender de archivos en el paquete de Azure. */
const ESQUEMA = `CREATE TABLE IF NOT EXISTS webhook_suscripcion (
    whs_id            BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    ope_id            BIGINT       NOT NULL REFERENCES operador (ope_id) ON DELETE CASCADE,
    whs_url           VARCHAR(500) NOT NULL,
    whs_secreto       VARCHAR(80)  NOT NULL,
    whs_eventos       TEXT[]       NOT NULL,
    whs_activa        BOOLEAN      NOT NULL DEFAULT TRUE,
    whs_creado_en     TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whs_ultimo_evt_id BIGINT       NOT NULL DEFAULT 0      -- eventos con id mayor aún no se han convertido en entregas
);
CREATE INDEX IF NOT EXISTS ix_whs_ope ON webhook_suscripcion (ope_id);

CREATE TABLE IF NOT EXISTS webhook_entrega (
    whe_id              BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    whs_id              BIGINT       NOT NULL REFERENCES webhook_suscripcion (whs_id) ON DELETE CASCADE,
    evt_id              BIGINT       NOT NULL REFERENCES outbox_evento (evt_id) ON DELETE CASCADE,
    whe_estado          VARCHAR(10)  NOT NULL DEFAULT 'PENDIENTE' CHECK (whe_estado IN ('PENDIENTE','ENTREGADA','MUERTA')),
    whe_intentos        SMALLINT     NOT NULL DEFAULT 0,
    whe_proximo_intento TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whe_ultimo_intento  TIMESTAMPTZ,
    whe_ultimo_codigo   INTEGER,
    whe_ultimo_error    VARCHAR(300),
    whe_creado_en       TIMESTAMPTZ  NOT NULL DEFAULT now(),
    whe_entregado_en    TIMESTAMPTZ,
    UNIQUE (whs_id, evt_id)
);
CREATE INDEX IF NOT EXISTS ix_whe_pendientes ON webhook_entrega (whe_proximo_intento) WHERE whe_estado = 'PENDIENTE';`;

const esPrivada = (ip: string) => {
  if (ip.includes(':')) { const l = ip.toLowerCase(); return l === '::1' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || l.startsWith('::ffff:127.') || l.startsWith('::ffff:10.') || l.startsWith('::ffff:192.168.'); }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224;
};

@Injectable()
export class WebhooksService implements OnModuleInit, OnModuleDestroy {
  private log = new Logger('Webhooks');
  private timer?: NodeJS.Timeout; private running = false;
  constructor(@Inject(Db) private db: Db) {}

  /** Crea las tablas si no existen (ver ESQUEMA), así Azure/Neon no necesitan un paso manual. */
  async onModuleInit() {
    try {
      await this.db.query(ESQUEMA);
    } catch (e: any) { this.log.error(`No se pudieron preparar las tablas de webhooks: ${e.message}`); }
    if (process.env.WEBHOOKS_ENABLED === 'false') return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.error(e.message)), INTERVALO_MS);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ---------- Suscripciones ----------
  private async validarUrl(raw: string) {
    let u: URL; try { u = new URL(raw); } catch { throw badRequest('url no es una URL válida.', 'INVALID_URL', [{ name: 'url', reason: 'Ej. https://mi-sitio.com/webhook' }]); }
    if (!['http:', 'https:'].includes(u.protocol)) throw badRequest('La URL debe empezar con http:// o https://.', 'INVALID_URL', [{ name: 'url', reason: 'http o https' }]);
    if (!PERMITIR_PRIVADAS) {
      const host = u.hostname.replace(/^\[|\]$/g, '');
      const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
      if (!ips.length) throw badRequest('No se pudo resolver el servidor de esa URL.', 'INVALID_URL', [{ name: 'url', reason: 'Dominio inexistente' }]);
      if (ips.some(esPrivada)) throw badRequest('La URL apunta a una dirección interna o privada; no se permite.', 'INVALID_URL', [{ name: 'url', reason: 'Debe ser un servidor público' }]);
    }
    return u.toString();
  }

  async crear(b: any) {
    const ope = Number(b?.operador_id); if (!Number.isInteger(ope) || ope < 1) throw badRequest('operador_id es obligatorio.', 'INVALID_OWNER', [{ name: 'operador_id', reason: 'Entero ≥ 1' }]);
    if (!(await this.db.one('SELECT 1 FROM operador WHERE ope_id=$1', [ope]))) throw notFound('No existe ese dueño (operador).', 'OWNER_NOT_FOUND');
    const url = await this.validarUrl(String(b?.url ?? ''));
    const ev = Array.isArray(b?.eventos) && b.eventos.length ? [...new Set<string>(b.eventos)] : [...EVENTOS_WEBHOOK];
    const mal = ev.filter((x) => !(EVENTOS_WEBHOOK as readonly string[]).includes(x));
    if (mal.length) throw badRequest(`Eventos inválidos: ${mal.join(', ')}.`, 'INVALID_EVENT_TYPE', [{ name: 'eventos', reason: EVENTOS_WEBHOOK.join(' | ') }]);
    const secreto = 'whsec_' + randomBytes(24).toString('hex');
    const row = await this.db.one(
      `INSERT INTO webhook_suscripcion (ope_id, whs_url, whs_secreto, whs_eventos, whs_ultimo_evt_id)
       VALUES ($1,$2,$3,$4,(SELECT COALESCE(MAX(evt_id),0) FROM outbox_evento)) RETURNING whs_id`, [ope, url, secreto, ev]);
    bitacora.registrar('ADMIN', `Webhook creado para el dueño ${ope}: ${url}`, { datos: { suscripcion: row!.whs_id, eventos: ev } });
    return { id: Number(row!.whs_id), secret: secreto, nota: 'Guarda el secreto: solo se muestra ahora. Se usa para firmar cada envío (cabecera X-Webhook-Signature, HMAC-SHA256).' };
  }

  async listarSuscripciones() {
    const rows = await this.db.query(
      `SELECT s.whs_id AS id, s.ope_id AS operador_id, o.ope_nombre AS operador, s.whs_url AS url, s.whs_eventos AS eventos, s.whs_activa AS activa, s.whs_creado_en AS creada_en,
              COUNT(e.whe_id) FILTER (WHERE e.whe_estado='ENTREGADA')::int AS entregadas,
              COUNT(e.whe_id) FILTER (WHERE e.whe_estado='PENDIENTE')::int AS pendientes,
              COUNT(e.whe_id) FILTER (WHERE e.whe_estado='MUERTA')::int AS muertas,
              MAX(e.whe_ultimo_intento) AS ultimo_intento
         FROM webhook_suscripcion s JOIN operador o ON o.ope_id=s.ope_id LEFT JOIN webhook_entrega e ON e.whs_id=s.whs_id
        GROUP BY s.whs_id, o.ope_nombre ORDER BY o.ope_nombre, s.whs_id`);
    return { data: rows };
  }

  async cambiar(id: number, b: any) {
    if (typeof b?.activa !== 'boolean') throw badRequest('activa debe ser true o false.', 'INVALID_BODY', [{ name: 'activa', reason: 'boolean' }]);
    const r = await this.db.one('UPDATE webhook_suscripcion SET whs_activa=$2 WHERE whs_id=$1 RETURNING whs_id', [id, b.activa]);
    if (!r) throw notFound('No existe esa suscripción.', 'SUBSCRIPTION_NOT_FOUND');
    return { id, activa: b.activa };
  }

  async eliminar(id: number) {
    const r = await this.db.one('DELETE FROM webhook_suscripcion WHERE whs_id=$1 RETURNING whs_id', [id]);
    if (!r) throw notFound('No existe esa suscripción.', 'SUBSCRIPTION_NOT_FOUND');
    return { id, eliminada: true };
  }

  // ---------- Entregas (cada evento enviado a cada suscripción) ----------
  async listarEntregas(q: Record<string, any>) {
    const p = pageQuery(q, 20, 100); const params: unknown[] = []; const w: string[] = [];
    if (q.estado) { if (!['PENDIENTE', 'ENTREGADA', 'MUERTA'].includes(q.estado)) throw badRequest('estado inválido.', 'INVALID_STATE', [{ name: 'estado', reason: 'PENDIENTE | ENTREGADA | MUERTA' }]); params.push(q.estado); w.push(`e.whe_estado=$${params.length}`); }
    if (q.suscripcion) { params.push(Number(q.suscripcion) || 0); w.push(`e.whs_id=$${params.length}`); }
    if (q.tipo) { params.push(String(q.tipo)); w.push(`v.evt_tipo=$${params.length}`); }
    params.push(p.limit, p.offset);
    const rows = await this.db.query(
      `SELECT e.whe_id AS id, e.whs_id AS suscripcion_id, o.ope_nombre AS operador, s.whs_url AS url, v.evt_tipo AS evento, v.evt_aggregate_id AS referencia, v.evt_uuid AS event_id,
              e.whe_estado AS estado, e.whe_intentos AS intentos, e.whe_creado_en AS creada_en, e.whe_ultimo_intento AS ultimo_intento,
              CASE WHEN e.whe_estado='PENDIENTE' THEN e.whe_proximo_intento END AS proximo_intento,
              e.whe_entregado_en AS entregada_en, e.whe_ultimo_codigo AS codigo_http, e.whe_ultimo_error AS error, COUNT(*) OVER() AS total
         FROM webhook_entrega e JOIN webhook_suscripcion s ON s.whs_id=e.whs_id JOIN operador o ON o.ope_id=s.ope_id JOIN outbox_evento v ON v.evt_id=e.evt_id
        ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY e.whe_id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
    const resumen = await this.db.one(`SELECT COUNT(*) FILTER (WHERE whe_estado='ENTREGADA')::int AS entregadas, COUNT(*) FILTER (WHERE whe_estado='PENDIENTE')::int AS pendientes, COUNT(*) FILTER (WHERE whe_estado='MUERTA')::int AS muertas FROM webhook_entrega`);
    return { metadata: pageMeta(rows[0]?.total ?? 0, p), resumen, reintentos_s: REINTENTOS_S, intervalo_s: INTERVALO_MS / 1000, data: rows.map(({ total, ...r }) => r) };
  }

  async reintentar(id: number) {
    const r = await this.db.one(`UPDATE webhook_entrega SET whe_estado='PENDIENTE', whe_intentos=0, whe_proximo_intento=now() WHERE whe_id=$1 AND whe_estado<>'ENTREGADA' RETURNING whe_id`, [id]);
    if (!r) throw notFound('No existe esa entrega o ya fue entregada.', 'DELIVERY_NOT_FOUND');
    return { id, estado: 'PENDIENTE' };
  }

  // ---------- Despachador ----------
  /** Una vuelta del despachador: 1) convierte eventos nuevos en entregas; 2) envía las que ya tocan. */
  async tick() {
    if (this.running) return; this.running = true;
    try { await this.encolar(); await this.enviarPendientes(); } finally { this.running = false; }
  }

  private async encolar() {
    const subs = await this.db.query(`SELECT whs_id, ope_id, whs_eventos, whs_ultimo_evt_id FROM webhook_suscripcion WHERE whs_activa`);
    for (const s of subs) {
      const evs = await this.db.query(
        `SELECT e.evt_id FROM outbox_evento e
           LEFT JOIN atraccion a1 ON e.evt_tipo='STOCK_ACTUALIZADO' AND a1.atr_codigo=e.evt_aggregate_id
           LEFT JOIN reserva r ON e.evt_tipo<>'STOCK_ACTUALIZADO' AND r.res_codigo=e.evt_aggregate_id
           LEFT JOIN turno t ON t.tur_id=r.tur_id LEFT JOIN horario h ON h.hor_id=t.hor_id LEFT JOIN atraccion a2 ON a2.atr_id=h.atr_id
          WHERE e.evt_id > $1 ORDER BY e.evt_id LIMIT 500`.replace('SELECT e.evt_id', 'SELECT e.evt_id, e.evt_tipo, COALESCE(a1.ope_id, a2.ope_id) AS ope_id'), [s.whs_ultimo_evt_id]);
      if (!evs.length) continue;
      const propios = evs.filter((e) => Number(e.ope_id) === Number(s.ope_id) && s.whs_eventos.includes(e.evt_tipo)).map((e) => e.evt_id);
      if (propios.length) await this.db.query(`INSERT INTO webhook_entrega (whs_id, evt_id) SELECT $1, x FROM unnest($2::bigint[]) x ON CONFLICT DO NOTHING`, [s.whs_id, propios]);
      await this.db.query('UPDATE webhook_suscripcion SET whs_ultimo_evt_id=$2 WHERE whs_id=$1', [s.whs_id, evs[evs.length - 1].evt_id]);
    }
  }

  private async enviarPendientes() {
    const rows = await this.db.query(
      `SELECT e.whe_id, e.whe_intentos, s.whs_url, s.whs_secreto, v.evt_uuid, v.evt_tipo, v.evt_aggregate_id, v.evt_correlation_id, v.evt_payload, v.evt_creado_en, v.evt_id
         FROM webhook_entrega e JOIN webhook_suscripcion s ON s.whs_id=e.whs_id JOIN outbox_evento v ON v.evt_id=e.evt_id
        WHERE e.whe_estado='PENDIENTE' AND e.whe_proximo_intento <= now() AND s.whs_activa ORDER BY e.whe_id LIMIT 50`);
    for (const r of rows) {
      const cuerpo = JSON.stringify({ specversion: '1.0', event_id: r.evt_uuid, sequence_number: Number(r.evt_id), event_type: r.evt_tipo, aggregate_id: r.evt_aggregate_id,
        correlation_id: r.evt_correlation_id ?? 'n/a', timestamp: new Date(r.evt_creado_en).toISOString(), data: r.evt_payload });
      const firma = 'sha256=' + createHmac('sha256', r.whs_secreto).update(cuerpo).digest('hex');
      let codigo: number | null = null; let error: string | null = null;
      try {
        const url = await this.validarUrl(r.whs_url);
        const res = await fetch(url, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { 'content-type': 'application/json', 'x-webhook-event': r.evt_tipo, 'x-webhook-delivery': String(r.whe_id), 'x-webhook-signature': firma }, body: cuerpo });
        codigo = res.status; if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
      } catch (e: any) { error = String(e?.cause?.code ?? e?.name === 'TimeoutError' ? 'Tiempo de espera agotado' : (e?.cause?.code ?? e?.message ?? e)).slice(0, 280); }
      const n = r.whe_intentos + 1;
      if (!error) {
        await this.db.query(`UPDATE webhook_entrega SET whe_estado='ENTREGADA', whe_intentos=$2, whe_ultimo_intento=now(), whe_entregado_en=now(), whe_ultimo_codigo=$3, whe_ultimo_error=NULL WHERE whe_id=$1`, [r.whe_id, n, codigo]);
      } else if (n > REINTENTOS_S.length) {
        await this.db.query(`UPDATE webhook_entrega SET whe_estado='MUERTA', whe_intentos=$2, whe_ultimo_intento=now(), whe_ultimo_codigo=$3, whe_ultimo_error=$4 WHERE whe_id=$1`, [r.whe_id, n, codigo, error]);
        bitacora.registrar('ADMIN', `Webhook: entrega ${r.whe_id} MUERTA tras ${n} intentos (${error})`, { nivel: 'ERROR' });
      } else {
        await this.db.query(`UPDATE webhook_entrega SET whe_intentos=$2, whe_ultimo_intento=now(), whe_ultimo_codigo=$3, whe_ultimo_error=$4, whe_proximo_intento=now() + ($5 || ' seconds')::interval WHERE whe_id=$1`,
          [r.whe_id, n, codigo, error, String(REINTENTOS_S[n - 1])]);
      }
    }
  }
}

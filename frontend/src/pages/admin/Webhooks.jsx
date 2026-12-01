import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Campo, Cargando, Error_, Ok, Paginacion } from '../../components/ui.jsx';
import { useSondeo } from '../../sondeo.js';

const CADA_MS = 15000; // igual que el despachador del servidor: envía cada 15 s
const POR_PAGINA = 15;
const TIPOS = ['RESERVA_CREADA', 'RESERVA_CONFIRMADA', 'RESERVA_CANCELADA', 'STOCK_ACTUALIZADO'];
const NOMBRE_TIPO = { RESERVA_CREADA: 'Reserva creada', RESERVA_CONFIRMADA: 'Reserva confirmada', RESERVA_CANCELADA: 'Reserva cancelada', STOCK_ACTUALIZADO: 'Stock actualizado' };
const MAX_INTENTOS = 6; // 1 envío + 5 reintentos (1 min, 5 min, 30 min, 2 h, 6 h)
const ESTADO = { PENDIENTE: ['Pendiente', 'ins-pendiente'], ENTREGADA: ['Entregada', 'ins-entregada'], MUERTA: ['Muerta', 'ins-muerta'] };

// Todas las horas en hora de Ecuador (UTC-5), formato dd/mm/aaaa hh:mm:ss.
const hora = (iso) => (iso ? new Date(iso).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—');
const corta = (u) => { try { const x = new URL(u); return x.host + (x.pathname === '/' ? '' : x.pathname); } catch { return u; } };

export default function Webhooks() {
  const [subs, setSubs] = useState(null); const [ent, setEnt] = useState(null); const [err, setErr] = useState(null); const [vistoEn, setVistoEn] = useState(null);
  const [filtro, setFiltro] = useState({ estado: '', suscripcion: '', tipo: '' }); const [pag, setPag] = useState(1);
  const [nuevo, setNuevo] = useState(null); const [ops, setOps] = useState([]); const [msg, setMsg] = useState(null); const [secreto, setSecreto] = useState(null); const [enviando, setEnviando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const [s, e] = await Promise.all([
        api('GET', '/admin/webhooks/suscripciones'),
        api('GET', '/admin/webhooks/entregas', { query: { ...filtro, page: pag, limit: POR_PAGINA } })]);
      setSubs(s.data); setEnt(e); setErr(null); setVistoEn(new Date());
    } catch (x) { if (x.status === 429) throw x; setErr(x); }
  }, [filtro, pag]);
  useEffect(() => { cargar(); }, [cargar]);
  useSondeo(cargar, { cada: CADA_MS });
  useEffect(() => { api('GET', '/admin/operadores', { query: { limit: 100 } }).then((r) => setOps(r.data ?? [])).catch(() => setOps([])); }, []);

  const filtrar = (k, v) => { setPag(1); setFiltro((f) => ({ ...f, [k]: v })); };
  const crear = async (e) => {
    e.preventDefault(); setMsg(null); setSecreto(null); setEnviando(true);
    try {
      const r = await api('POST', '/admin/webhooks/suscripciones', { body: { operador_id: Number(nuevo.operador_id), url: nuevo.url.trim(), eventos: nuevo.eventos } });
      setSecreto(r.secret); setNuevo(null); cargar();
    } catch (x) { setMsg(x); } finally { setEnviando(false); }
  };
  const accion = async (fn) => { setMsg(null); try { await fn(); await cargar(); } catch (x) { setMsg(x); } };
  const pausar = (s) => accion(() => api('PATCH', `/admin/webhooks/suscripciones/${s.id}`, { body: { activa: !s.activa } }));
  const eliminar = (s) => { if (window.confirm(`¿Eliminar la suscripción de ${s.operador} (${corta(s.url)})? También se borra su historial de entregas.`)) accion(() => api('DELETE', `/admin/webhooks/suscripciones/${s.id}`)); };
  const reintentar = (e) => accion(() => api('POST', `/admin/webhooks/entregas/${e.id}/reintentar`));
  const cambiaTipo = (t) => setNuevo((n) => ({ ...n, eventos: n.eventos.includes(t) ? n.eventos.filter((x) => x !== t) : [...n.eventos, t] }));

  const r = ent?.resumen;
  return (
    <section>
      <h1>Webhooks</h1>
      <p className="meta">
        Suscripciones de todos los dueños y cada evento enviado a cada una. El despachador envía cada 15 s y reintenta a 1 min, 5 min, 30 min, 2 h y 6 h; después la entrega queda muerta.
        Esta página se actualiza sola con el mismo ritmo. Las horas se muestran en hora de Ecuador (UTC-5).
      </p>
      <p className="fila-vivo">
        <button type="button" className="sec" onClick={cargar}>Actualizar</button>
        {vistoEn && <span className="en-vivo" role="status"><i aria-hidden="true" /> Se actualiza cada 15 s · {hora(vistoEn.toISOString()).slice(11)}</span>}
      </p>
      <Error_ e={err} />
      <div className="kpis">
        <div className="kpi"><span>Entregadas</span><strong>{r?.entregadas ?? '—'}</strong></div>
        <div className="kpi"><span>Pendientes</span><strong>{r?.pendientes ?? '—'}</strong></div>
        <div className="kpi"><span>Muertas</span><strong>{r?.muertas ?? '—'}</strong></div>
        <div className="kpi"><span>Suscripciones</span><strong>{subs?.length ?? '—'}</strong></div>
      </div>

      <div className="barra-titulo"><h2>Suscripciones</h2>{!nuevo && <button type="button" onClick={() => { setSecreto(null); setNuevo({ operador_id: ops[0]?.id ?? '', url: '', eventos: [...TIPOS] }); }}>Nueva suscripción</button>}</div>
      {secreto && <Ok><strong>Suscripción creada.</strong> Guarda este secreto, solo se muestra ahora; el dueño lo usa para validar la firma <code>X-Webhook-Signature</code> (HMAC-SHA256):<br /><code className="clave">{secreto}</code></Ok>}
      <Error_ e={msg} />
      {nuevo && (
        <form className="formulario" onSubmit={crear}>
          <Campo etiqueta="Dueño (operador)"><select required value={nuevo.operador_id} onChange={(e) => setNuevo({ ...nuevo, operador_id: e.target.value })}>{ops.map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></Campo>
          <Campo etiqueta="URL que recibe los eventos" ayuda="Debe ser un servidor público (https://…). No se permiten direcciones internas."><input type="url" required placeholder="https://mi-sitio.com/webhook" value={nuevo.url} onChange={(e) => setNuevo({ ...nuevo, url: e.target.value })} /></Campo>
          <fieldset><legend>Eventos</legend>{TIPOS.map((t) => <label key={t} className="chk"><input type="checkbox" checked={nuevo.eventos.includes(t)} onChange={() => cambiaTipo(t)} /> {NOMBRE_TIPO[t]}</label>)}</fieldset>
          <div className="fila"><button disabled={enviando || !nuevo.eventos.length}>{enviando ? 'Creando…' : 'Crear suscripción'}</button><button type="button" className="sec" onClick={() => setNuevo(null)}>Cancelar</button></div>
        </form>
      )}
      {!subs ? <Cargando /> : !subs.length ? <p className="vacio">Todavía no hay suscripciones. Crea la primera con «Nueva suscripción»; recibirá los eventos nuevos desde ese momento.</p> : (
        <div className="scroll"><table className="tabla-hooks">
          <thead><tr><th>Dueño</th><th>URL</th><th>Eventos</th><th>Estado</th><th>Entregadas</th><th>Pendientes</th><th>Muertas</th><th>Último intento</th><th></th></tr></thead>
          <tbody>{subs.map((s) => (
            <tr key={s.id}>
              <td className="nom">{s.operador}</td><td className="url" title={s.url}>{corta(s.url)}</td>
              <td>{s.eventos.length === TIPOS.length ? 'Todos' : s.eventos.map((t) => NOMBRE_TIPO[t]).join(', ')}</td>
              <td><span className={`ins ${s.activa ? 'ins-entregada' : 'ins-inactiva'}`}>{s.activa ? 'Activa' : 'Pausada'}</span></td>
              <td>{s.entregadas}</td><td>{s.pendientes}</td><td>{s.muertas}</td><td className="nw">{hora(s.ultimo_intento)}</td>
              <td className="acc"><button type="button" className="sec" onClick={() => pausar(s)}>{s.activa ? 'Pausar' : 'Activar'}</button> <button type="button" className="sec peligro" onClick={() => eliminar(s)}>Eliminar</button></td>
            </tr>))}</tbody></table></div>
      )}

      <h2>Entregas: cada evento enviado a cada suscripción</h2>
      <div className="filtros" role="search">
        <Campo etiqueta="Estado"><select value={filtro.estado} onChange={(e) => filtrar('estado', e.target.value)}><option value="">Todos</option><option value="PENDIENTE">Pendiente</option><option value="ENTREGADA">Entregada</option><option value="MUERTA">Muerta</option></select></Campo>
        <Campo etiqueta="Evento"><select value={filtro.tipo} onChange={(e) => filtrar('tipo', e.target.value)}><option value="">Todos</option>{TIPOS.map((t) => <option key={t} value={t}>{NOMBRE_TIPO[t]}</option>)}</select></Campo>
        <Campo etiqueta="Suscripción"><select value={filtro.suscripcion} onChange={(e) => filtrar('suscripcion', e.target.value)}><option value="">Todas</option>{(subs ?? []).map((s) => <option key={s.id} value={s.id}>{s.operador} · {corta(s.url)}</option>)}</select></Campo>
      </div>
      {!ent ? <Cargando /> : !ent.data.length ? <p className="vacio">{filtro.estado || filtro.tipo || filtro.suscripcion ? 'No hay entregas con esos filtros.' : 'Aún no se ha enviado ningún evento. Aparecerán aquí cuando haya reservas, cancelaciones o cambios de stock de un dueño suscrito.'}</p> : (
        <div className="scroll"><table className="tabla-hooks">
          <thead><tr><th>Creada</th><th>Evento</th><th>Referencia</th><th>Dueño</th><th>URL</th><th>Estado</th><th>Intentos</th><th>Próximo reintento</th><th>Último resultado</th><th></th></tr></thead>
          <tbody>{ent.data.map((e) => (
            <tr key={e.id}>
              <td className="nw">{hora(e.creada_en)}</td><td>{NOMBRE_TIPO[e.evento] ?? e.evento}</td><td className="nw">{e.referencia}</td><td>{e.operador}</td><td className="url" title={e.url}>{corta(e.url)}</td>
              <td><span className={`ins ${ESTADO[e.estado][1]}`}>{ESTADO[e.estado][0]}</span></td>
              <td>{e.intentos} de {MAX_INTENTOS}</td>
              <td className="nw">{e.estado === 'PENDIENTE' ? (e.intentos ? hora(e.proximo_intento) : 'En el próximo ciclo') : '—'}</td>
              <td>{e.estado === 'ENTREGADA' ? <>HTTP {e.codigo_http} · {hora(e.entregada_en)}</> : e.error ?? '—'}</td>
              <td className="acc">{e.estado !== 'ENTREGADA' && <button type="button" className="sec" onClick={() => reintentar(e)}>Reintentar ya</button>}</td>
            </tr>))}</tbody></table></div>
      )}
      <Paginacion meta={ent?.metadata} onPagina={setPag} />
    </section>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { api, usd } from '../../api.js';
import { Campo, Cargando, Error_, Insignia, Ok, Paginacion } from '../../components/ui.jsx';
import { useSesion } from '../../App.jsx';
import { useSondeo } from '../../sondeo.js';

const CADA_MS = 4000; // se actualiza solo: lo que Booking confirme o cancele aparece en segundos
const NOMBRE = { CONFIRMED: 'Reservado', CHECKED_IN: 'Asistida', CANCELLED: 'Cancelada', PENDING: 'Pendiente', COMPLETED: 'Completada' };
const VACIO = { q: '', estado: '', atraccion: '', fecha: '' };
const AVISO = { ENVIADO: 'Booking fue notificado.', PENDIENTE_REINTENTO: 'Booking no respondió; se reintentará automáticamente.', NO_CONFIGURADO: 'Check-in guardado; la notificación a Booking no está configurada.', RECHAZADO: 'Check-in guardado, pero Booking rechazó la notificación.' };

export default function Reservas() {
  const s = useSesion();
  const [f, setF] = useState(VACIO); const [atrs, setAtrs] = useState([]); const primera = useRef(true); const ultima = useRef(0); const [d, setD] = useState(null); const [err, setErr] = useState(null); const [ok, setOk] = useState('');
  const [dest, setDest] = useState({}); const [novedades, setNovedades] = useState([]); const [vistoEn, setVistoEn] = useState(null); const avisoT = useRef(null);
  const [sel, setSel] = useState(null); const [form, setForm] = useState({ documento: '', asistentes: '', obs: '' }); const [mErr, setMErr] = useState(null); const [env, setEnv] = useState(false);
  // El backend filtra por texto (código, cliente, correo, cédula), estado, atracción (código exacto) y fecha.
  const cargar = (page = 1, fl = f) => {
    const n = ++ultima.current;
    return api('GET', '/admin/reservas', { query: { page, limit: 15, ...(fl.q.trim() && { q: fl.q.trim() }), ...(fl.estado && { estado: fl.estado }), ...(fl.atraccion && { atraccion: fl.atraccion }), ...(fl.fecha && { fecha: fl.fecha }) } })
      .then((r) => { if (n === ultima.current) { setD(r); setErr(null); } }).catch((e) => { if (n === ultima.current) setErr(e); });
  };
  /** Sondeo silencioso: pide la misma página con los mismos filtros, no muestra errores ni parpadea; solo actualiza si algo cambió. */
  const refrescar = async () => {
    if (!d) return;
    const n = ultima.current; const fl = f; const page = d.metadata?.page ?? 1;
    const r = await api('GET', '/admin/reservas', { query: { page, limit: 15, ...(fl.q.trim() && { q: fl.q.trim() }), ...(fl.estado && { estado: fl.estado }), ...(fl.atraccion && { atraccion: fl.atraccion }), ...(fl.fecha && { fecha: fl.fecha }) } }).catch((e) => { if (e?.status === 429) throw e; return null; });
    if (!r || n !== ultima.current) return; // el usuario buscó otra cosa mientras tanto: se descarta
    setVistoEn(new Date());
    const huella = (x) => JSON.stringify([x.metadata?.total_results, (x.data ?? []).map((y) => [y.reservation_id, y.status, y.adult_count, y.child_count, y.total_price])]);
    if (huella(r) === huella(d)) return;
    const antes = new Map(d.data.map((y) => [y.reservation_id, y.status])); const marca = {}; const avisos = [];
    for (const y of r.data) {
      const prev = antes.get(y.reservation_id);
      if (prev === undefined) { marca[y.reservation_id] = 1; if (d.data.length) avisos.push(`Nueva reserva ${y.reservation_code}`); }
      else if (prev !== y.status) { marca[y.reservation_id] = 1; avisos.push(`${y.reservation_code}: ${NOMBRE[prev] ?? prev} → ${NOMBRE[y.status] ?? y.status}`); }
    }
    setD(r); setErr(null); setDest(marca); setTimeout(() => setDest({}), 3000);
    if (avisos.length) { setNovedades(avisos.slice(0, 5)); clearTimeout(avisoT.current); avisoT.current = setTimeout(() => setNovedades([]), 9000); }
  };
  useSondeo(refrescar, { cada: CADA_MS });
  useEffect(() => () => clearTimeout(avisoT.current), []);
  const selActual = sel ? d?.data?.find((x) => x.reservation_id === sel.reservation_id) : null;
  const yaNoVigente = !!selActual && selActual.status !== 'CONFIRMED';
  useEffect(() => { api('GET', '/admin/atracciones', { query: { limit: 100 } }).then((r) => setAtrs(r.data ?? [])).catch(() => {}); }, []);
  // El texto busca solo, un momento después de la última tecla; los combos y la fecha buscan al instante.
  useEffect(() => {
    if (primera.current) { primera.current = false; cargar(1); return undefined; }
    const t = setTimeout(() => cargar(1), 400); return () => clearTimeout(t);
  }, [f.q]); // eslint-disable-line
  const filtrar = (cambio) => { const nuevo = { ...f, ...cambio }; setF(nuevo); cargar(1, nuevo); };

  const abrir = (r) => { setSel(r); setMErr(null); setForm({ documento: '', asistentes: String(r.adult_count + r.child_count), obs: '' }); };
  const confirmar = async (e) => {
    e.preventDefault(); setMErr(null); setEnv(true);
    try {
      const r = await api('POST', `/atracciones/reservas/${sel.reservation_id}/checkin`, { body: {
        documento_identidad: form.documento.trim(), asistentes_reales: Number(form.asistentes), admin_id: s?.user?.id ?? undefined, ...(form.obs && { observaciones: form.obs }) } });
      setOk(`Asistencia confirmada para ${sel.reservation_code} (CONFIRMADO_ASISTIDO). ${AVISO[r?.booking_checkin?.estado] ?? ''}`); setSel(null); cargar(d?.metadata?.page ?? 1);
    } catch (x) { setMErr(x); } finally { setEnv(false); }
  };
  const cancelar = async (r) => {
    if (!window.confirm(`¿Cancelar la reserva ${r.reservation_code}? Se liberará el cupo.`)) return;
    try { await api('POST', `/atracciones/reservas/${r.reservation_id}/cancel`, { body: { solicitante: 'ADMIN' } }); setOk(`Reserva ${r.reservation_code} cancelada.`); cargar(d?.metadata?.page ?? 1); } catch (x) { setErr(x); }
  };

  return (
    <section>
      <h1>Reservas y check-in</h1>
      <p className="meta">Busca al turista por código de reserva, cédula, correo o nombre del cliente. Para ver las reservas de una atracción o de un día, usa los filtros. Al confirmar la asistencia, la reserva pasa de RESERVADO a CONFIRMADO_ASISTIDO y se avisa a Booking.</p>
      <form className="filtros" role="search" onSubmit={(e) => { e.preventDefault(); cargar(1); }}>
        <Campo etiqueta="Cliente o código"><input type="search" placeholder="Código, cédula o nombre…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} aria-label="Buscar reserva por código, cédula, correo o nombre del cliente" /></Campo>
        <Campo etiqueta="Atracción">
          <select value={f.atraccion} onChange={(e) => filtrar({ atraccion: e.target.value })} aria-label="Filtrar por atracción"><option value="">Todas las atracciones</option>{atrs.map((a) => <option key={a.id} value={a.codigo}>{a.nombre}</option>)}</select>
        </Campo>
        <Campo etiqueta="Estado"><select value={f.estado} onChange={(e) => filtrar({ estado: e.target.value })} aria-label="Estado"><option value="">Todos los estados</option><option value="CONFIRMED">RESERVADO (pendiente de asistencia)</option><option value="CHECKED_IN">CONFIRMADO_ASISTIDO</option><option value="CANCELLED">CANCELADA</option></select></Campo>
        <Campo etiqueta="Fecha de la visita"><input type="date" value={f.fecha} onChange={(e) => filtrar({ fecha: e.target.value })} aria-label="Filtrar por fecha de la visita" /></Campo>
        <button>Buscar</button>
        {(f.q || f.estado || f.atraccion || f.fecha) && <button type="button" className="sec" onClick={() => { setF(VACIO); cargar(1, VACIO); }}>Limpiar filtros</button>}
      </form>
      {vistoEn && <p className="fila-vivo"><span className="en-vivo" role="status"><i aria-hidden="true" /> Se actualiza solo cada {CADA_MS / 1000} s: lo que Booking confirme o cancele aparece aquí sin recargar.</span></p>}
      {novedades.length > 0 && <div className="alerta ok" role="status" aria-live="polite"><strong>Cambios recién recibidos:</strong> {novedades.join(' · ')}</div>}
      <Ok>{ok}</Ok><Error_ e={err} />
      {!d ? <Cargando /> : !d.data.length ? <p className="vacio">No hay reservas con esos criterios.</p> : (
        <div className="scroll"><table><thead><tr><th>Código</th><th>Atracción</th><th>Fecha</th><th>Cliente</th><th>Personas</th><th>Total</th><th>Estado</th><th></th></tr></thead>
          <tbody>{d.data.map((r) => (
            <tr key={r.reservation_id} className={dest[r.reservation_id] ? 'destello-sube' : ''}><td><strong>{r.reservation_code}</strong></td><td className="nom">{r.attraction_name}</td><td className="nw">{r.date} {r.time}</td><td>{r.customer?.full_name}<br /><small>{r.customer?.document_id}</small></td>
              <td>{r.adult_count + r.child_count}</td><td>{usd(r.total_price)}</td><td><Insignia estado={r.status} /></td>
              <td className="acc">{r.status === 'CONFIRMED' && <><button onClick={() => abrir(r)}>Check-in / Confirmar asistencia</button> <button className="sec" onClick={() => cancelar(r)}>Cancelar</button></>}</td></tr>))}</tbody></table></div>
      )}
      <Paginacion meta={d?.metadata} onPagina={cargar} />
      {sel && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Confirmar asistencia">
          <form className="formulario" onSubmit={confirmar}>
            <h2>Confirmar asistencia · {sel.reservation_code}</h2>
            <p>{sel.attraction_name} · {sel.customer?.full_name}</p>
            <Error_ e={mErr} />
            {yaNoVigente && <div className="alerta error" role="alert">Esta reserva cambió mientras la tenías abierta: ahora está <strong>{NOMBRE[selActual.status] ?? selActual.status}</strong> y ya no se puede confirmar.</div>}
            <Campo etiqueta="Documento de identidad del cliente" ayuda="Debe coincidir con el de la reserva."><input required autoFocus value={form.documento} onChange={(e) => setForm({ ...form, documento: e.target.value })} /></Campo>
            <Campo etiqueta="Asistentes reales"><input type="number" min="1" required value={form.asistentes} onChange={(e) => setForm({ ...form, asistentes: e.target.value })} /></Campo>
            <Campo etiqueta="Observaciones (opcional)"><input value={form.obs} onChange={(e) => setForm({ ...form, obs: e.target.value })} /></Campo>
            <div className="fila"><button disabled={env || yaNoVigente}>{env ? 'Confirmando…' : 'Confirmar asistencia'}</button><button type="button" className="sec" onClick={() => setSel(null)}>Cerrar</button></div>
          </form>
        </div>
      )}
    </section>
  );
}

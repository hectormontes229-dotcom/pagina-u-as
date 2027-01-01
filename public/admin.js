(() => {
  const $ = (s) => document.querySelector(s);
  const crear = (tipo, texto, clase) => Object.assign(document.createElement(tipo), { textContent: texto, className: clase || '' });
  const boton = (texto, accion) => Object.assign(crear('button', texto), { type: 'button', onclick: accion });
  const hora = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'a.m.' : 'p.m.'}`;
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
  let mes = new Date(`${hoy.slice(0, 7)}-01T12:00`), dia = hoy, citas = [], dias = [], turno = 0;

  async function api(ruta, method = 'GET', datos) {
    const r = await fetch(ruta, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.cuenta.token()}` },
      body: datos && JSON.stringify(datos)
    });
    const res = await r.json();
    if (!r.ok) throw new Error(res.error);
    return res;
  }

  async function cargar() {
    const actual = ++turno;
    try {
      const res = await api(`/api/admin/citas?mes=${mes.toLocaleDateString('sv-SE').slice(0, 7)}`);
      if (actual !== turno) return;
      citas = res.citas;
      dias = res.dias;
      $('#aviso').textContent = '';
    } catch (e) {
      if (actual !== turno) return;
      citas = [];
      $('#aviso').textContent = e.message;
    }
    pintar();
  }

  async function cambiar(ruta, method, datos) {
    try { await api(ruta, method, datos); await cargar(); }
    catch (e) { $('#aviso').textContent = e.message; }
  }

  function tarjeta(c) {
    const caja = crear('div', '', 'cita');
    const p = c.clientas;
    const quien = c.contacto || `${p.nombre} ${p.apellido} · ${p.telefono}`;
    const estado = { pendiente: 'Pendiente', asistio: 'Asistió ✓', no_asistio: 'No asistió', cancelada: 'Cancelada' }[c.estado];
    caja.append(
      crear('strong', `${hora(c.inicio)} a ${hora(c.fin)} · ${estado}`),
      crear('p', quien),
      crear('p', `${c.servicios} · Personas: ${c.personas}`)
    );
    const acciones = crear('div', '', 'fila');
    if (c.estado === 'cancelada') {
      const tel = quien.match(/\d{10}/)?.[0];
      if (tel) {
        const texto = `Hola, tuvimos que cancelar tu cita del ${c.fecha.split('-').reverse().join('/')} a las ${hora(c.inicio)}. ¿Buscamos otro horario?`;
        caja.append(Object.assign(crear('a', 'Avisar por WhatsApp'), { href: `https://wa.me/52${tel}?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }));
      }
      return caja;
    }
    if (c.fecha <= hoy) {
      for (const [valor, texto] of [['asistio', 'Asistió'], ['no_asistio', 'No asistió']]) {
        acciones.append(boton(texto, () => cambiar(`/api/admin/citas/${c.id}`, 'PATCH', { estado: valor })));
      }
    }
    acciones.append(boton('Cancelar cita', (e) => {
      if (e.target.textContent !== '¿Borrar cita?') return (e.target.textContent = '¿Borrar cita?');
      cambiar(`/api/admin/citas/${c.id}`, 'DELETE');
    }));
    caja.append(acciones);
    return caja;
  }

  function pintar() {
    $('#titulo-mes').textContent = mes.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
    const caja = $('#calendario');
    caja.replaceChildren(...['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map((d) => crear('b', d)));
    const dias = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
    for (let i = 1; i <= dias; i++) {
      const f = new Date(mes.getFullYear(), mes.getMonth(), i, 12).toLocaleDateString('sv-SE');
      const total = citas.filter((c) => c.fecha === f && c.estado !== 'cancelada').length;
      const especial = dias.find((d) => d.fecha === f);
      const b = boton(total ? `${i} (${total})` : i, () => { dia = f; pintar(); });
      b.className = `${total ? 'con-citas' : ''} ${especial ? (especial.cierre ? 'corto' : 'libre') : ''} ${f === dia ? 'elegido' : ''}`;
      if (i === 1) b.style.gridColumnStart = ((mes.getDay() + 6) % 7) + 1;
      caja.append(b);
    }
    const de = dias.find((d) => d.fecha === dia);
    for (const campo of [$('#nueva').fecha, $('#cierre').desde, $('#cierre').hasta]) campo.value = dia;
    const delDia = citas.filter((c) => c.fecha === dia);
    $('#titulo-dia').textContent = `Citas del ${new Date(`${dia}T12:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}${de ? (de.cierre ? ` · cierra ${hora(de.cierre)}` : ' · no laborable') : ''}`;
    $('#lista').replaceChildren(...(delDia.length ? delDia.map(tarjeta) : [crear('p', 'No hay citas este día.')]));
  }

  const minutos = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  $('#nueva').onsubmit = async (e) => {
    e.preventDefault();
    const datos = Object.fromEntries(new FormData(e.target));
    try {
      await api('/api/admin/citas', 'POST', { ...datos, inicio: minutos(datos.hora) });
      e.target.reset();
      dia = datos.fecha;
      mes = new Date(`${dia.slice(0, 7)}-01T12:00`);
      await cargar();
      $('#aviso').textContent = 'Cita agendada.';
    } catch (err) { $('#aviso').textContent = err.message; }
  };
  let pendiente;
  async function guardarDias(confirmar) {
    $('#confirmar').hidden = true;
    const r = await fetch('/api/admin/dias', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.cuenta.token()}` },
      body: JSON.stringify({ ...pendiente, confirmar })
    });
    const res = await r.json();
    if (res.confirmar) {
      $('#confirmar p').textContent = res.error;
      $('#confirmar').hidden = false;
      return;
    }
    if (r.ok) await cargar();
    $('#aviso').textContent = r.ok ? `Guardado. Citas canceladas: ${res.canceladas}.` : res.error;
  }
  const sinRed = () => { $('#aviso').textContent = 'No se pudo guardar. Intenta de nuevo.'; };
  $('#cierre').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target;
    pendiente = { desde: f.desde.value, hasta: f.hasta.value, cierre: { no: 0, hora: minutos(f.hora.value), normal: null }[f.tipo.value] };
    guardarDias(false).catch(sinRed);
  };
  $('#si').onclick = () => guardarDias(true).catch(sinRed);
  $('#no').onclick = () => { $('#confirmar').hidden = true; };

  const mover = (n) => () => { mes.setMonth(mes.getMonth() + n); dia = mes.toLocaleDateString('sv-SE'); citas = []; pintar(); cargar(); };
  $('#antes').onclick = mover(-1);
  $('#despues').onclick = mover(1);
  document.addEventListener('sesion', cargar);
  pintar(); cargar();
})();

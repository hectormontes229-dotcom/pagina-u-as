(() => {
  const $ = (s) => document.querySelector(s);
  const crear = (tipo, texto, clase) => Object.assign(document.createElement(tipo), { textContent: texto, className: clase || '' });
  const boton = (texto, accion) => Object.assign(crear('button', texto), { type: 'button', onclick: accion });
  const hora = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'a.m.' : 'p.m.'}`;
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
  let mes = new Date(`${hoy.slice(0, 7)}-01T12:00`), dia = hoy, citas = [], turno = 0;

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
    const estado = { pendiente: 'Pendiente', asistio: 'Asistió ✓', no_asistio: 'No asistió' }[c.estado];
    caja.append(
      crear('strong', `${hora(c.inicio)} a ${hora(c.fin)} · ${estado}`),
      crear('p', `${p.nombre} ${p.apellido} · ${p.telefono}`),
      crear('p', `${c.servicios} · Personas: ${c.personas}`)
    );
    const acciones = crear('div', '', 'fila');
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
      const total = citas.filter((c) => c.fecha === f).length;
      const b = boton(total ? `${i} (${total})` : i, () => { dia = f; pintar(); });
      b.className = `${total ? 'con-citas' : ''} ${f === dia ? 'elegido' : ''}`;
      if (i === 1) b.style.gridColumnStart = ((mes.getDay() + 6) % 7) + 1;
      caja.append(b);
    }
    const delDia = citas.filter((c) => c.fecha === dia);
    $('#titulo-dia').textContent = `Citas del ${new Date(`${dia}T12:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'long' })}`;
    $('#lista').replaceChildren(...(delDia.length ? delDia.map(tarjeta) : [crear('p', 'No hay citas este día.')]));
  }

  const mover = (n) => () => { mes.setMonth(mes.getMonth() + n); dia = mes.toLocaleDateString('sv-SE'); citas = []; pintar(); cargar(); };
  $('#antes').onclick = mover(-1);
  $('#despues').onclick = mover(1);
  document.addEventListener('sesion', cargar);
  pintar(); cargar();
})();

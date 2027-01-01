(() => {
  const $ = (s) => document.querySelector(s);
  const crear = (tipo, texto, clase) => Object.assign(document.createElement(tipo), { textContent: texto, className: clase || '' });
  const boton = (texto, accion, clase) => Object.assign(crear('button', texto, clase), { type: 'button', onclick: accion });
  const hora = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'a.m.' : 'p.m.'}`;
  const reloj = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const minutos = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const iso = (d) => d.toLocaleDateString('sv-SE');
  const fechaDe = (f) => new Date(`${f}T12:00`);
  const masDias = (f, n) => { const d = fechaDe(f); d.setDate(d.getDate() + n); return iso(d); };
  const lunes = (f) => masDias(f, -((fechaDe(f).getDay() + 6) % 7));
  const largo = (f) => fechaDe(f).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
  let mes = fechaDe(`${hoy.slice(0, 7)}-01`), dia = hoy, citas = [], especiales = [], turno = 0;

  async function api(ruta, method = 'GET', datos) {
    const r = await fetch(ruta, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${window.cuenta.token()}` },
      body: datos && JSON.stringify(datos)
    });
    const res = await r.json();
    if (!r.ok) throw Object.assign(new Error(res.error), res);
    return res;
  }

  async function cargar() {
    const actual = ++turno;
    const primero = iso(mes);
    const desde = lunes(primero);
    const ultimo = iso(new Date(mes.getFullYear(), mes.getMonth() + 1, 0, 12));
    const hasta = masDias(lunes(ultimo), 6);
    try {
      const res = await api(`/api/admin/citas?desde=${desde}&hasta=${hasta}`);
      if (actual !== turno) return;
      ({ citas, dias: especiales } = res);
      $('#aviso').textContent = '';
    } catch (e) {
      if (actual !== turno) return;
      citas = []; especiales = [];
      $('#aviso').textContent = e.message;
    }
    pintar();
  }

  function tarjeta(c, conFecha) {
    const caja = crear('div', '', 'cita');
    const p = c.clientas;
    const quien = c.contacto || `${p.nombre} ${p.apellido} · ${p.telefono}`;
    const estado = { pendiente: 'Pendiente', asistio: 'Asistió ✓', no_asistio: 'No asistió', cancelada: 'Cancelada' }[c.estado];
    caja.append(
      crear('strong', `${conFecha ? `${largo(c.fecha)}, ` : ''}${hora(c.inicio)} a ${hora(c.fin)} · ${estado}`),
      crear('p', quien),
      crear('p', `${c.servicios} · Personas: ${c.personas}`)
    );
    if (conFecha) return caja;
    if (c.estado === 'cancelada') {
      const tel = quien.match(/\d{10}/)?.[0];
      const texto = `Hola, tuvimos que cancelar tu cita del ${largo(c.fecha)} a las ${hora(c.inicio)}. ¿Buscamos otro horario?`;
      if (tel) caja.append(Object.assign(crear('a', 'Avisar por WhatsApp'), { href: `https://wa.me/52${tel}?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }));
      return caja;
    }
    const cambiar = async (method, datos) => {
      try { await api(`/api/admin/citas/${c.id}`, method, datos); await cargar(); }
      catch (e) { $('#aviso').textContent = e.message; }
    };
    const acciones = crear('div', '', 'fila');
    if (c.fecha <= hoy) {
      acciones.append(boton('Asistió', () => cambiar('PATCH', { estado: 'asistio' })), boton('No asistió', () => cambiar('PATCH', { estado: 'no_asistio' })));
    }
    acciones.append(boton('Cancelar cita', (e) => {
      if (e.target.textContent !== '¿Confirmar cancelación?') return (e.target.textContent = '¿Confirmar cancelación?');
      cambiar('DELETE');
    }));
    caja.append(acciones);
    return caja;
  }

  function pintar() {
    $('#titulo-mes').textContent = mes.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
    const caja = $('#calendario');
    caja.replaceChildren(...['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map((d) => crear('b', d)));
    const activas = citas.filter((c) => c.estado !== 'cancelada');
    const total = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
    for (let i = 1; i <= total; i++) {
      const f = iso(new Date(mes.getFullYear(), mes.getMonth(), i, 12));
      const n = activas.filter((c) => c.fecha === f).length;
      const esp = especiales.find((d) => d.fecha === f);
      const b = boton(n ? `${i} (${n})` : String(i), () => { dia = f; pintar(); menu(); },
        `${n ? 'con-citas' : ''} ${esp ? (esp.cierre ? 'corto' : 'libre') : ''} ${f === dia ? 'elegido' : ''}`);
      if (i === 1) b.style.gridColumnStart = ((mes.getDay() + 6) % 7) + 1;
      caja.append(b);
    }
    const llenar = (donde, lista, conFecha, vacio) =>
      $(donde).replaceChildren(...(lista.length ? lista.map((c) => tarjeta(c, conFecha)) : [crear('p', vacio)]));
    const inicio = lunes(dia), fin = masDias(inicio, 6);
    $('#titulo-dia').textContent = `Citas del ${largo(dia)}`;
    llenar('#lista', citas.filter((c) => c.fecha === dia), false, 'No hay citas este día.');
    llenar('#lista-semana', activas.filter((c) => c.fecha >= inicio && c.fecha <= fin), true, 'No hay citas esta semana.');
  }

  // Ventana de la fecha elegida
  const ventana = $('#dia');
  function vista(mensaje, ...elementos) {
    ventana.querySelector('h3').textContent = largo(dia);
    ventana.querySelector('.mensaje').textContent = mensaje;
    ventana.querySelector('.contenido').replaceChildren(...elementos);
    if (!ventana.open) ventana.showModal();
  }
  const especial = () => especiales.find((d) => d.fecha === dia);

  function menu() {
    const esp = especial();
    const estado = !esp ? '' : esp.cierre ? `Horario especial: ${hora(esp.abre)} a ${hora(esp.cierre)}` : 'Marcado como día no laborable';
    vista(estado,
      boton('Agendar cita', formCita, 'principal'),
      boton('Modificar horario', formHorario),
      boton('No trabajo', () => vista('¿Seguro que no trabajas este día? Se cerrarán todos los horarios.',
        boton('Sí, no trabajo', () => guardar({ abre: 0, cierre: 0 }), 'principal'), boton('No, regresar', menu))),
      ...(esp ? [boton('Volver al horario normal', () => guardar({ normal: true }))] : []));
  }

  function campo(texto, nombre, atributos) {
    const label = crear('label', texto);
    const input = document.createElement('input');
    Object.entries({ name: nombre, ...atributos }).forEach(([k, v]) => input.setAttribute(k, v));
    label.append(input);
    return label;
  }
  function formulario(campos, texto, enviar) {
    const form = crear('form', '', 'campos');
    form.append(...campos, Object.assign(crear('button', texto, 'principal ancho'), { type: 'submit' }));
    form.onsubmit = (e) => { e.preventDefault(); enviar(Object.fromEntries(new FormData(form))); };
    vista('', form, boton('Regresar', menu));
  }

  function formCita() {
    const cantidad = (texto, k) => campo(texto, k, { type: 'number', min: 0, max: 4, value: 0 });
    const nombre = campo('Nombre', 'nombre', { required: '', maxlength: 50 });
    const telefono = campo('Teléfono (opcional)', 'telefono', { type: 'tel' });
    nombre.className = telefono.className = 'ancho';
    formulario([nombre, telefono, campo('Hora', 'hora', { type: 'time', required: '' }),
      campo('Personas', 'personas', { type: 'number', min: 1, max: 4, value: 1 }),
      cantidad('Manicure', 'manicure'), cantidad('Pedicure', 'pedicure'), cantidad('Acrílicas', 'acrilicas')],
    'Agendar', async (datos) => {
      try {
        await api('/api/admin/citas', 'POST', { ...datos, fecha: dia, inicio: minutos(datos.hora) });
        ventana.close();
        await cargar();
        $('#aviso').textContent = 'Cita agendada.';
      } catch (e) { ventana.querySelector('.mensaje').textContent = e.message; }
    });
  }

  function formHorario() {
    const esp = especial();
    const actual = esp?.cierre ? esp : { abre: 420, cierre: 1350 };
    formulario([campo('Abro a las', 'abre', { type: 'time', required: '', value: reloj(actual.abre) }),
      campo('Cierro a las', 'cierre', { type: 'time', required: '', value: reloj(actual.cierre) })],
    'Guardar horario', (d) => guardar({ abre: minutos(d.abre), cierre: minutos(d.cierre) }));
  }

  async function guardar(cambio, confirmar) {
    try {
      const res = await api('/api/admin/dias', 'PUT', { ...cambio, fecha: dia, confirmar });
      ventana.close();
      await cargar();
      $('#aviso').textContent = `Guardado. Citas canceladas: ${res.canceladas}.`;
    } catch (e) {
      if (e.confirmar) {
        return vista(e.message, boton('Sí, cancelar citas', () => guardar(cambio, true), 'principal'), boton('No, regresar', menu));
      }
      ventana.querySelector('.mensaje').textContent = e.message || 'No se pudo guardar.';
    }
  }

  ventana.querySelector('.cerrar').onclick = () => ventana.close();
  const mover = (n) => () => { mes.setMonth(mes.getMonth() + n); dia = iso(mes); citas = []; especiales = []; pintar(); cargar(); };
  $('#antes').onclick = mover(-1);
  $('#despues').onclick = mover(1);
  document.addEventListener('sesion', cargar);
  pintar(); cargar();
})();

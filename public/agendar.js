(() => {
  const $ = (s) => document.querySelector(s);
  const nombres = { manicure: 'Manicure SPA', pedicure: 'Pedicure SPA', acrilicas: 'Uñas Acrílicas' };
  const minutos = { manicure: 210, pedicure: 210, acrilicas: 270 };
  const cantidad = { manicure: 0, pedicure: 0, acrilicas: 0 };
  const pedido = new URLSearchParams(location.search).get('s');
  if (pedido in cantidad) cantidad[pedido] = 1;

  const iso = (d) => d.toLocaleDateString('sv-SE');
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Cancun' });
  const tope = iso(new Date(Date.parse(hoy) + 31 * 864e5 + 43200000));
  const hora = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'a.m.' : 'p.m.'}`;
  const largo = (f) => new Date(`${f}T12:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long' });
  const boton = (texto, accion) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = texto; b.onclick = accion;
    return b;
  };

  let mes = new Date(`${hoy.slice(0, 7)}-01T12:00`), fecha = null, cerrados = [], inicio = null, consulta = 0;

  async function api(ruta, method = 'GET', datos) {
    const token = window.cuenta.token();
    const r = await fetch(ruta, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: datos && JSON.stringify(datos)
    });
    const res = await r.json();
    if (!r.ok) throw Object.assign(new Error(res.error), { status: r.status });
    return res;
  }

  function resumen(mensaje) {
    const total = Object.keys(cantidad).reduce((t, k) => t + cantidad[k] * minutos[k], 0);
    $('#resumen').textContent = mensaje || (inicio !== null
      ? `${largo(fecha)}, ${hora(inicio)} a ${hora(inicio + total)}`
      : total ? `Duración máxima: ${Math.floor(total / 60)} h ${total % 60} min` : '');
    $('#agendar').disabled = inicio === null;
    return total;
  }

  function servicios() {
    $('#servicios-cita').replaceChildren(...Object.keys(cantidad).map((k) => {
      const fila = document.createElement('div');
      fila.className = 'fila';
      const cambiar = (n) => () => { cantidad[k] = Math.min(Math.max(cantidad[k] + n, 0), 4); servicios(); horas(); };
      fila.append(nombres[k], boton('−', cambiar(-1)), String(cantidad[k]), boton('+', cambiar(1)));
      return fila;
    }));
  }

  function calendario() {
    const caja = $('#calendario');
    $('#titulo-mes').textContent = mes.toLocaleDateString('es-MX', { month: 'long', year: 'numeric' });
    caja.replaceChildren(...['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'].map((d) => Object.assign(document.createElement('b'), { textContent: d })));
    const dias = new Date(mes.getFullYear(), mes.getMonth() + 1, 0).getDate();
    for (let i = 1; i <= dias; i++) {
      const f = iso(new Date(mes.getFullYear(), mes.getMonth(), i, 12));
      const b = boton(i, () => { fecha = f; calendario(); horas(); });
      b.disabled = f < hoy || f > tope || cerrados.includes(f);
      if (f === fecha) b.className = 'elegido';
      if (i === 1) b.style.gridColumnStart = ((mes.getDay() + 6) % 7) + 1;
      caja.append(b);
    }
    $('#antes').disabled = iso(mes).slice(0, 7) <= hoy.slice(0, 7);
    $('#despues').disabled = iso(mes).slice(0, 7) >= tope.slice(0, 7);
  }

  async function horas() {
    const turno = ++consulta;
    const caja = $('#horas');
    inicio = null;
    const total = resumen();
    if (!total || !fecha) return (caja.textContent = 'Primero elige servicio y día.');
    caja.textContent = 'Buscando horarios…';
    try {
      const { horarios } = await api(`/api/horarios?${new URLSearchParams({ fecha, ...cantidad })}`);
      if (turno !== consulta) return;
      caja.replaceChildren(...horarios.map((t) => {
        const b = boton(hora(t), () => {
          inicio = t;
          caja.querySelector('.elegido')?.classList.remove('elegido');
          b.className = 'elegido';
          resumen();
        });
        return b;
      }));
      if (!horarios.length) caja.textContent = 'No hay horario suficiente ese día. Prueba otro día o menos servicios.';
    } catch (e) {
      if (turno === consulta) caja.textContent = e.message;
    }
  }

  async function misCitas() {
    if (!window.cuenta.token()) return;
    try {
      const { citas } = await api('/api/citas');
      $('#mis-citas').hidden = !citas.length;
      $('#mis-citas div').replaceChildren(...citas.map((c) => {
        const fila = document.createElement('div');
        fila.className = 'fila';
        if (c.estado === 'cancelada') {
          fila.textContent = `${largo(c.fecha)}, ${hora(c.inicio)}: CANCELADA por el salón`;
          return fila;
        }
        fila.append(`${largo(c.fecha)}, ${hora(c.inicio)}: ${c.servicios}`, boton('Cancelar', async (e) => {
          const b = e.target;
          if (b.textContent === 'Cancelar') return (b.textContent = '¿Seguro?');
          await api(`/api/citas/${c.id}`, 'DELETE');
          misCitas(); horas();
        }));
        return fila;
      }));
    } catch { $('#mis-citas').hidden = true; }
  }

  $('#antes').onclick = () => { mes.setMonth(mes.getMonth() - 1); calendario(); };
  $('#despues').onclick = () => { mes.setMonth(mes.getMonth() + 1); calendario(); };
  document.addEventListener('sesion', misCitas);

  $('#agendar').onclick = async () => {
    if (!window.cuenta.token()) return window.cuenta.pedir('Para apartar tu cita crea tu cuenta o inicia sesión. Después pulsa Agendar cita.');
    $('#agendar').disabled = true;
    const personas = $('#personas').value;
    try {
      const { cita } = await api('/api/citas', 'POST', { fecha, inicio, personas, ...cantidad });
      const texto = `Hola, me gustaría agendar una cita para ${cita.servicios}.\nFecha: ${largo(fecha)}\nHora: ${hora(inicio)}\nPersonas: ${personas}`;
      await horas();
      resumen('Horario apartado. Envía el mensaje de WhatsApp para confirmarlo.');
      misCitas();
      location.href = `https://wa.me/529983475817?text=${encodeURIComponent(texto)}`;
    } catch (e) {
      if (e.status === 409) await horas();
      resumen(e.message);
    }
  };

  servicios(); calendario(); horas(); misCitas();
  api('/api/cerrados').then((r) => { cerrados = r.cerrados; calendario(); }).catch(() => {});
})();

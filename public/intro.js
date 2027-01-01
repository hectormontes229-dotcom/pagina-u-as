(() => {
  const guardado = {
    get: () => { try { return localStorage.getItem('sesion'); } catch { return null; } },
    set: (v) => { try { v ? localStorage.setItem('sesion', v) : localStorage.removeItem('sesion'); } catch {} }
  };
  let sesion = guardado.get(), clienta = null, destino = null, modo = 'registro', espera;

  document.body.insertAdjacentHTML('afterbegin', `
  <div id="bienvenida" hidden>
    <div class="logo" role="img" aria-label="Logo AG"><span class="capa trazo"></span><span class="capa estrellas"></span></div>
    <form id="cuenta" hidden>
      <h2></h2><p class="motivo"></p>
      <label data-en="registro perfil">Nombre <input name="nombre" autocomplete="given-name" maxlength="50"></label>
      <label data-en="registro perfil">Apellido <input name="apellido" autocomplete="family-name" maxlength="50"></label>
      <label data-en="registro entrar perfil">Teléfono (10 dígitos) <input name="telefono" type="tel" autocomplete="tel-national" maxlength="18"></label>
      <label data-en="registro entrar">PIN de 6 dígitos <input name="pin" type="password" inputmode="numeric" pattern="\\d{6}" maxlength="6"></label>
      <p class="error" role="alert"></p>
      <a class="admin" href="admin.html" hidden>Panel de administración</a>
      <button class="principal"></button>
      <button type="button" class="enlace cambiar"></button>
      <button type="button" class="enlace salir">Cerrar sesión</button>
      <button type="button" class="enlace cerrar"></button>
    </form>
  </div>`);
  document.querySelector('header').insertAdjacentHTML('beforeend', '<button type="button" class="perfil"></button>');

  const capa = document.getElementById('bienvenida');
  const form = document.getElementById('cuenta');
  const $ = (s) => form.querySelector(s);

  const textos = {
    registro: ['Club de clientas', 'Crea tu cuenta. El PIN protege tus datos.', 'Crear cuenta', 'Ya tengo cuenta'],
    entrar: ['Hola de nuevo', 'Entra con tu teléfono y PIN.', 'Entrar', 'Crear una cuenta'],
    perfil: ['Mi perfil', 'Para cambiar tu teléfono, pídelo en el salón.', 'Guardar cambios', '']
  };

  function mostrar(nuevo, motivo) {
    modo = nuevo;
    const [titulo, texto, boton, cambiar] = textos[modo];
    $('h2').textContent = titulo;
    $('.motivo').textContent = motivo || texto;
    $('.principal').textContent = boton;
    $('.cambiar').textContent = cambiar;
    $('.cambiar').hidden = !cambiar;
    $('.salir').hidden = modo !== 'perfil';
    $('.admin').hidden = modo !== 'perfil' || clienta?.rol !== 'admin';
    if (modo === 'perfil') visitas();
    $('.cerrar').textContent = modo === 'perfil' ? 'Volver' : 'Continuar sin registrarme';
    $('.error').textContent = '';
    form.querySelectorAll('[data-en]').forEach((l) => {
      l.hidden = !l.dataset.en.includes(modo);
      const i = l.querySelector('input');
      i.disabled = l.hidden;
      i.required = !l.hidden;
    });
    if (modo === 'perfil') ['nombre', 'apellido', 'telefono'].forEach((k) => (form[k].value = clienta?.[k] || ''));
    form.telefono.readOnly = modo === 'perfil';
    form.hidden = false;
    capa.classList.add('con-form');
    abrir();
  }
  const visitas = () => {
    if (clienta) $('.motivo').textContent = `Citas a las que has asistido: ${clienta.visitas}. Para cambiar tu teléfono, pídelo en el salón.`;
    api('/api/citas', 'GET').then(({ citas }) => {
      const lineas = citas.map((c) => `${c.fecha.split('-').reverse().join('/')}: ${c.servicios}${c.estado === 'cancelada' ? ' (CANCELADA por el salón)' : ''}`);
      if (modo === 'perfil' && lineas.length) $('.motivo').textContent += `\nTus citas:\n${lineas.join('\n')}`;
    }).catch(() => {});
  };
  const abrir = () => { capa.hidden = false; document.body.style.overflow = 'hidden'; };
  const cerrar = () => { clearTimeout(espera); capa.hidden = true; document.body.style.overflow = ''; };

  function pintar() {
    document.querySelector('.perfil').textContent = sesion ? clienta?.nombre || 'Mi perfil' : 'Iniciar sesión';
    // La administradora entra directo a su panel
    try {
      if (location.search.includes('ver=1')) sessionStorage.setItem('ver', '1');
      if (clienta?.rol === 'admin' && document.querySelector('.hero') && !sessionStorage.getItem('ver')) {
        setTimeout(() => location.replace('admin.html'), document.getElementById('bienvenida').hidden ? 0 : 3200);
      }
    } catch {}
    // El panel solo se muestra con una sesión de administración
    const enPanel = !!document.querySelector('.panel');
    if (enPanel) {
      document.querySelector('.panel').hidden = clienta?.rol !== 'admin';
      if (!sesion || (clienta && clienta.rol !== 'admin')) location.replace('index.html');
    }
    const saludo = document.querySelector('.saludo');
    if (saludo) saludo.textContent = clienta ? `Hola, ${clienta.nombre}` : 'Bienvenida';
  }

  async function api(ruta, method, datos) {
    const r = await fetch(ruta, {
      method,
      headers: { 'Content-Type': 'application/json', ...(sesion && { Authorization: `Bearer ${sesion}` }) },
      body: datos && JSON.stringify(datos)
    });
    const res = await r.json();
    if (!r.ok) throw Object.assign(new Error(res.error), { status: r.status });
    return res;
  }
  const olvidar = () => { sesion = clienta = null; guardado.set(null); pintar(); };

  window.cuenta = { token: () => sesion, pedir: (m) => mostrar('registro', m) };
  addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
  pintar();
  if (sesion) api('/api/perfil', 'GET').then((r) => { clienta = r.clienta; pintar(); })
    .catch((e) => { if (e.status === 401) olvidar(); });

  // Intro al abrir o recargar el inicio
  const recarga = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  if (document.querySelector('.hero') && (recarga || !document.referrer.startsWith(location.origin))) {
    abrir();
    espera = setTimeout(() => (sesion ? cerrar() : mostrar('registro')), 3200);
  }

  document.querySelector('.perfil').onclick = async () => {
    if (sesion) {
      try { clienta = (await api('/api/perfil', 'GET')).clienta; } catch (e) { if (e.status === 401) olvidar(); }
    }
    mostrar(sesion ? 'perfil' : 'entrar');
  };
  document.addEventListener('click', (e) => {
    const enlace = e.target.closest('a[href*="wa.me"]');
    if (!enlace) return;
    if (enlace.textContent.includes('Agendar')) {
      e.preventDefault();
      const s = location.pathname.match(/manicure|pedicure|acrilicas/)?.[0];
      location.href = `agendar.html${s ? `?s=${s}` : ''}`;
      return;
    }
    if (sesion) return;
    e.preventDefault();
    destino = enlace.href;
    mostrar('registro', 'Para escribirnos crea tu cuenta o inicia sesión.');
  });
  $('.cambiar').onclick = () => mostrar(modo === 'registro' ? 'entrar' : 'registro');
  $('.cerrar').onclick = () => { destino = null; cerrar(); };
  $('.salir').onclick = () => {
    sesion = clienta = null;
    guardado.set(null);
    try { sessionStorage.removeItem('ver'); } catch {}
    location.replace('index.html');
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    $('.principal').disabled = true;
    $('.error').textContent = '';
    try {
      const datos = Object.fromEntries(new FormData(form));
      const r = modo === 'perfil'
        ? await api('/api/perfil', 'PUT', datos)
        : await api(modo === 'entrar' ? '/api/login' : '/api/registro', 'POST', datos);
      if (r.sesion) { sesion = r.sesion; guardado.set(sesion); }
      clienta = r.clienta;
      pintar();
      form.reset();
      cerrar();
      document.dispatchEvent(new Event('sesion'));
      if (destino) location.href = destino;
      else if (modo !== 'perfil') {
        // Administración va a su panel; clientas al inicio (o siguen agendando)
        const pagina = clienta.rol === 'admin' ? 'admin.html' : 'index.html';
        const agendando = clienta.rol !== 'admin' && location.pathname.endsWith('agendar.html');
        try { sessionStorage.removeItem('ver'); } catch {}
        if (!agendando && !document.querySelector(pagina === 'index.html' ? '.hero' : '.panel')) location.replace(pagina);
        else if (clienta.rol === 'admin') pintar();
      }
    } catch (err) {
      if (modo === 'perfil' && err.status === 401) { olvidar(); mostrar('entrar', err.message); }
      else $('.error').textContent = err.message || 'No hay conexión.';
    } finally {
      $('.principal').disabled = false;
    }
  };
})();

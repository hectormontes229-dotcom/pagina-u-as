(() => {
  const registrada = () => { try { return localStorage.getItem('registrada') === '1'; } catch { return false; } };

  document.body.insertAdjacentHTML('afterbegin', `
  <div id="bienvenida" hidden>
    <div class="logo" role="img" aria-label="Logo AG">
      <span class="capa trazo"></span><span class="capa estrellas"></span>
    </div>
    <form id="registro" hidden>
      <h2>Club de clientas</h2>
      <p class="motivo">Regístrate para nuestro programa de fidelidad.</p>
      <label>Nombre <input name="nombre" autocomplete="given-name" required maxlength="50"></label>
      <label>Apellido <input name="apellido" autocomplete="family-name" required maxlength="50"></label>
      <label>Teléfono (10 dígitos) <input name="telefono" type="tel" autocomplete="tel-national" required maxlength="18"></label>
      <p class="aviso">Usaremos tus datos solo para el programa de fidelidad.</p>
      <p class="error" role="alert"></p>
      <button>Entrar</button>
      <button type="button" class="omitir">Continuar sin registrarme</button>
    </form>
  </div>`);

  const capa = document.getElementById('bienvenida');
  const form = document.getElementById('registro');
  let destino = null; // enlace de WhatsApp pendiente
  let espera;

  const abrir = () => { capa.hidden = false; document.body.style.overflow = 'hidden'; };
  const cerrar = () => { clearTimeout(espera); capa.hidden = true; document.body.style.overflow = ''; };
  const pedirRegistro = () => { form.hidden = false; capa.classList.add('con-form'); };

  // Intro al abrir o recargar el inicio (no al volver desde un servicio)
  const inicio = !!document.querySelector('.hero');
  const recarga = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  const interna = document.referrer.startsWith(location.origin);
  if (inicio && (recarga || !interna)) {
    abrir();
    espera = setTimeout(registrada() ? cerrar : pedirRegistro, 3200);
  }

  // WhatsApp solo para clientas registradas
  document.addEventListener('click', (e) => {
    const enlace = e.target.closest('a[href*="wa.me"]');
    if (!enlace || registrada()) return;
    e.preventDefault();
    destino = enlace.href;
    form.querySelector('.motivo').textContent = 'Para agendar tu cita primero regístrate.';
    form.querySelector('.omitir').textContent = 'Volver a la página';
    abrir();
    pedirRegistro();
  });

  form.querySelector('.omitir').onclick = () => { destino = null; cerrar(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const error = form.querySelector('.error');
    const boton = form.querySelector('button');
    error.textContent = '';
    boton.disabled = true;
    try {
      const r = await fetch('/api/clientas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      const datos = await r.json();
      if (!r.ok) throw new Error(datos.error);
      try { localStorage.setItem('registrada', '1'); } catch {}
      cerrar();
      if (destino) location.href = destino;
    } catch (err) {
      error.textContent = err.message || 'No hay conexión. Intenta de nuevo.';
    } finally {
      boton.disabled = false;
    }
  };
})();

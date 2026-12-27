(() => {
  const capa = document.getElementById('bienvenida');
  const form = document.getElementById('registro');
  const leer = () => { try { return localStorage.getItem('registrada') || sessionStorage.getItem('omitir'); } catch { return null; } };
  const guardar = (almacen, k) => { try { window[almacen].setItem(k, '1'); } catch {} };
  if (leer() || location.hash) return;

  const cerrar = () => { capa.hidden = true; document.body.style.overflow = ''; };
  capa.hidden = false;
  document.body.style.overflow = 'hidden';
  setTimeout(() => { form.hidden = false; capa.classList.add('con-form'); }, 3200);

  form.querySelector('.omitir').onclick = () => { guardar('sessionStorage', 'omitir'); cerrar(); };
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
      guardar('localStorage', 'registrada');
      cerrar();
    } catch (err) {
      error.textContent = err.message || 'No hay conexión. Intenta de nuevo.';
    } finally {
      boton.disabled = false;
    }
  };
})();

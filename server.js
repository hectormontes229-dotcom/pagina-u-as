import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// Solo se publica la carpeta public (el código del servidor queda privado)
app.use(express.static(path.join(__dirname, 'public')));

// Máximo 5 MB y solo imágenes
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    cb(null, ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype))
});

// Sin clave, cualquiera podría gastar tu cuota de Gemini
function soloAdmin(req, res, next) {
  const clave = process.env.ADMIN_KEY;
  if (!clave || req.get('x-admin-key') !== clave) {
    return res.status(401).json({ error: 'No autorizado' });
  }
  next();
}

// Si falta la API key, la página sigue funcionando
const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

const PROMPT = `Analiza esta imagen de uñas para un trabajo de manicura/pedicura.
Da un diagnóstico estructurado con:
1. Paleta de colores: nombres aproximados y códigos HEX.
2. Estilo o técnica (francés, baby boomer, ojo de gato, etc.).
3. Dificultad: baja, media o alta.
4. Insumos sugeridos para recrear el diseño.`;

app.post('/api/analizar-unas', soloAdmin, upload.single('imagen'), async (req, res) => {
  if (!ai) return res.status(503).json({ error: 'El análisis no está configurado.' });
  if (!req.file) return res.status(400).json({ error: 'Sube una imagen JPG, PNG o WEBP.' });

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        PROMPT,
        { inlineData: { mimeType: req.file.mimetype, data: req.file.buffer.toString('base64') } }
      ]
    });
    res.json({ resultado: response.text });
  } catch (error) {
    console.error('Error al analizar la imagen:', error);
    res.status(500).json({ error: 'Error al procesar la imagen con la IA.' });
  }
});

// Cuentas de clientas (Supabase). La clave secreta vive solo en el servidor
app.set('trust proxy', 1);
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
const scrypt = promisify(crypto.scrypt);
const intentos = new Map();
setInterval(() => intentos.clear(), 15 * 60 * 1000).unref();
const excede = (clave, max) => {
  intentos.set(clave, (intentos.get(clave) || 0) + 1);
  return intentos.get(clave) > max;
};

async function tabla(consulta, method = 'GET', body, nombre = 'clientas') {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${nombre}?${consulta}`, {
    method,
    headers: { apikey: SUPABASE_SECRET_KEY, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body && JSON.stringify(body)
  });
  if (!r.ok) throw Object.assign(new Error(await r.text()), { status: r.status });
  return r.json();
}

// Sesión firmada: no se puede falsificar desde el navegador
const firma = (texto) => crypto.createHmac('sha256', SUPABASE_SECRET_KEY).update(texto).digest('base64url');
const crearSesion = (id) => {
  const datos = `${id}.${Date.now() + 180 * 864e5}`;
  return `${datos}.${firma(datos)}`;
};
const leerSesion = (req) => {
  const [id, vence, f = ''] = (req.get('authorization') || '').replace('Bearer ', '').split('.');
  const esperada = firma(`${id}.${vence}`);
  const valida = f.length === esperada.length && crypto.timingSafeEqual(Buffer.from(f), Buffer.from(esperada));
  return valida && Number(vence) > Date.now() ? Number(id) : null;
};

const limpiar = (v) => String(v ?? '').trim().slice(0, 50);
const publico = ({ nombre, apellido, telefono }) => ({ nombre, apellido, telefono });
const fallo = (res, codigo, error) => res.status(codigo).json({ error });
const conVisitas = async (fila) => {
  const asistidas = await tabla(`clienta_id=eq.${fila.id}&estado=eq.asistio&select=id`, 'GET', undefined, 'citas');
  return { ...publico(fila), rol: fila.rol, visitas: asistidas.length };
};

const ruta = (fn) => async (req, res) => {
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) return fallo(res, 503, 'Las cuentas aún no están disponibles.');
  if (excede(req.ip, 60)) return fallo(res, 429, 'Demasiados intentos. Prueba en 15 minutos.');
  try {
    await fn(req, res);
  } catch (error) {
    console.error('Error de cuentas:', error);
    fallo(res, 500, 'Algo salió mal. Intenta de nuevo.');
  }
};

function credenciales(req) {
  const telefono = String(req.body?.telefono ?? '').replace(/\D/g, '').replace(/^52(?=\d{10}$)/, '');
  const pin = String(req.body?.pin ?? '');
  return telefono.length === 10 && /^\d{6}$/.test(pin) ? { telefono, pin } : null;
}

const json = express.json({ limit: '2kb' });
const REPETIDO = 'Ese número ya tiene una cuenta. Inicia sesión.';

app.post('/api/registro', json, ruta(async (req, res) => {
  const c = credenciales(req);
  const nombre = limpiar(req.body?.nombre);
  const apellido = limpiar(req.body?.apellido);
  if (!c || !nombre || !apellido) return fallo(res, 400, 'Revisa tus datos: teléfono de 10 dígitos y PIN de 6.');

  const sal = crypto.randomBytes(16).toString('hex');
  const pin_hash = `${sal}:${(await scrypt(c.pin, sal, 32)).toString('hex')}`;
  const datos = { nombre, apellido, telefono: c.telefono, pin_hash, rol: 'clienta' };

  const [previa] = await tabla(`telefono=eq.${c.telefono}&select=pin_hash`);
  if (previa?.pin_hash) return fallo(res, 409, REPETIDO);
  let filas;
  try {
    // Una cuenta sin PIN (anterior o restablecida por el salón) puede crear uno
    filas = previa
      ? await tabla(`telefono=eq.${c.telefono}&pin_hash=is.null`, 'PATCH', datos)
      : await tabla('', 'POST', datos);
  } catch (error) {
    if (error.status === 409) return fallo(res, 409, REPETIDO);
    throw error;
  }
  if (!filas.length) return fallo(res, 409, REPETIDO);
  res.json({ sesion: crearSesion(filas[0].id), clienta: await conVisitas(filas[0]) });
}));

app.post('/api/login', json, ruta(async (req, res) => {
  const c = credenciales(req);
  if (!c) return fallo(res, 400, 'Escribe tu teléfono de 10 dígitos y tu PIN de 6.');
  if (excede(`tel:${c.telefono}`, 5)) return fallo(res, 429, 'Demasiados intentos. Prueba en 15 minutos.');

  const [fila] = await tabla(`telefono=eq.${c.telefono}&select=*`);
  const [sal, hash] = (fila?.pin_hash || '').split(':');
  const ok = hash && crypto.timingSafeEqual(await scrypt(c.pin, sal, 32), Buffer.from(hash, 'hex'));
  if (!ok) return fallo(res, 401, 'Teléfono o PIN incorrectos.');
  intentos.delete(`tel:${c.telefono}`);
  res.json({ sesion: crearSesion(fila.id), clienta: await conVisitas(fila) });
}));

app.get('/api/perfil', ruta(async (req, res) => {
  const id = leerSesion(req);
  const [fila] = id ? await tabla(`id=eq.${id}&select=*`) : [];
  if (!fila) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  res.json({ clienta: await conVisitas(fila) });
}));

app.put('/api/perfil', json, ruta(async (req, res) => {
  const id = leerSesion(req);
  if (!id) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  const nombre = limpiar(req.body?.nombre);
  const apellido = limpiar(req.body?.apellido);
  if (!nombre || !apellido) return fallo(res, 400, 'Escribe tu nombre y apellido.');
  const [fila] = await tabla(`id=eq.${id}`, 'PATCH', { nombre, apellido });
  if (!fila) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  res.json({ clienta: await conVisitas(fila) });
}));

// Citas: minutos desde medianoche, hora de Cancún
const SERVICIOS = { manicure: ['Manicure SPA', 210], pedicure: ['Pedicure SPA', 210], acrilicas: ['Uñas Acrílicas', 270] };
const ABRE = 7 * 60, CIERRA = 22 * 60 + 30, ESPACIO = 10;
const ahora = () => {
  const [fecha, hora] = new Date().toLocaleString('sv-SE', { timeZone: 'America/Cancun' }).split(' ');
  const [h, m] = hora.split(':').map(Number);
  return { fecha, minutos: h * 60 + m };
};
const fechaValida = (f) => {
  const limite = new Date(Date.parse(ahora().fecha) + 31 * 864e5).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(f) && !isNaN(Date.parse(f)) && f >= ahora().fecha && f <= limite;
};
function pedido(datos) {
  let duracion = 0;
  const partes = [];
  for (const [clave, [nombre, min]] of Object.entries(SERVICIOS)) {
    const n = Math.min(Math.max(parseInt(datos?.[clave]) || 0, 0), 4);
    if (n) { duracion += n * min; partes.push(`${n} x ${nombre}`); }
  }
  return { duracion, servicios: partes.join(', ') };
}
async function libres(fecha, duracion) {
  const ocupadas = await tabla(`fecha=eq.${fecha}&estado=neq.cancelada&select=inicio,fin`, 'GET', undefined, 'citas');
  const [especial] = await tabla(`fecha=eq.${fecha}&select=cierre`, 'GET', undefined, 'dias');
  const cierre = especial ? especial.cierre : CIERRA;
  const inicios = new Set(ocupadas.map((o) => o.fin + ESPACIO));
  for (let t = ABRE; t < CIERRA; t += 30) inicios.add(t);
  const hoy = ahora();
  return [...inicios].sort((a, b) => a - b).filter((t) =>
    t + duracion <= cierre &&
    (fecha > hoy.fecha || t > hoy.minutos) &&
    ocupadas.every((o) => t >= o.fin + ESPACIO || t + duracion + ESPACIO <= o.inicio));
}

app.get('/api/horarios', ruta(async (req, res) => {
  const { duracion } = pedido(req.query);
  const fecha = String(req.query.fecha);
  if (!duracion || !fechaValida(fecha)) return fallo(res, 400, 'Elige un servicio y una fecha válida.');
  res.json({ horarios: await libres(fecha, duracion) });
}));

const mias = (id) => tabla(`clienta_id=eq.${id}&estado=in.(pendiente,cancelada)&fecha=gte.${ahora().fecha}&order=fecha,inicio`, 'GET', undefined, 'citas');

app.get('/api/citas', ruta(async (req, res) => {
  const id = leerSesion(req);
  if (!id) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  res.json({ citas: await mias(id) });
}));

app.post('/api/citas', json, ruta(async (req, res) => {
  const id = leerSesion(req);
  if (!id) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  const { duracion, servicios } = pedido(req.body);
  const fecha = String(req.body?.fecha);
  const inicio = Number(req.body?.inicio);
  const personas = Math.min(Math.max(parseInt(req.body?.personas) || 1, 1), 4);
  if (!duracion || !fechaValida(fecha)) return fallo(res, 400, 'Revisa los datos de tu cita.');
  if ((await mias(id)).filter((c) => c.estado === 'pendiente').length >= 2) return fallo(res, 409, 'Ya tienes 2 citas apartadas. Cancela una para agendar otra.');
  const ocupado = 'Ese horario ya no está disponible. Elige otro.';
  if (!(await libres(fecha, duracion)).includes(inicio)) return fallo(res, 409, ocupado);
  try {
    const [cita] = await tabla('', 'POST',
      { clienta_id: id, fecha, inicio, fin: inicio + duracion, personas, servicios }, 'citas');
    res.json({ cita });
  } catch (error) {
    // La base de datos rechaza dos citas empalmadas aunque lleguen a la vez
    if (error.message.includes('23P01')) return fallo(res, 409, ocupado);
    throw error;
  }
}));

app.delete('/api/citas/:id', ruta(async (req, res) => {
  const id = leerSesion(req);
  if (!id) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  await tabla(`id=eq.${Number(req.params.id) || 0}&clienta_id=eq.${id}&estado=eq.pendiente`, 'DELETE', undefined, 'citas');
  res.json({ ok: true });
}));

// Administración: el rol se comprueba en la base de datos en cada petición
const soloRolAdmin = (fn) => ruta(async (req, res) => {
  const id = leerSesion(req);
  const [yo] = id ? await tabla(`id=eq.${id}&select=rol`) : [];
  if (yo?.rol !== 'admin') return fallo(res, 403, 'Solo para administración.');
  await fn(req, res);
});

app.get('/api/admin/citas', soloRolAdmin(async (req, res) => {
  const mes = String(req.query.mes);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return fallo(res, 400, 'Mes no válido.');
  const [a, m] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  const dias = await tabla(`fecha=gte.${mes}-01&fecha=lte.${mes}-${ultimo}`, 'GET', undefined, 'dias');
  res.json({ dias, citas: await tabla(
    `fecha=gte.${mes}-01&fecha=lte.${mes}-${ultimo}&order=fecha,inicio&select=*,clientas(nombre,apellido,telefono)`,
    'GET', undefined, 'citas') });
}));

app.patch('/api/admin/citas/:id', json, soloRolAdmin(async (req, res) => {
  const estado = req.body?.estado;
  if (!['asistio', 'no_asistio', 'pendiente'].includes(estado)) return fallo(res, 400, 'Estado no válido.');
  await tabla(`id=eq.${Number(req.params.id) || 0}&estado=neq.cancelada&fecha=lte.${ahora().fecha}`, 'PATCH', { estado }, 'citas');
  res.json({ ok: true });
}));

app.delete('/api/admin/citas/:id', soloRolAdmin(async (req, res) => {
  await tabla(`id=eq.${Number(req.params.id) || 0}`, 'PATCH', { estado: 'cancelada' }, 'citas');
  res.json({ ok: true });
}));

const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f) && !isNaN(Date.parse(f));

app.get('/api/cerrados', ruta(async (req, res) => {
  const dias = await tabla(`cierre=eq.0&fecha=gte.${ahora().fecha}&select=fecha`, 'GET', undefined, 'dias');
  res.json({ cerrados: dias.map((d) => d.fecha) });
}));

app.post('/api/admin/citas', json, soloRolAdmin(async (req, res) => {
  const { duracion, servicios } = pedido(req.body);
  const fecha = String(req.body?.fecha);
  const inicio = Number(req.body?.inicio);
  const nombre = limpiar(req.body?.nombre);
  const telefono = String(req.body?.telefono ?? '').replace(/\D/g, '').slice(-10);
  const personas = Math.min(Math.max(parseInt(req.body?.personas) || 1, 1), 4);
  if (!duracion || !esFecha(fecha) || !(inicio >= 0 && inicio < 1440) || !nombre) {
    return fallo(res, 400, 'Completa nombre, servicio, fecha y hora.');
  }
  // Si el teléfono ya tiene cuenta, la cita aparece en su perfil
  const [cuenta] = telefono.length === 10 ? await tabla(`telefono=eq.${telefono}&select=id`) : [];
  try {
    await tabla('', 'POST', {
      clienta_id: cuenta?.id ?? null, contacto: `${nombre} · ${telefono || 'sin teléfono'}`,
      fecha, inicio, fin: inicio + duracion, personas, servicios
    }, 'citas');
    res.json({ ok: true });
  } catch (error) {
    if (error.message.includes('23P01')) return fallo(res, 409, 'Se empalma con otra cita (deja 10 minutos entre citas).');
    throw error;
  }
}));

app.put('/api/admin/dias', json, soloRolAdmin(async (req, res) => {
  const { desde, hasta, cierre, confirmar } = req.body || {};
  const total = (Date.parse(hasta) - Date.parse(desde)) / 864e5 + 1;
  const normal = cierre === null;
  if (!esFecha(desde) || !esFecha(hasta) || !(total >= 1 && total <= 366) ||
      !(normal || (Number.isInteger(cierre) && cierre >= 0 && cierre < 1440))) {
    return fallo(res, 400, 'Revisa las fechas y la hora.');
  }
  const rango = `fecha=gte.${desde}&fecha=lte.${hasta}`;
  const limite = normal ? CIERRA : cierre;
  const afectadas = await tabla(`${rango}&estado=eq.pendiente&fin=gt.${limite}&select=id`, 'GET', undefined, 'citas');
  if (afectadas.length && !confirmar) {
    return res.status(409).json({ error: `Tienes ${afectadas.length} cita(s) agendada(s). ¿Desea continuar con la cancelación?`, confirmar: true });
  }
  if (afectadas.length) {
    await tabla(`id=in.(${afectadas.map((c) => c.id)})`, 'PATCH', { estado: 'cancelada' }, 'citas');
  }
  await tabla(rango, 'DELETE', undefined, 'dias');
  if (!normal) {
    const filas = Array.from({ length: total }, (_, i) =>
      ({ fecha: new Date(Date.parse(desde) + i * 864e5).toISOString().slice(0, 10), cierre }));
    await tabla('', 'POST', filas, 'dias');
  }
  res.json({ canceladas: afectadas.length });
}));

// Errores de subida (por ejemplo, imagen demasiado grande)
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error instanceof multer.MulterError ? 400 : 500)
    .json({ error: 'No se pudo recibir la imagen (máximo 5 MB).' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));

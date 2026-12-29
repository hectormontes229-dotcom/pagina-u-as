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

async function tabla(consulta, method = 'GET', body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/clientas?${consulta}`, {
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
  const datos = { nombre, apellido, telefono: c.telefono, pin_hash };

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
  res.json({ sesion: crearSesion(filas[0].id), clienta: publico(filas[0]) });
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
  res.json({ sesion: crearSesion(fila.id), clienta: publico(fila) });
}));

app.get('/api/perfil', ruta(async (req, res) => {
  const id = leerSesion(req);
  const [fila] = id ? await tabla(`id=eq.${id}&select=*`) : [];
  if (!fila) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  res.json({ clienta: publico(fila) });
}));

app.put('/api/perfil', json, ruta(async (req, res) => {
  const id = leerSesion(req);
  if (!id) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  const nombre = limpiar(req.body?.nombre);
  const apellido = limpiar(req.body?.apellido);
  if (!nombre || !apellido) return fallo(res, 400, 'Escribe tu nombre y apellido.');
  const [fila] = await tabla(`id=eq.${id}`, 'PATCH', { nombre, apellido });
  if (!fila) return fallo(res, 401, 'Vuelve a iniciar sesión.');
  res.json({ clienta: publico(fila) });
}));

// Errores de subida (por ejemplo, imagen demasiado grande)
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error instanceof multer.MulterError ? 400 : 500)
    .json({ error: 'No se pudo recibir la imagen (máximo 5 MB).' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));

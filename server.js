import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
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

// Registro de clientas (Supabase). La clave secreta vive solo en el servidor
app.set('trust proxy', 1);
const intentos = new Map();
setInterval(() => intentos.clear(), 15 * 60 * 1000).unref();

app.post('/api/clientas', express.json({ limit: '2kb' }), async (req, res) => {
  const n = (intentos.get(req.ip) || 0) + 1;
  intentos.set(req.ip, n);
  if (n > 10) return res.status(429).json({ error: 'Demasiados intentos. Prueba más tarde.' });

  const nombre = String(req.body?.nombre ?? '').trim().slice(0, 50);
  const apellido = String(req.body?.apellido ?? '').trim().slice(0, 50);
  const telefono = String(req.body?.telefono ?? '').replace(/\D/g, '').replace(/^52(?=\d{10}$)/, '');
  if (!nombre || !apellido || telefono.length !== 10) {
    return res.status(400).json({ error: 'Revisa tu nombre, apellido y teléfono de 10 dígitos.' });
  }

  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    return res.status(503).json({ error: 'El registro aún no está disponible.' });
  }

  try {
    // Si el teléfono ya existe, no se cambian sus datos
    const r = await fetch(`${SUPABASE_URL}/rest/v1/clientas?on_conflict=telefono`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        'Content-Type': 'application/json',
        Prefer: 'resolution=ignore-duplicates,return=minimal'
      },
      body: JSON.stringify({ nombre, apellido, telefono })
    });
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    res.json({ ok: true });
  } catch (error) {
    console.error('Error al guardar clienta:', error);
    res.status(500).json({ error: 'No pudimos guardar tu registro.' });
  }
});

// Errores de subida (por ejemplo, imagen demasiado grande)
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error instanceof multer.MulterError ? 400 : 500)
    .json({ error: 'No se pudo recibir la imagen (máximo 5 MB).' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));

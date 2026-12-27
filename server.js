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

// Errores de subida (por ejemplo, imagen demasiado grande)
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error instanceof multer.MulterError ? 400 : 500)
    .json({ error: 'No se pudo recibir la imagen (máximo 5 MB).' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));

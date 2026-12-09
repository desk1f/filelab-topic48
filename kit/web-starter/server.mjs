import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
// Учебный пример держит один маленький файл в памяти.
const upload = multer({ limits: { fileSize: 1024 * 1024, files: 1 } });
app.use(express.static(path.join(here, 'public')));
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
app.post('/api/inspect', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Выберите файл' });
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(req.file.buffer); }
  catch { return res.status(400).json({ message: 'Нужен текстовый файл UTF-8' }); }
  text = text.replace(/\r\n?/g, '\n');
  const lines = text === '' ? 0 : text.split('\n').length - Number(text.endsWith('\n'));
  res.json({ name: req.file.originalname, bytes: req.file.size, lines });
});
app.use((err, req, res, next) => {
  res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
    .json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'Лимит примера — 1 MiB' : 'Ошибка загрузки файла' });
});
const port = Number(process.env.PORT || 3001);
app.listen(port, '127.0.0.1', () => console.log(`Откройте http://127.0.0.1:${port}`));

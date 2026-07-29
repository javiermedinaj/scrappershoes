import express from 'express';
import path from 'path';
import fs from 'fs/promises';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '2mb' }));

const DATA_DIR = path.join(__dirname);

const BRANDS = {
  puma: {
    name: 'Puma',
    filePatterns: ['puma', 'classproduct'],
    transform: (data) => {
      const products = Array.isArray(data) ? data : data?.data || [];
      return products.map(p => ({
        id: p.id || p.productId || '',
        name: p.name || p.productName || p.c_productName || '',
        price: p.price || p.c_salePrice || p.c_listPrice || p.salePrice || '',
        url: p.url || p.slugUrl || p.link || '',
        image: p.image || p.imageGroups?.[0]?.images?.[0]?.link || ''
      }));
    }
  },
  adidas: {
    name: 'Adidas',
    filePatterns: ['adidas'],
    transform: (data) => {
      let products = [];
      if (Array.isArray(data)) {
        products = data;
      } else if (data && typeof data === 'object') {
        if (data.data && Array.isArray(data.data)) {
          products = data.data;
        } else if (data.id && data.name) {
          products = [data];
        }
      }
      return products.map(p => ({
        id: p.id || p.productId || '',
        name: p.name || p.productName || '',
        price: p.price || p.originalPrice || '',
        originalPrice: p.originalPrice || null,
        currency: p.currency || 'ARS',
        availability: p.availability || null,
        color: p.color || null,
        sizes: p.sizes || [],
        image: p.image || '',
        url: p.url || p.link || '',
        source: p.source || 'desconocido'
      }));
    }
  }
};

async function findBrandFile(brandKey) {
  const brand = BRANDS[brandKey];
  if (!brand) return null;
  
  const entries = await fs.readdir(DATA_DIR, { withFileTypes: true });
  const jsonFiles = entries
    .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.json'))
    .map(e => e.name);
  
  for (const pattern of brand.filePatterns) {
    const found = jsonFiles.find(f => f.toLowerCase().includes(pattern.toLowerCase()));
    if (found) return found;
  }
  return null;
}

function ensureJsonFilename(name) {
  const base = path.basename(name);
  if (!base.toLowerCase().endsWith('.json')) {
    throw new Error('Nombre inválido. Se requiere un .json');
  }
  if (base.includes('..') || base.includes('/') || base.includes('\\')) {
    throw new Error('Nombre inválido');
  }
  return base;
}

app.get('/api/json', async (req, res) => {
  try {
    const entries = await fs.readdir(DATA_DIR, { withFileTypes: true });
    const jsonFiles = entries
      .filter(e => e.isFile() && e.name.toLowerCase().endsWith('.json'))
      .map(e => e.name);

    res.json(jsonFiles);
  } catch (err) {
    res.status(500).json({ error: 'Error listando archivos .json', details: err?.message || String(err) });
  }
});

app.get('/api/brands', (req, res) => {
  res.json(Object.keys(BRANDS).map(key => ({
    key,
    name: BRANDS[key].name
  })));
});

app.get('/api/products/:brand', async (req, res) => {
  const { brand } = req.params;
  const brandKey = brand.toLowerCase();
  
  if (!BRANDS[brandKey]) {
    return res.status(404).json({ error: `Marca '${brand}' no encontrada` });
  }
  
  try {
    const fileName = await findBrandFile(brandKey);
    if (!fileName) {
      return res.status(404).json({ error: `No se encontró archivo para ${brand}` });
    }
    
    const filePath = path.join(DATA_DIR, fileName);
    const raw = await fs.readFile(filePath, 'utf8');
    const data = JSON.parse(raw);
    const products = BRANDS[brandKey].transform(data);
    
    res.json({ brand: brandKey, file: fileName, products });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/json/:name', async (req, res) => {
  try {
    const filename = ensureJsonFilename(req.params.name);
    const filePath = path.join(DATA_DIR, filename);

    const raw = await fs.readFile(filePath, 'utf8');

    // Servimos como JSON si es válido, para que el frontend haga pretty.
    try {
      const parsed = JSON.parse(raw);
      return res.json(parsed);
    } catch {
      // Si no es JSON válido, respondemos texto.
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.send(raw);
    }
  } catch (err) {
    const msg = err?.message || String(err);
    if (msg.includes('No such file')) return res.status(404).json({ error: msg });
    return res.status(400).json({ error: msg });
  }
});

// Opcional: servir el index.html desde el mismo backend.
app.use(express.static(DATA_DIR));

app.listen(PORT, () => {
  console.log(`Express escuchando en http://localhost:${PORT}`);
});

# Puma Price Monitor

Monitor de precios de productos de **Puma Argentina** (zapatillas Speedcat OG).
Hace fetch puro del HTML de la página del producto, parsea el JSON-LD de schema.org
y envía una alerta por email (vía Resend) cuando el precio baja del umbral configurado.

> Sin navegador, sin Playwright, sin Puppeteer — un simple `fetch` basta porque Puma
> renderiza el precio server-side en el HTML.

![Ejemplo de alerta por email](example.png)

---

## Cómo funciona

1. `lib/puma.js` hace `fetch` a cada URL del array `PRODUCT_URLS`.
2. Del HTML extrae el bloque `<script type="application/ld+json">` (schema.org/Product).
3. Devuelve `{ name, price, url }` por cada producto.
4. Si algún `price` es `<= PRECIO_LIMITE`, se envía un mail con el listado.

```
fetch HTML → regex JSON-LD → JSON.parse → { name, price, url }
```

El producto sale del PDP (`/pd/...`), no de la API interna de Salesforce (SLAS),
que requiere token de guest y se evita por completo.

---

## Estructura

```
puma/
├── lib/
│   └── puma.js          Núcleo: fetch + JSON-LD → { name, price, url }
├── api/
│   └── monitor.js       Serverless function para Vercel Cron
├── monitor.js           Entry CLI (local / GitHub Actions)
├── vercel.json          Cron trigger → /api/monitor
├── .github/workflows/
│   └── monitor.yml      Cron cada 12h + ejecución manual
├── adidas/              Scraper de Adidas (aislado, no se usa)
├── legacy/              Scrapers viejos de Puma (Playwright)
└── package.json
```

---

## Variables de entorno

| Variable         | Descripción                         | Default  |
| ---------------- | ----------------------------------- | -------- |
| `RESEND_API_KEY` | API key de Resend (obligatoria)     | —        |
| `MAIL_DESTINO`   | Email al que llegan las alertas     | —        |
| `PRECIO_LIMITE`  | Umbral de precio en ARS             | `130000` |

### Dónde configurarlas

| Plataforma       | Dónde                                                                          |
| ---------------- | ----------------------------------------------------------------------------- |
| **Local**        | Archivo `.env` en la raíz (no se commitea)                                    |
| **Vercel**       | Project Settings → Environment Variables                                     |
| **GitHub Actions** | Repo Settings → Secrets and variables → Actions → New repository secret     |

> El `.env` **nunca** se sube a Git (está en `.gitignore`).
> En Vercel y GitHub Actions se cargan como variables/secretos de cada plataforma.

---

## Uso local

```bash
# Instalar dependencias
npm install

# Ejecutar una vez
node monitor.js --once

# Ejecutar ahora + cron cada 12 horas
node monitor.js
```

Salida esperada:

```
⏰ [29/7/2026, 02:44:12] Ejecutando monitor...
   Monitoreando 4 URL(s).
   → Zapatillas Speedcat OG | $169999 | https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=02
   → Zapatillas Speedcat OG | $169999 | https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=38
💰 Ningún producto bajo $130000. Nada que reportar.
✅ Ejecución única completada.
```

---

## Agregar productos / colores

Editá el array `PRODUCT_URLS` en `lib/puma.js`:

```js
export const PRODUCT_URLS = [
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=02",
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=31",
  // agregá las URLs que quieras
];
```

Se procesan en paralelo; si una falla no frena a las demás, y si hay varias ofertas
se manda **un solo mail** con el listado completo.

---

## Deploy

### Vercel (Cron)

1. Subí el repo a GitHub.
2. Importá el proyecto en [vercel.com](https://vercel.com) (detecta `vercel.json`).
3. Agregá las variables de entorno (`RESEND_API_KEY`, `MAIL_DESTINO`, `PRECIO_LIMITE`).
4. Vercel ejecuta `GET /api/monitor` cada 12 horas según el schedule de `vercel.json`.

> En el plan Hobby, los cron jobs están limitados a **2 por día**. Para `0 */12 * * *`
> (2 veces/día) alcanza; si necesitás más frecuencia pasá a Pro.

### GitHub Actions

El workflow `.github/workflows/monitor.yml` corre cada 12 horas y también a mano
(`workflow_dispatch`). Solo necesita los secrets configurados en el repo.

### Local (permanente)

```bash
node monitor.js   # sin --once: ejecuta ahora y queda corriendo con cron
```

---

## Stack

- **Node.js 20+** (ESM, `fetch` nativo)
- **Resend** para emails
- **node-cron** para schedule local
- **Vercel Cron** / **GitHub Actions** para schedule en la nube
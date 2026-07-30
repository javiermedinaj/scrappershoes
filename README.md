# ScrapperShoes — Monitor de precios

Monitor de precios de zapatillas en **Puma Argentina** y **Adidas Argentina**.
Hace scraping de la página del producto y envía una alerta por email (vía
[Resend](https://resend.com)) cuando el precio baja del umbral configurado.

> Puma se scrapea con `fetch` puro (sin navegador) porque renderiza el precio
> server-side en el HTML. Adidas usa **Akamai Bot Manager** y requiere Chrome
> real con stealth plugin para bypassar el bloqueo anti-bot.

![Ejemplo de alerta por email](example.png)

---

## Monitores

| Marca  | Archivo              | Estrategia                                     | Anti-bot   |
| ------ | -------------------- | ---------------------------------------------- | ---------- |
| Puma   | `monitor.js`         | `fetch` puro + parseo JSON-LD                  | ninguno    |
| Adidas | `adidas_monitor.js`  | Playwright + Chrome real + stealth plugin      | Akamai     |

Ambos devuelven `{ name, price, url }` por producto y notifican por email
si el precio está bajo el umbral.

---

## Estructura

```
puma/
├── lib/
│   ├── puma.js            Núcleo Puma: fetch + JSON-LD → { name, price, url }
│   └── adidas.js          Núcleo Adidas: Playwright + Chrome real (bypass Akamai)
├── .github/workflows/
│   ├── monitor.yml        Cron Puma (cada 12h) + ejecución manual
│   └── adidas.yml        Cron Adidas (cada 12h, +30min) con install de Chrome
├── monitor.js             Entry CLI Puma (local / GitHub Actions)
├── adidas_monitor.js      Entry CLI Adidas (local / GitHub Actions)
├── adidas/
│   └── SCRAPING_ADIDAS.md  Doc técnica del bypass de Akamai
├── legacy/                Scrapers viejos (de referencia, no se usan)
├── README.md
├── example.png
└── package.json
```

---

## Variables de entorno

| Variable                | Descripción                            | Default en código |
| ----------------------- | -------------------------------------- | ------------------ |
| `RESEND_API_KEY`        | API key de Resend (obligatoria)        | —                  |
| `MAIL_DESTINO`          | Email al que llegan las alertas        | —                  |
| `PRECIO_LIMITE`         | Umbral Puma en ARS                     | `130000`           |
| `ADIDAS_PRECIO_LIMITE`  | Umbral Adidas en ARS                   | `130000`           |

### Dónde configurarlas

| Plataforma         | Dónde                                                                        |
| ------------------ | ---------------------------------------------------------------------------- |
| **Local**          | Archivo `.env` en la raíz (no se commitea, está en `.gitignore`)            |
| **GitHub Actions** | Repo → Settings → Secrets and variables → Actions → New repository secret    |

> El `.env` **nunca** se sube a Git. En GitHub Actions se cargan como **secrets**
> y el workflow las inyecta en el proceso con `env:`.

---

## Uso local

```bash
# Instalar dependencias
npm install

# --- Puma ---
node monitor.js --once        # una sola ejecución
node monitor.js               # ahora + cron cada 12h

# --- Adidas (requiere Google Chrome instalado) ---
node adidas_monitor.js --once
node adidas_monitor.js        # ahora + cron cada 12h
```

Salida esperada (Puma):

```
⏰ [29/7/2026, 02:44:12] Ejecutando monitor...
   Monitoreando 4 URL(s).
   → Zapatillas Speedcat OG | $169999 | https://ar.puma.com/.../398846.html?color=02
   → Zapatillas Speedcat OG | $169999 | https://ar.puma.com/.../398846.html?color=38
💰 Ningún producto bajo $130000. Nada que reportar.
✅ Ejecución única completada.
```

Salida esperada (Adidas):

```
⏰ [30/7/2026, 07:56:16] Ejecutando monitor de Adidas...
   Monitoreando 3 URL(s).
🏠 Visitando home de Adidas...
👟 Navegando a https://www.adidas.com.ar/.../JI2063.html...
   → Zapatillas Gazelle Indoor | $179999 | https://www.adidas.com.ar/.../JI2063.html
   → Zapatillas Gazelle Indoor | $101999 | https://www.adidas.com.ar/.../JI2061.html
🚨 ¡1 producto(s) bajo $130000! Enviando mail...
📧 Mail enviado. ID: 3b707ce7-...
✅ Ejecución única completada.
```

---

## Agregar productos / variantes

Editá el array `PRODUCT_URLS` en el `lib/` correspondiente:

```js
// lib/puma.js
export const PRODUCT_URLS = [
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=02",
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=31",
];
```

```js
// lib/adidas.js
export const PRODUCT_URLS = [
  "https://www.adidas.com.ar/zapatillas-gazelle/JI2063.html",
  "https://www.adidas.com.ar/otro-modelo/COD123.html",
];
```

- **Puma** procesa las URLs en paralelo (`Promise.allSettled`).
- **Adidas** procesa en serie (no levanta múltiples Chrome a la vez).
- Si hay varias ofertas se manda **un solo mail** con el listado completo.

---

## Deploy: GitHub Actions

Los workflows viven en `.github/workflows/` y corren cada 12 horas. También
se pueden disparar a mano desde la pestaña **Actions** del repo
(`workflow_dispatch`).

### Puma — `.github/workflows/monitor.yml`

Simple: checkout → setup-node → `npm ci --omit=dev` → `node monitor.js --once`.
Sin navegador, sin pasos extra.

### Adidas — `.github/workflows/adidas.yml`

Requiere un paso adicional para **instalar Google Chrome real** en el runner,
porque Akamai bloquea Chromium headless por TLS fingerprint:

| Step | Por qué |
| ---- | ------- |
| `browser-actions/setup-chrome@v1` | Descarga e instala Chrome estable |
| `npx playwright install-deps chromium` | Librerías de Linux que Chrome necesita |
| `env: CI: "true"` | El script corre headless con `channel: 'chrome'` |

> Ver `adidas/SCRAPING_ADIDAS.md` para el análisis técnico completo del bypass
> de Akamai Bot Manager (TLS fingerprint, HTTP/2 fingerprint, JS detection,
> behavioral analysis).

Los cron están desfasados para no pisarse:
- Puma: `0 */12 * * *` (00:00 y 12:00 UTC)
- Adidas: `30 */12 * * *` (00:30 y 12:30 UTC)

---

## Stack

- **Node.js 20+** (ESM, `fetch` nativo)
- **Resend** para emails de alerta
- **node-cron** para schedule local
- **Playwright** + **playwright-extra** + **stealth plugin** (solo Adidas)
- **GitHub Actions** para schedule en la nube (cada 12h)
# Scraping Adidas AR — Análisis técnico completo

## El problema: Akamai Bot Manager

Adidas Argentina protege su sitio con **Akamai Bot Manager**, uno de los WAFs más agresivos del mercado. No es un simple captcha — es un sistema multicapa que analiza la request antes de que el browser ejecute una sola línea de JS.

---

## Capa 1: TLS Fingerprint (la más importante)

Cuando un cliente hace una conexión HTTPS, negocia los parámetros de cifrado con el servidor en el **TLS handshake**. Este handshake tiene una firma única según el cliente:

- Qué cipher suites soporta y en qué orden
- Qué extensiones TLS incluye (`supported_groups`, `ec_point_formats`, etc.)
- La versión de TLS que propone

Chrome real tiene un fingerprint TLS específico. Chromium headless tiene otro, y Akamai tiene ambos catalogados. Esto significa que **antes de que el servidor devuelva HTML**, ya sabe si es un bot.

**Por eso fallaron:**
- `node https.get()` → fingerprint de Node.js/OpenSSL, bloqueado inmediatamente (403)
- `playwright chromium headless: true` → fingerprint de Chromium headless, bloqueado
- `playwright chromium headless: false` → mismo binario, mismo fingerprint, bloqueado igual
- Agregar headers `Sec-Fetch-*`, `User-Agent` realista, etc. → no cambia el TLS fingerprint

**Por eso funcionó:**
- `channel: 'chrome'` → usa el binario de **Google Chrome instalado en el sistema**, que tiene el mismo TLS fingerprint que cualquier usuario real

---

## Capa 2: HTTP/2 Fingerprint (JA3/JA4)

Relacionado con el TLS pero a nivel de protocolo HTTP/2. El orden de los frames SETTINGS, los valores de WINDOW_UPDATE, y el orden de los headers pseudo (`:method`, `:path`, `:scheme`, `:authority`) son distintos entre Chrome real y Chromium automatizado.

Akamai cruza el JA3/JA4 hash con el User-Agent declarado. Si decís ser Chrome 124 pero tu JA3 es el de Chromium, es una contradicción detectable.

---

## Capa 3: JavaScript Runtime Detection

Una vez que el browser pasa el TLS check, Akamai corre un script JS que analiza:

- `navigator.webdriver` → `true` en browsers automatizados
- `navigator.plugins.length` → `0` en headless
- `window.chrome` → ausente en Chromium headless
- Comportamiento de `Notification.permission`
- Timing de eventos del mouse y teclado
- Resolución de pantalla y `devicePixelRatio`
- `navigator.languages` → array vacío o con un solo valor en headless

**Por eso el `addInitScript` manual no alcanzó:** parchea algunas propiedades pero no todas, y Akamai tiene decenas de checks. El plugin `puppeteer-extra-plugin-stealth` es más completo pero está diseñado para puppeteer — sobre playwright-extra no aplica todos los patches correctamente.

---

## Capa 4: Behavioral Analysis

Akamai también analiza el comportamiento durante la sesión:

- Velocidad de navegación (llegar directo a una URL de producto sin pasar por la home es sospechoso)
- Ausencia de cookies de sesión previas
- Patrones de scroll perfectamente uniformes
- Delays exactos entre acciones

**Por eso se agregó:**
- Visita a la home primero (`https://www.adidas.com.ar`) para obtener cookies de sesión
- `Math.random()` en todos los `waitForTimeout`
- Scroll con variación aleatoria en la distancia

---

## Lo que se intentó y por qué no funcionó

| Intento | Por qué falló |
|---|---|
| `node https.get()` | TLS fingerprint de OpenSSL, 403 inmediato |
| `playwright chromium headless: true` | TLS fingerprint de Chromium headless conocido por Akamai |
| `playwright chromium headless: false` | Mismo binario de Chromium, mismo fingerprint |
| `addInitScript` manual (webdriver, plugins, etc.) | Parchea JS pero no el TLS ni el HTTP/2 fingerprint |
| `playwright-extra + stealth plugin` | El plugin no aplica todos sus patches sobre Playwright (está diseñado para puppeteer) |
| `puppeteer + stealth` | Chrome no estaba instalado en la ruta que puppeteer esperaba |
| `headless: false` con Chromium | Mismo fingerprint que headless, Akamai no distingue por visibilidad de ventana |

---

## Lo que funcionó

```
playwright-extra + puppeteer-extra-plugin-stealth + channel: 'chrome' + visita a home primero
```

El factor decisivo fue `channel: 'chrome'`. Los demás (stealth plugin, visita a home, delays random) son capas adicionales de defensa pero sin el TLS fingerprint correcto ninguna alcanza.

---

## Flujo del script `adidas_crap.js`

```
1. Lanzar Chrome real (channel: 'chrome') con stealth plugin
2. Registrar listener page.on('response') para capturar /api/products/JI2063
3. Navegar a https://www.adidas.com.ar (home) → obtener cookies de sesión Akamai
4. Esperar 3-5 segundos (random)
5. Navegar a la URL del producto
6. Esperar 4-6 segundos (random) + scroll humano
7. Verificar que no hay página de bloqueo
8. Extraer datos en orden de prioridad:
   a. JSON-LD (script[type="application/ld+json"]) → más confiable, estructurado
   b. API interna capturada por el listener → precio limpio como número
   c. DOM scraping con selectores data-auto-id → fallback
9. Guardar en adidas_product.json
```

---

## Instalación requerida en GitHub Actions

### Por qué Actions necesita configuración especial

Los runners de GitHub Actions (`ubuntu-latest`) tienen Chromium disponible pero **no tienen Google Chrome instalado**. Sin Chrome, `channel: 'chrome'` falla con "browser not found".

### El workflow completo

```yaml
name: Monitor Adidas / Puma

on:
  schedule:
    - cron: "0 */12 * * *"
  workflow_dispatch:

jobs:
  monitor:
    runs-on: ubuntu-latest

    steps:
      - name: Checkout repo
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: "20"
          cache: "npm"

      - name: Install dependencies
        run: npm ci

      # CRÍTICO: instala Google Chrome estable en el runner
      - name: Install Chrome
        uses: browser-actions/setup-chrome@v1
        with:
          chrome-version: stable

      # Instala dependencias de sistema para Playwright (librerías de Linux)
      - name: Install Playwright system deps
        run: npx playwright install-deps chromium

      - name: Run monitor
        env:
          RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}
          MAIL_DESTINO: ${{ secrets.MAIL_DESTINO }}
          CI: "true"
        run: node monitor.js --once
```

### Qué hace cada step

| Step | Por qué es necesario |
|---|---|
| `actions/checkout@v4` | Clona el repo en el runner |
| `actions/setup-node@v4` | Instala Node.js 20 con cache de npm |
| `npm ci` | Instala dependencias exactas del `package-lock.json` |
| `browser-actions/setup-chrome@v1` | **Instala Google Chrome estable** — sin esto `channel: 'chrome'` falla |
| `npx playwright install-deps chromium` | Instala librerías de sistema de Linux que Chrome necesita (`libnss3`, `libatk`, etc.) |
| `node monitor.js --once` | Ejecuta el monitor una sola vez (el flag `--once` evita que el proceso quede colgado esperando el cron interno) |

### Variables de entorno requeridas (GitHub Secrets)

Ir a: **Settings → Secrets and variables → Actions → New repository secret**

| Secret | Valor |
|---|---|
| `RESEND_API_KEY` | Tu API key de Resend |
| `MAIL_DESTINO` | El mail donde recibís las alertas |

### Por qué `CI: "true"` en el env

El script detecta esta variable para cambiar el comportamiento:

```js
const isCI = process.env.CI === "true";
const browser = await chromium.launch({
  headless: isCI ? true : false, // headless en Actions, visible localmente
  channel: "chrome",
  ...
});
```

En tu máquina local corre con ventana visible (útil para debug). En Actions corre headless porque no hay pantalla.

---

## Dependencias del proyecto

```json
{
  "playwright": "^1.x",
  "playwright-extra": "^4.x",
  "puppeteer-extra-plugin-stealth": "^2.x",
  "resend": "^4.x",
  "node-cron": "^3.x",
  "dotenv": "^16.x",
  "json2csv": "^6.x"
}
```

```bash
npm install playwright playwright-extra puppeteer-extra-plugin-stealth resend node-cron dotenv json2csv
npx playwright install chromium  # solo para uso local
```

---

## Conclusión

El bypass de Akamai no se resuelve con JS — se resuelve a nivel de red. La única solución sin pagar un servicio externo es usar el binario de **Google Chrome real**, que tiene el TLS fingerprint correcto. Todo lo demás (stealth JS, headers, delays) son capas complementarias que ayudan pero no son suficientes por sí solas.

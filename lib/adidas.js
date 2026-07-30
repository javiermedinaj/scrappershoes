// Monitor de precio para productos de Adidas Argentina.
// Adidas usa Akamai Bot Manager: bloquea fetch puro y Chromium headless por
// TLS fingerprint. La única forma sin servicio de pago es usar el binario de
// Google Chrome real (channel: 'chrome') + stealth plugin + visitar la home
// primero para obtener cookies de sesión.
//
// Salida: { name, price, url } (igual que lib/puma.js para consistencia).

import { chromium } from "playwright-extra";
import StealthPlugin from "puppeteer-extra-plugin-stealth";

chromium.use(StealthPlugin());

export const PRODUCT_URLS = [
  "https://www.adidas.com.ar/zapatillas-gazelle-para-cancha-cubierta/JI2063.html",
  "https://www.adidas.com.ar/zapatillas-gazelle-indoor/JI2062.html",
  "https://www.adidas.com.ar/zapatillas-gazelle-indoor/JI2061.html"
  // "https://www.adidas.com.ar/otro-producto/COD123.html",
];

// Precio a partir del cual considerar oferta (en ARS).
export const PRECIO_LIMITE = Number(process.env.ADIDAS_PRECIO_LIMITE || 130000);

const isCI = process.env.CI === "true";
const HOME_URL = "https://www.adidas.com.ar";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => min + Math.random() * (max - min);

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Lanza Chrome real con stealth y contexto humanizado.
async function launchBrowser() {
  return chromium.launch({
    headless: isCI ? true : false,
    channel: "chrome",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
      "--disable-features=IsolateOrigins,site-per-process",
    ],
  });
}

function createContext(browser) {
  return browser.newContext({
    userAgent: UA,
    locale: "es-AR",
    timezoneId: "America/Argentina/Buenos_Aires",
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    extraHTTPHeaders: {
      "Accept-Language": "es-AR,es;q=0.9,en-US;q=0.8,en;q=0.7",
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "Upgrade-Insecure-Requests": "1",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-User": "?1",
    },
  });
}

// Verifica si Akamai bloqueó la página.
function estaBloqueado(bodyText) {
  const t = (bodyText || "").toLowerCase();
  return (
    t.includes("unable to give you access") || t.includes("security issue")
  );
}

// Extrae el producto del DOM + JSON-LD (prioridad JSON-LD).
function extraerProducto(page, sourceUrl) {
  return page.evaluate((srcUrl) => {
    const getText = (...sels) => {
      for (const s of sels) {
        const el = document.querySelector(s);
        if (el?.innerText?.trim()) return el.innerText.trim();
      }
      return null;
    };

    const domName = getText(
      'h1[data-auto-id="product-title"]',
      "h1.product-title",
      '[class*="product-title"]',
      "h1",
    );
    const domPrice = getText(
      '[data-auto-id="sale-price"]',
      '[class*="sale-price"]',
      '[data-testid="sale-price"]',
      '[data-auto-id="product-price"]',
      '[class*="product-price"]',
    );

    // JSON-LD estructurado (más confiable)
    let ldPrice = null;
    let ldName = null;
    try {
      const scripts = document.querySelectorAll(
        'script[type="application/ld+json"]',
      );
      for (const s of scripts) {
        const parsed = JSON.parse(s.textContent);
        const obj = Array.isArray(parsed) ? parsed[0] : parsed;
        if (obj && obj["@type"] === "Product") {
          ldName = obj.name;
          ldPrice =
            obj.offers?.price ??
            obj.offers?.lowPrice ??
            null;
          break;
        }
      }
    } catch {}

    return {
      name: ldName || domName,
      price: ldPrice || domPrice,
      url: srcUrl,
    };
  }, sourceUrl);
}

// Devuelve { name, price, url } para una URL de producto de Adidas.
export async function fetchProducto(url = PRODUCT_URLS[0]) {
  const browser = await launchBrowser();
  try {
    const context = await createContext(browser);
    const page = await context.newPage();

    // Paso 1: visitar home para obtener cookies de sesión Akamai.
    console.log("🏠 Visitando home de Adidas...");
    await page.goto(HOME_URL, { waitUntil: "load", timeout: 60000 });
    await sleep(rand(3000, 5000));

    // Paso 2: navegar al producto.
    console.log(`👟 Navegando a ${url}...`);
    await page.goto(url, { waitUntil: "load", timeout: 60000 });
    await sleep(rand(4000, 6000));

    // Scroll humano.
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 600 + rand(0, 400));
      await sleep(rand(800, 1400));
    }

    // Verificar bloqueo.
    const bodyText = await page.evaluate(
      () => document.body?.innerText?.substring(0, 500) || "",
    );
    if (estaBloqueado(bodyText)) {
      await page.screenshot({ path: "adidas_debug.png" });
      throw new Error("Bloqueado por el WAF de Adidas (Akamai).");
    }

    const prod = await extraerProducto(page, url);
    if (!prod.name || !prod.price) {
      throw new Error(`No se pudo extraer el producto de ${url}`);
    }
    return prod;
  } finally {
    await browser.close();
  }
}

// Devuelve [{ name, price, url }] para todas las URLs.
// Procesa en serie (no en paralelo) para no levantar múltiples browsers.
export async function fetchProductos(urls = PRODUCT_URLS) {
  const out = [];
  for (const u of urls) {
    try {
      out.push(await fetchProducto(u));
    } catch (err) {
      console.error(`❌ ${u}: ${err.message}`);
    }
  }
  return out;
}

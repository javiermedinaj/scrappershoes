const { chromium } = require("playwright-extra");
const StealthPlugin = require("puppeteer-extra-plugin-stealth");
const fs = require("fs");

chromium.use(StealthPlugin());

const PRODUCT_URL =
  "https://www.adidas.com.ar/zapatillas-gazelle-para-cancha-cubierta/JI2063.html";

// IDs de producto a capturar desde la API interna
const PRODUCT_IDS = ["JI2063", "HQ5152"];

async function scrapeAdidasProduct(url) {
  console.log("🚀 Iniciando scraping de Adidas...");

  const isCI = process.env.CI === "true";

  const browser = await chromium.launch({
    headless: isCI ? true : false, // headless en CI, visible localmente para debug
    channel: "chrome",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
      "--disable-features=IsolateOrigins,site-per-process",
    ],
  });

  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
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

  const page = await context.newPage();

  // Capturar respuestas de la API interna mientras el browser navega
  let apiData = null;

  page.on("response", async (resp) => {
    const respUrl = resp.url();
    const matchesProduct = PRODUCT_IDS.some(
      (id) =>
        respUrl.includes(`/api/products/${id}`) ||
        respUrl.includes(`/gw/prd/details/${id}`)
    );

    if (resp.status() === 200 && matchesProduct) {
      try {
        const json = await resp.json();
        if (json && (json.id || json.name || json.price)) {
          apiData = json;
          console.log(`📡 API interna capturada: ${respUrl}`);
        }
      } catch (e) {}
    }
  });

  // Paso 1: ir a la home primero para obtener cookies/sesión de Akamai
  console.log("🏠 Visitando home para obtener sesión...");
  await page.goto("https://www.adidas.com.ar", {
    waitUntil: "load",
    timeout: 60000,
  });
  await page.waitForTimeout(3000 + Math.random() * 2000);

  // Paso 2: navegar al producto
  console.log("👟 Navegando al producto...");
  await page.goto(url, {
    waitUntil: "load",
    timeout: 60000,
  });
  await page.waitForTimeout(4000 + Math.random() * 2000);

  // Scroll humano
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 600 + Math.random() * 400);
    await page.waitForTimeout(800 + Math.random() * 600);
  }

  // Verificar bloqueo
  const bodyText = await page.evaluate(
    () => document.body?.innerText?.substring(0, 500) || ""
  );
  const pageTitle = await page.title();
  console.log(`📄 Título de página: ${pageTitle}`);
  console.log(`📄 Body preview: ${bodyText.substring(0, 200)}`);

  if (
    bodyText.toLowerCase().includes("unable to give you access") ||
    bodyText.toLowerCase().includes("security issue")
  ) {
    // Guardar screenshot para debug
    await page.screenshot({ path: "adidas_debug.png" });
    console.log("📸 Screenshot guardado en adidas_debug.png");
    await browser.close();
    throw new Error("Bloqueado por el WAF de Adidas.");
  }

  // Extraer datos del DOM
  const product = await page.evaluate(() => {
    const getText = (...selectors) => {
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el?.innerText?.trim()) return el.innerText.trim();
      }
      return null;
    };

    const name = getText(
      'h1[data-auto-id="product-title"]',
      "h1.product-title",
      '[class*="product-title"]',
      "h1"
    );

    const salePrice = getText(
      '[data-auto-id="sale-price"]',
      '[class*="sale-price"]',
      '[data-testid="sale-price"]'
    );

    const originalPrice = getText(
      '[data-auto-id="original-price"]',
      '[class*="original-price"]',
      '[data-testid="original-price"]'
    );

    const genericPrice = getText(
      '[data-auto-id="product-price"]',
      '[class*="product-price"]',
      '[data-testid="product-price"]'
    );

    const color = getText(
      '[data-auto-id="selected-color"]',
      '[class*="color-description"]',
      '[data-testid="selected-color"]'
    );

    const sizes = Array.from(
      document.querySelectorAll(
        '[data-auto-id="size-selector"] button:not([disabled]), [data-testid="size-selector"] button:not([disabled])'
      )
    )
      .map((el) => el.innerText?.trim())
      .filter(Boolean);

    const image =
      document.querySelector('[data-auto-id="product-image"] img')?.src ||
      document.querySelector('[data-testid="product-image"] img')?.src ||
      document.querySelector(".product-image img")?.src ||
      null;

    // JSON-LD estructurado (muy confiable si está presente)
    let structured = null;
    try {
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      for (const script of scripts) {
        const parsed = JSON.parse(script.textContent);
        const obj = Array.isArray(parsed) ? parsed[0] : parsed;
        if (obj["@type"] === "Product") {
          structured = {
            name: obj.name,
            price: obj.offers?.price ?? obj.offers?.lowPrice ?? null,
            currency: obj.offers?.priceCurrency ?? null,
            availability: obj.offers?.availability ?? null,
            image: Array.isArray(obj.image) ? obj.image[0] : obj.image,
            description: obj.description,
          };
          break;
        }
      }
    } catch (e) {}

    return { name, salePrice, originalPrice, genericPrice, color, sizes, image, structured };
  });

  await browser.close();

  // Prioridad: JSON-LD > API interna > DOM
  if (product.structured) {
    console.log("📋 Fuente: JSON-LD estructurado");
    return {
      id: "JI2063",
      name: product.structured.name || product.name,
      price: product.structured.price ?? product.salePrice ?? product.genericPrice,
      originalPrice: product.originalPrice,
      currency: product.structured.currency ?? "ARS",
      availability: product.structured.availability,
      color: product.color,
      sizes: product.sizes,
      image: product.structured.image || product.image,
      url: PRODUCT_URL,
      source: "json-ld",
    };
  }

  if (apiData) {
    console.log("📡 Fuente: API interna");
    return {
      id: apiData.id || "JI2063",
      name: apiData.name || product.name,
      price: apiData.salePrice ?? apiData.price ?? product.salePrice ?? product.genericPrice,
      originalPrice: apiData.originalPrice ?? product.originalPrice,
      currency: "ARS",
      color: apiData.color || product.color,
      sizes: product.sizes,
      image: product.image,
      url: PRODUCT_URL,
      source: "api",
    };
  }

  console.log("🔍 Fuente: DOM");
  return {
    id: "JI2063",
    name: product.name,
    price: product.salePrice ?? product.genericPrice,
    originalPrice: product.originalPrice,
    currency: "ARS",
    color: product.color,
    sizes: product.sizes,
    image: product.image,
    url: PRODUCT_URL,
    source: "dom",
  };
}

function parsearPrecio(precioStr) {
  if (precioStr === null || precioStr === undefined) return null;
  if (typeof precioStr === "number") return precioStr;
  const limpio = String(precioStr).replace(/[^0-9.,]/g, "").replace(",", ".");
  const num = parseFloat(limpio);
  return isNaN(num) ? null : num;
}

async function main() {
  let product;

  try {
    product = await scrapeAdidasProduct(PRODUCT_URL);
  } catch (err) {
    console.error("💥 Error en el scraping:", err.message);
    process.exit(1);
  }

  console.log("\n📦 Producto encontrado:");
  console.log(`   Nombre:          ${product.name}`);
  console.log(`   Precio:          ${product.price}`);
  console.log(`   Precio original: ${product.originalPrice}`);
  console.log(`   Moneda:          ${product.currency}`);
  console.log(`   Disponibilidad:  ${product.availability}`);
  console.log(`   Color:           ${product.color}`);
  console.log(`   Tallas disp.:    ${product.sizes?.join(", ") || "N/A"}`);
  console.log(`   Fuente:          ${product.source}`);
  console.log(`   URL:             ${product.url}`);

  const precioNum = parsearPrecio(product.price);
  if (precioNum !== null) {
    console.log(`\n💰 Precio numérico: $${precioNum}`);
  } else {
    console.log("\n⚠️  No se pudo extraer el precio numérico.");
  }

  fs.writeFileSync("adidas_product.json", JSON.stringify(product, null, 2));
  console.log("📁 Guardado en adidas_product.json");
}

main().catch(console.error);

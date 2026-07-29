const { chromium } = require("playwright");
const fs = require("fs");
const { Parser } = require("json2csv");

async function getPumaPage(pageNum = 1) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  const allProducts = [];

  page.on("response", async (resp) => {
    if (
      resp.url().includes("/mobify/proxy/api/product/shopper-products/") &&
      resp.status() === 200
    ) {
      try {
        const json = await resp.json();
        const products = json.data || json;

        if (Array.isArray(products)) {
          allProducts.push(...products);
        }
      } catch (e) {}
    }
  });

  const url = `https://ar.puma.com/colecciones/select/speedcat?page=${pageNum}`;

  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  // 🔥 SCROLL PARA FORZAR MÁS CARGA
  for (let i = 0; i < 5; i++) {
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(2000);
  }

  await browser.close();

  return allProducts;
}
async function getAllPages(totalPages = 5) {
  let allProducts = [];

  for (let i = 1; i <= totalPages; i++) {
    console.log(`📄 Scrapeando página ${i}...`);

    try {
      const data = await getPumaPage(i);
      const products = data.data || data;

      if (Array.isArray(products)) {
        allProducts = allProducts.concat(products);
      }
    } catch (err) {
      console.error(`❌ Error en página ${i}:`, err.message);
    }
  }

  return allProducts;
}

async function main() {
  const products = await getAllPages(5); // cambiá la cantidad de páginas acá

  console.log(`✅ Total productos: ${products.length}`);

  // Guardar JSON crudo
  fs.writeFileSync("puma.json", JSON.stringify(products, null, 2));
  console.log("📁 JSON guardado en puma.json");

  // Transformar a CSV (limpio)
  const simplified = products.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.c_salePrice ?? p.c_listPrice ?? p.price ?? null,
    listPrice: p.c_listPrice ?? null,
    salePrice: p.c_salePrice ?? null,
    currency: p.currency ?? "ARS",
    url: p.slugUrl ?? p.c_canonicalUrl ?? null,
    stock: p.inventory?.stockLevel ?? null,
    available: p.inventory?.orderable ?? null,
  }));

  const parser = new Parser();
  const csv = parser.parse(simplified);

  fs.writeFileSync("puma.csv", csv);
  console.log("📊 CSV generado: puma.csv");
}

main().catch((err) => {
  console.error("💥 ERROR GENERAL:", err);
});

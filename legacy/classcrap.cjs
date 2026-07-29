const { chromium } = require("playwright");
const fs = require("fs");
const { Parser } = require("json2csv");

async function scrapeAllPages(totalPages = 5) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  let allProducts = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    console.log(`📄 Página ${pageNum}`);

    const url = `https://ar.puma.com/colecciones/select/speedcat?page=${pageNum}`;

    await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });

    await page.waitForTimeout(3000);

    const products = await page.evaluate(() => {
      const items = document.querySelectorAll(
        'a[data-testid^="sf-product-tile"]',
      );

      const results = [];

      items.forEach((el) => {
        try {
          const testId = el.getAttribute("data-testid"); // 🔥 CLAVE
          const id = testId?.replace("sf-product-tile-", "") || null;

          const name = el.querySelector("h3")?.innerText?.trim() || null;

          const price =
            el
              .querySelector('[data-testid="sf-current-price"]')
              ?.innerText?.trim() || null;

          const link = el.getAttribute("href");

          // 🖼️ IMAGEN: buscar el <img> dentro del tile
          const img = el.querySelector("img");
          const image = img?.src || img?.getAttribute("data-src") || null;

          // ❌ FILTRAR "Más vendidos" (NO TIENEN URL válida o patrón distinto)
          if (!link || !link.includes("/pd/")) return;

          results.push({
            id,
            name,
            price,
            image,
            url: "https://ar.puma.com" + link,
          });
        } catch (e) {}
      });

      return results;
    });

    allProducts = allProducts.concat(products);
  }

  await browser.close();

  return allProducts;
}

async function main() {
  const products = await scrapeAllPages(5);

  console.log(`🔍 Total scrapeados: ${products.length}`);

  // 🔥 ELIMINAR DUPLICADOS POR ID (CLAVE)
  const unique = Object.values(
    products.reduce((acc, p) => {
      if (p.id) acc[p.id] = p;
      return acc;
    }, {}),
  );

  console.log(`🧹 Únicos: ${unique.length}`);

  // 💾 JSON
  fs.writeFileSync("classproduct.json", JSON.stringify(unique, null, 2));

  // 📊 CSV
  const parser = new Parser();
  const csv = parser.parse(unique);

  fs.writeFileSync("classproduct.csv", csv);

  console.log("✅ DONE");
}

main().catch(console.error);

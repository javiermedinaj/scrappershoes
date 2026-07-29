// Monitor de precio para productos de Puma Argentina.
// Estrategia: fetch puro del HTML del PDP (sin navegador) + parseo del
// bloque <script type="application/ld+json"> de schema.org/Product que
// Puma renderiza server-side. La API interna de Salesforce (SLAS) requiere
// token de guest, así que se evita por completo.
//
// Para monitorear más variantes/colores: agregá la URL al array PRODUCT_URLS.

export const PRODUCT_URLS = [
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html",
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=02",
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=38",
  "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=31",
  // "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=01",
  // "https://ar.puma.com/pd/zapatillas-speedcat-og/398846.html?color=31",
];

// Precio a partir del cual considerar oferta (en ARS).
export const PRECIO_LIMITE = Number(process.env.PRECIO_LIMITE || 130000);

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

// Extrae el primer bloque JSON-LD que contenga "price".
// `sourceUrl` se usa como URL devuelta (preserva el ?color=02).
function extraerProductoDeHTML(html, sourceUrl) {
  const bloques = html.matchAll(
    /application\/ld\+json"\s*>([\s\S]*?)<\/script>/g,
  );
  for (const m of bloques) {
    const raw = m[1].trim();
    if (!raw.includes("price")) continue;
    try {
      const json = JSON.parse(raw);
      const offers = Array.isArray(json.offers)
        ? json.offers[0]
        : json.offers || json;
      const price = Number(offers.price ?? offers.lowPrice ?? NaN);
      const name = json.name || offers.name || null;
      if (!name || Number.isNaN(price)) continue;
      return { name, price, url: sourceUrl };
    } catch {
      // bloque inválido, intentar el siguiente
    }
  }
  return null;
}

// Devuelve { name, price, url } para una URL de producto dada.
export async function fetchProducto(url = PRODUCT_URLS[0]) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      "Accept-Language": "es-AR,es;q=0.9",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    },
    redirect: "follow",
  });

  if (!res.ok) {
    throw new Error(`Puma respondió HTTP ${res.status} para ${url}`);
  }

  const html = await res.text();
  const prod = extraerProductoDeHTML(html, url);
  if (!prod) {
    throw new Error(`No se encontró JSON-LD con precio en ${url}`);
  }
  return prod;
}

// Devuelve [{ name, price, url }] para todas las URLs de PRODUCT_URLS.
// Los errores de una URL no frenan al resto.
export async function fetchProductos(urls = PRODUCT_URLS) {
  const resultados = await Promise.allSettled(
    urls.map((u) => fetchProducto(u)),
  );
  return resultados.filter((r) => r.status === "fulfilled").map((r) => r.value);
}

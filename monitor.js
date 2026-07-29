// Monitor de precio de productos Puma en ar.puma.com.
// Fetch puro + JSON-LD (sin navegador). Envía mail por Resend cuando
// algún producto baja del umbral PRECIO_LIMITE.
//
// Uso:
//   node monitor.js --once   → una sola ejecución (GitHub Actions / Vercel)
//   node monitor.js          → ejecuta ahora + cron cada 12 horas (local)
//
// Para agregar variantes/colores: editá PRODUCT_URLS en lib/puma.js.

import { fetchProductos, PRECIO_LIMITE, PRODUCT_URLS } from "./lib/puma.js";
import { Resend } from "resend";
import cron from "node-cron";

try {
  const { default: dotenv } = await import("dotenv");
  dotenv.config();
} catch {}

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const MAIL_DESTINO = process.env.MAIL_DESTINO;

async function notifyEmail(productos) {
  if (!RESEND_API_KEY) {
    console.warn("⚠️  Falta RESEND_API_KEY: se omite el envío de mail.");
    return;
  }
  const resend = new Resend(RESEND_API_KEY);
  const listaHTML = productos
    .map(
      (p) =>
        `<li><strong>${p.name}</strong> — <span style="color:green">$${p.price.toLocaleString("es-AR")}</span><br>
         <a href="${p.url}">${p.url}</a></li>`,
    )
    .join("");
  const { data, error } = await resend.emails.send({
    from: "Monitor Puma <onboarding@resend.dev>",
    to: [MAIL_DESTINO],
    subject: `Puma bajo $${PRECIO_LIMITE.toLocaleString("es-AR")}`,
    html: `
      <h2>Alerta de precio — Puma</h2>
      <p>Los siguientes productos están por debajo del umbral
      <strong>$${PRECIO_LIMITE.toLocaleString("es-AR")}</strong>:</p>
      <ul>${listaHTML}</ul>
      <p style="color:gray;font-size:12px">Ejecutado el ${new Date().toLocaleString("es-AR")}</p>
    `,
  });
  if (error) throw error;
  console.log("📧 Mail enviado. ID:", data?.id);
}

async function verificarYNotificar() {
  console.log(`\n⏰ [${new Date().toLocaleString("es-AR")}] Ejecutando monitor...`);
  console.log(`   Monitoreando ${PRODUCT_URLS.length} URL(s).`);

  let productos;
  try {
    productos = await fetchProductos();
  } catch (err) {
    console.error("💥 Error en el fetch:", err.message);
    return;
  }

  if (productos.length === 0) {
    console.log("❌ No se obtuvo ningún producto.");
    return;
  }

  for (const p of productos) {
    console.log(`   → ${p.name} | $${p.price} | ${p.url}`);
  }

  const ofertas = productos.filter((p) => p.price <= PRECIO_LIMITE);

  if (ofertas.length === 0) {
    console.log(`💰 Ningún producto bajo $${PRECIO_LIMITE}. Nada que reportar.`);
    return;
  }

  console.log(
    `🚨 ¡${ofertas.length} producto(s) bajo $${PRECIO_LIMITE}! Enviando mail...`,
  );
  try {
    await notifyEmail(ofertas);
  } catch (err) {
    console.error("❌ Error al enviar mail:", err.message || err);
  }
}

const runOnce = process.argv.includes("--once");

if (runOnce) {
  await verificarYNotificar();
  console.log("✅ Ejecución única completada.");
  // process.exit evita timers residuales (fix del "Assertion failed" en Win).
  process.exit(0);
} else {
  cron.schedule("0 */12 * * *", verificarYNotificar);
  console.log("🕐 Monitor activo. Revisión cada 12 horas.");
  await verificarYNotificar();
}

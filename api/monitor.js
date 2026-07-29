// Serverless function para Vercel Cron.
// Vercel ejecuta GET /api/monitor segun el schedule de vercel.json.
// Devuelve JSON [{ name, price, url }] y, si algún producto está bajo el
// umbral, envía mail por Resend con el listado.

import { fetchProductos, PRECIO_LIMITE } from "../lib/puma.js";
import { Resend } from "resend";

export default async function handler(req, res) {
  try {
    const productos = await fetchProductos();
    for (const p of productos) {
      console.log(`→ ${p.name} | $${p.price} | ${p.url}`);
    }

    const ofertas = productos.filter((p) => p.price <= PRECIO_LIMITE);
    if (ofertas.length > 0) {
      const resendApiKey = process.env.RESEND_API_KEY;
      const mailDestino = process.env.MAIL_DESTINO;
      if (resendApiKey && mailDestino) {
        const resend = new Resend(resendApiKey);
        const listaHTML = ofertas
          .map(
            (p) =>
              `<li><strong>${p.name}</strong> — <span style="color:green">$${p.price.toLocaleString("es-AR")}</span><br>
               <a href="${p.url}">${p.url}</a></li>`,
          )
          .join("");
        await resend.emails.send({
          from: "Monitor Puma <onboarding@resend.dev>",
          to: [mailDestino],
          subject: `🔥 Puma bajo $${PRECIO_LIMITE.toLocaleString("es-AR")}`,
          html: `
            <h2>🔥 Alerta de precio — Puma</h2>
            <p>Productos por debajo del umbral
            <strong>$${PRECIO_LIMITE.toLocaleString("es-AR")}</strong>:</p>
            <ul>${listaHTML}</ul>
            <p style="color:gray;font-size:12px">Ejecutado el ${new Date().toLocaleString("es-AR")}</p>
          `,
        });
      }
    }

    return res.status(200).json(productos);
  } catch (err) {
    console.error("❌", err);
    return res.status(500).json({ error: err.message });
  }
}
// api/mercadopago-webhook.js
// Recibe eventos de suscripción de MercadoPago y actualiza el rol en Firestore.
//
// Env vars requeridas (Vercel → Settings → Environment Variables):
//   MP_ACCESS_TOKEN               — Access Token de la app MercadoPago
//   MP_WEBHOOK_SECRET             — "Clave secreta" del webhook (MP → Tus integraciones → Webhooks)
//   FIREBASE_SERVICE_ACCOUNT_JSON — Service account de Firebase Admin (JSON stringificado)

const crypto = require("crypto");
const { aplicarSuscripcion } = require("./_membresias");

// ─── MercadoPago: verificar firma del webhook ─────────────────────────────
// Devuelve true si la firma es válida o si MP_WEBHOOK_SECRET no está configurado (dev).
// MP firma con HMAC-SHA256 sobre el template: id:<dataId>;request-id:<xRequestId>;ts:<ts>;
function verifyWebhookSignature(req) {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) {
    console.warn("MP webhook: MP_WEBHOOK_SECRET no configurado — omitiendo verificación (solo en dev)");
    return true;
  }

  const xSignature = req.headers["x-signature"];
  const xRequestId = req.headers["x-request-id"];
  if (!xSignature || !xRequestId) return false;

  // x-signature viene como "ts=<timestamp>,v1=<hash>"
  let ts, v1;
  for (const part of xSignature.split(",")) {
    const [k, val] = part.split("=").map((s) => s && s.trim());
    if (k === "ts") ts = val;
    else if (k === "v1") v1 = val;
  }
  if (!ts || !v1) return false;

  // El id es el data.id del query string (MP lo envía en minúsculas para el manifest)
  const dataId =
    (req.query && req.query["data.id"]) ||
    (req.body && req.body.data && req.body.data.id) ||
    "";
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${xRequestId};ts:${ts};`;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(manifest)
    .digest("hex");

  // Comparación en tiempo constante
  const a = Buffer.from(expected);
  const b = Buffer.from(v1);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).end();

  // Verificar autenticidad del webhook antes de procesar
  if (!verifyWebhookSignature(req)) {
    console.warn("MP webhook: firma inválida — rechazado");
    return res.status(401).end();
  }

  const { type, data } = req.body;
  if (type !== "subscription_preapproval") return res.status(200).end();

  try {
    await aplicarSuscripcion("mp", data.id);
    res.status(200).end();
  } catch (err) {
    // 500 para que MercadoPago vuelva a avisar: si no, un pago podría quedar sin activar
    console.error("Error webhook MP:", err);
    res.status(500).end();
  }
};

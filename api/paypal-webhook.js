// api/paypal-webhook.js
// Recibe eventos de suscripción de PayPal y actualiza el rol en Firestore.
//
// Env vars requeridas (Vercel → Settings → Environment Variables):
//   PAYPAL_CLIENT_ID          — Client ID de la app PayPal (Developer Dashboard)
//   PAYPAL_CLIENT_SECRET      — Client Secret de la app PayPal
//   PAYPAL_WEBHOOK_ID         — ID del webhook registrado en Developer Dashboard
//   FIREBASE_SERVICE_ACCOUNT_JSON — Service account de Firebase Admin (JSON stringificado)
//
// URL a registrar en PayPal Developer → Webhooks:
//   https://<tu-dominio>.vercel.app/api/paypal-webhook
// Eventos a suscribir:
//   BILLING.SUBSCRIPTION.ACTIVATED
//   BILLING.SUBSCRIPTION.CANCELLED
//   BILLING.SUBSCRIPTION.SUSPENDED
//   BILLING.SUBSCRIPTION.EXPIRED

const { aplicarSuscripcion, getPaypalAccessToken } = require("./_membresias");

const EVENTOS_ACTIVACION = new Set(["BILLING.SUBSCRIPTION.ACTIVATED"]);
const EVENTOS_CANCELACION = new Set([
  "BILLING.SUBSCRIPTION.CANCELLED",
  "BILLING.SUBSCRIPTION.SUSPENDED",
  "BILLING.SUBSCRIPTION.EXPIRED",
]);

// ─── PayPal: verificar firma del webhook ──────────────────────────────────
// Devuelve true si la firma es válida o si PAYPAL_WEBHOOK_ID no está configurado (dev).
async function verifyWebhookSignature(req, body) {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) {
    console.warn("PayPal webhook: PAYPAL_WEBHOOK_ID no configurado — omitiendo verificación (solo en dev)");
    return true;
  }

  const accessToken = await getPaypalAccessToken();

  const verifyRes = await fetch(
    "https://api-m.paypal.com/v1/notifications/verify-webhook-signature",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        auth_algo:       req.headers["paypal-auth-algo"],
        cert_url:        req.headers["paypal-cert-url"],
        transmission_id: req.headers["paypal-transmission-id"],
        transmission_sig: req.headers["paypal-transmission-sig"],
        transmission_time: req.headers["paypal-transmission-time"],
        webhook_id:      webhookId,
        webhook_event:   body,
      }),
    }
  );

  const result = await verifyRes.json();
  return result.verification_status === "SUCCESS";
}

// ─── Handler principal ─────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  // PayPal solo envía POST; responder 200 a otros métodos para evitar errores
  if (req.method !== "POST") return res.status(200).end();

  const body = req.body;
  const eventType = body?.event_type;

  // Ignorar eventos no relevantes
  if (!EVENTOS_ACTIVACION.has(eventType) && !EVENTOS_CANCELACION.has(eventType)) {
    return res.status(200).end();
  }

  try {
    // Verificar autenticidad del webhook
    const isValid = await verifyWebhookSignature(req, body);
    if (!isValid) {
      console.warn("PayPal webhook: firma inválida — rechazado");
      return res.status(401).end();
    }

    // El estado se lee de PayPal, no del aviso
    await aplicarSuscripcion("paypal", body.resource?.id);
    res.status(200).end();
  } catch (err) {
    // 500 para que PayPal vuelva a avisar (reintenta durante unos días)
    console.error("Error webhook PayPal:", err);
    res.status(500).end();
  }
};

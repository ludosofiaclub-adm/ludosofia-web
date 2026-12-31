// api/membresia.js
// La usa perfil.js. Recibe POST con el ID token de Firebase en Authorization.
//   { accion: "baja", planSiguiente: "socio" | "publico" }
//       Cancela la renovación. El acceso sigue hasta el final de lo ya pagado.
//   { accion: "actualizar" }
//       Si ese período ya terminó, pasa la cuenta a Público.
//
// Usa las mismas variables de entorno que los webhooks.

const {
  getDb, uidDesdeToken, leerSuscripcion, cancelarSiEsDe, finDelPeriodo, vigente,
} = require("./_membresias");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "metodo" });

  let uid;
  try {
    uid = await uidDesdeToken((req.headers.authorization || "").replace(/^Bearer /, ""));
  } catch (err) {
    console.warn("membresia: no se pudo verificar la sesión:", err.message);
    const sinConfigurar = !process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    return res.status(sinConfigurar ? 503 : 401).json({ error: sinConfigurar ? "configuracion" : "sesion" });
  }

  const { accion, planSiguiente } = req.body || {};
  try {
    const ref = getDb().collection("usuarios").doc(uid);
    const datos = (await ref.get()).data() || {};
    const rol = (datos.rol || "publico").toLowerCase();

    if (accion === "actualizar") {
      const vencio = datos.bajaProgramada && datos.accesoHasta && new Date(datos.accesoHasta) <= new Date();
      if (vencio) {
        await ref.set({ rol: "publico", bajaProgramada: false, accesoHasta: null }, { merge: true });
      }
      return res.status(200).json({ rol: vencio ? "publico" : rol });
    }

    if (accion === "baja") {
      const destinoValido = planSiguiente === "publico" || (planSiguiente === "socio" && rol === "fundador");
      if (!["socio", "fundador"].includes(rol) || !destinoValido) {
        return res.status(400).json({ error: "plan" });
      }
      const actual = vigente(datos);
      if (!actual) return res.status(409).json({ error: "sin_suscripcion" });

      const s = await leerSuscripcion(actual.proveedor, actual.id);
      if (s.uid !== uid) return res.status(409).json({ error: "sin_suscripcion" });

      const accesoHasta = datos.accesoHasta || finDelPeriodo(s) || new Date().toISOString();
      // Se guarda antes de cancelar para que el webhook encuentre la fecha
      await ref.set({ bajaProgramada: true, accesoHasta, planSiguiente }, { merge: true });
      try {
        await cancelarSiEsDe(uid, actual.proveedor, actual.id);
      } catch (err) {
        await ref.set({
          bajaProgramada: datos.bajaProgramada || false,
          accesoHasta: datos.accesoHasta || null,
          planSiguiente: datos.planSiguiente || null,
        }, { merge: true });
        throw err;
      }
      return res.status(200).json({ accesoHasta, planSiguiente });
    }

    return res.status(400).json({ error: "accion" });
  } catch (err) {
    console.error("Error en membresia:", err);
    return res.status(502).json({ error: "proveedor" });
  }
};

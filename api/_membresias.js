// api/_membresias.js
// Lógica común de membresías para los webhooks y para api/membresia.js.
// (El guion bajo evita que Vercel lo publique como endpoint.)
//
// Campos que se guardan en usuarios/{uid}, además de los del perfil:
//   rol                  — publico | socio | fundador | *_pendiente | *_cancelado
//   mpSubscriptionId / paypalSubscriptionId — última suscripción de cada proveedor
//   suscripcionProveedor — "mp" | "paypal": cuál de las dos está vigente
//   suscripcionCreada    — fecha de alta de la vigente (la más nueva gana)
//   suscripcionesACancelar — [{proveedor, id}] reemplazadas, falta confirmar su baja
//   bajaProgramada, accesoHasta, planSiguiente — baja pedida; se conserva el
//                          acceso hasta el final del período ya pagado

const { initializeApp, getApps, cert } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

const PLANES = {
  mp: {
    "de1ab5218f6346b492ce47cc6be53385": "socio",
    "a83d97070a10460391a08efd923cd0bd": "fundador",
  },
  paypal: {
    "P-25F417313S297331VNIKEUVI": "socio",
    "P-96X51494K0392870MNIKEVUI": "fundador",
  },
};
const CAMPO_ID = { mp: "mpSubscriptionId", paypal: "paypalSubscriptionId" };

function iniciar() {
  if (!getApps().length) {
    initializeApp({
      credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON)),
    });
  }
}
function getDb() {
  iniciar();
  return getFirestore();
}
async function uidDesdeToken(token) {
  iniciar();
  return (await getAuth().verifyIdToken(token)).uid;
}

async function pedir(url, opciones) {
  const res = await fetch(url, opciones);
  const texto = await res.text();
  if (!res.ok) {
    const err = new Error(`${opciones?.method || "GET"} ${url} → ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return texto ? JSON.parse(texto) : {};
}

// ─── PayPal: access token ─────────────────────────────────────────────────
async function getPaypalAccessToken() {
  const credentials = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`
  ).toString("base64");
  const data = await pedir("https://api-m.paypal.com/v1/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${credentials}`,
    },
    body: "grant_type=client_credentials",
  });
  if (!data.access_token) throw new Error("No se pudo obtener access token PayPal");
  return data.access_token;
}

// ─── Leer una suscripción, con el mismo formato para los dos proveedores ──
async function leerSuscripcion(proveedor, id) {
  if (proveedor === "mp") {
    const s = await pedir(`https://api.mercadopago.com/preapproval/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}` },
    });
    return {
      uid: s.external_reference,
      rol: PLANES.mp[s.preapproval_plan_id],
      creada: s.date_created,
      proximoCobro: s.next_payment_date,
      ultimoCobro: s.summarized?.last_charged_date,
      estado: {
        authorized: "activa", paused: "pausada", canceled: "cancelada", cancelled: "cancelada",
      }[s.status] || "otra",
    };
  }
  const token = await getPaypalAccessToken();
  const s = await pedir(`https://api-m.paypal.com/v1/billing/subscriptions/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return {
    uid: s.custom_id,
    rol: PLANES.paypal[s.plan_id],
    creada: s.create_time,
    proximoCobro: s.billing_info?.next_billing_time,
    ultimoCobro: s.billing_info?.last_payment?.time,
    estado: {
      ACTIVE: "activa", SUSPENDED: "pausada", CANCELLED: "cancelada", EXPIRED: "cancelada",
    }[s.status] || "otra",
  };
}

async function cancelarEnProveedor(proveedor, id) {
  if (proveedor === "mp") {
    const put = (status) =>
      pedir(`https://api.mercadopago.com/preapproval/${encodeURIComponent(id)}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.MP_ACCESS_TOKEN}`,
        },
        body: JSON.stringify({ status }),
      });
    try {
      await put("canceled");
    } catch (err) {
      // La documentación usa "canceled", pero la API histórica usa "cancelled"
      if (err.status !== 400) throw err;
      await put("cancelled");
    }
    return;
  }
  const token = await getPaypalAccessToken();
  await pedir(`https://api-m.paypal.com/v1/billing/subscriptions/${encodeURIComponent(id)}/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason: "Cambio de plan o baja pedida por el socio" }),
  });
}

// Cancela una suscripción solo si es de ese usuario. Repetirlo no hace daño.
async function cancelarSiEsDe(uid, proveedor, id) {
  const s = await leerSuscripcion(proveedor, id);
  if (s.uid !== uid) throw new Error(`La suscripción ${id} no es del usuario ${uid}`);
  if (s.estado !== "cancelada") await cancelarEnProveedor(proveedor, id);
}

// Hasta cuándo llega lo que ya se pagó (null si no se puede saber o ya venció)
function finDelPeriodo(s, ahora = new Date()) {
  let fin = s.proximoCobro ? new Date(s.proximoCobro) : null;
  if ((!fin || isNaN(fin) || fin <= ahora) && s.ultimoCobro) {
    fin = new Date(s.ultimoCobro);
    if (s.rol === "fundador") fin.setFullYear(fin.getFullYear() + 1);
    else fin.setMonth(fin.getMonth() + 1);
  }
  return fin && !isNaN(fin) && fin > ahora ? fin.toISOString() : null;
}

function vigente(datos) {
  const proveedor = datos.suscripcionProveedor
    || (datos.mpSubscriptionId ? "mp" : datos.paypalSubscriptionId ? "paypal" : null);
  const id = proveedor && datos[CAMPO_ID[proveedor]];
  return id ? { proveedor, id } : null;
}

// ─── Aplicar en Firestore el estado de una suscripción ────────────────────
// Lo llaman los webhooks. Si algo falla lanza un error, el webhook responde
// 500 y el proveedor vuelve a avisar.
async function aplicarSuscripcion(proveedor, id) {
  const s = await leerSuscripcion(proveedor, id);
  if (!s.uid || !s.rol) {
    console.warn("Suscripción sin usuario o con plan desconocido:", proveedor, id);
    return;
  }
  const db = getDb();
  const ref = db.collection("usuarios").doc(s.uid);
  const esActual = (v) => v && v.proveedor === proveedor && v.id === id;

  if (s.estado === "activa") {
    const pendientes = await db.runTransaction(async (tx) => {
      const datos = (await tx.get(ref)).data() || {};
      const actual = vigente(datos);
      const cola = [...(datos.suscripcionesACancelar || [])];
      const encolar = (x) => {
        if (!cola.some((c) => c.proveedor === x.proveedor && c.id === x.id)) cola.push(x);
      };

      // Aviso atrasado de un plan que ya fue reemplazado: no pisa al nuevo
      const esVieja = actual && !esActual(actual) && datos.suscripcionCreada
        && new Date(s.creada) < new Date(datos.suscripcionCreada);
      if (esVieja) {
        encolar({ proveedor, id });
        tx.set(ref, { suscripcionesACancelar: cola }, { merge: true });
        return cola;
      }

      // Cualquier otra suscripción guardada se da de baja: nunca se cobran dos
      for (const p of ["mp", "paypal"]) {
        const otra = datos[CAMPO_ID[p]];
        if (otra && !(p === proveedor && otra === id)) encolar({ proveedor: p, id: otra });
      }
      const otroProveedor = proveedor === "mp" ? "paypal" : "mp";
      tx.set(ref, {
        rol: s.rol,
        [CAMPO_ID[proveedor]]: id,
        [CAMPO_ID[otroProveedor]]: null,
        suscripcionProveedor: proveedor,
        suscripcionCreada: s.creada || new Date().toISOString(),
        suscripcionesACancelar: cola,
        bajaProgramada: false,
        accesoHasta: null,
        planSiguiente: null,
        [`${proveedor}Activacion`]: new Date().toISOString(),
      }, { merge: true });
      return cola;
    });

    const fallidas = [];
    for (const p of pendientes) {
      try {
        await cancelarSiEsDe(s.uid, p.proveedor, p.id);
      } catch (err) {
        console.error("No se pudo cancelar la suscripción anterior:", err);
        fallidas.push(p);
      }
    }
    if (pendientes.length) await ref.set({ suscripcionesACancelar: fallidas }, { merge: true });
    if (fallidas.length) throw new Error("Queda una suscripción anterior sin cancelar");
    return;
  }

  if (s.estado === "cancelada" || s.estado === "pausada") {
    await db.runTransaction(async (tx) => {
      const datos = (await tx.get(ref)).data() || {};
      if (!esActual(vigente(datos))) return; // era un plan ya reemplazado
      if (datos.bajaProgramada) return; // la baja pedida desde el perfil ya fijó la fecha
      const hasta = s.estado === "cancelada" ? finDelPeriodo(s) : null;
      tx.set(ref, hasta
        ? { bajaProgramada: true, accesoHasta: hasta, planSiguiente: "publico" }
        : { rol: `${s.rol}_cancelado`, [`${proveedor}Cancelacion`]: new Date().toISOString() },
      { merge: true });
    });
  }
}

module.exports = {
  getDb, uidDesdeToken, getPaypalAccessToken, leerSuscripcion,
  cancelarSiEsDe, finDelPeriodo, vigente, aplicarSuscripcion,
};

// perfil.js
// Suma al modal «Mi Perfil» las opciones para subir o bajar de plan.
// Se incluye al final de cada página que tiene ese modal (#profile-role).
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, getDoc } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

const firebaseConfig = {
    apiKey: "AIzaSyBbvpUaTAyeRGT0yxY-YswQab5dRalx5uc",
    authDomain: "ludosofia-1cdc7.firebaseapp.com",
    projectId: "ludosofia-1cdc7"
};
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const NOMBRES = { publico: 'Público', socio: 'Socio', fundador: 'Fundador' };
const BOTON = 'block w-full border-[3px] border-xul_ink py-2 px-3 mb-3 font-black text-sm text-center uppercase tracking-widest shadow-[4px_4px_0px_#2A2A2A] transition-colors';
const SUBIR = `${BOTON} bg-xul_yellow text-xul_ink hover:bg-xul_ink hover:text-white`;
const BAJAR = `${BOTON} bg-white text-xul_ink hover:bg-xul_terra hover:text-white`;

const ERRORES = {
    sesion: 'Tu sesión venció. Salí, volvé a ingresar y probá de nuevo.',
    sin_suscripcion: 'No encontramos un pago asociado a tu cuenta. Escribinos y lo resolvemos.',
    configuracion: 'El cambio de plan todavía no está habilitado. Escribinos y lo resolvemos.'
};
const ERROR_GENERAL = 'No pudimos hacer el cambio y tu plan sigue igual. Probá de nuevo en unos minutos.';

let panel = null;

function crear(tag, clase, texto) {
    const el = document.createElement(tag);
    el.className = clase;
    if (texto) el.textContent = texto;
    return el;
}

function fecha(iso) {
    return new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
}

async function llamarApi(user, cuerpo) {
    const res = await fetch('/api/membresia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
        body: JSON.stringify(cuerpo)
    });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(datos.error || 'general');
    return datos;
}

function enlacePlan(plan, texto) {
    const a = crear('a', SUBIR, texto);
    a.href = `suscripcion.html?plan=${plan}`;
    return a;
}

function botonBaja(user, datos, plan, destino, texto) {
    const b = crear('button', BAJAR, texto);
    b.type = 'button';
    b.onclick = () => confirmarBaja(user, datos, plan, destino);
    return b;
}

function confirmarBaja(user, datos, plan, destino) {
    const explicacion = destino === 'socio'
        ? `Vas a cancelar la renovación de ${NOMBRES[plan]}. Seguís con ese plan hasta el final de lo que ya pagaste, y después podés activar Socio. No se cobra nada automáticamente.`
        : `Vas a cancelar la renovación de ${NOMBRES[plan]}. Seguís con ese plan hasta el final de lo que ya pagaste, y después tu cuenta pasa a Público.`;
    const aviso = crear('p', 'font-sans text-sm text-gray-700 mb-3 text-left', explicacion);
    aviso.setAttribute('role', 'status');
    const si = crear('button', BAJAR, 'Confirmar');
    const no = crear('button', SUBIR, 'Volver');
    si.type = no.type = 'button';
    no.onclick = () => mostrar(user, datos);
    si.onclick = async () => {
        si.disabled = no.disabled = true;
        si.textContent = 'Un momento...';
        try {
            const r = await llamarApi(user, { accion: 'baja', planSiguiente: destino });
            mostrar(user, { ...datos, bajaProgramada: true, ...r });
        } catch (err) {
            console.error('Error al cambiar de plan:', err);
            aviso.textContent = ERRORES[err.message] || ERROR_GENERAL;
            si.remove();
            no.disabled = false;
        }
    };
    panel.replaceChildren(aviso, si, no);
}

function mostrar(user, datos) {
    const rol = (datos.rol || 'publico').toLowerCase();
    const plan = rol === 'socio_fundador' ? 'fundador' : (rol === 'socio' || rol === 'fundador' ? rol : 'publico');
    const items = [crear('p', 'font-bold text-xs uppercase tracking-widest text-gray-500 mb-3', 'Cambiar de plan')];
    const subirAFundador = () => {
        if (datos.suscripcionPeriodo !== 'anual') return enlacePlan('fundador', 'Subir a Fundador');
        const a = enlacePlan('fundador', 'Escribinos para subir a Fundador');
        a.href = 'consultor.html#contacto';
        return a;
    };
    const nota = (t) => items.push(crear('p', 'font-sans text-sm text-gray-700 mb-3 text-left', t));

    if (rol.endsWith('_pendiente')) nota('Tu pago todavía no figura como confirmado. Si ya pagaste, esperá unos minutos antes de volver a intentarlo.');

    if (plan !== 'publico' && datos.bajaProgramada && datos.accesoHasta) {
        nota(datos.planSiguiente === 'socio'
            ? `Tu plan ${NOMBRES[plan]} sigue activo hasta el ${fecha(datos.accesoHasta)} y no se renueva. Desde esa fecha podés activar Socio.`
            : `Tu plan ${NOMBRES[plan]} sigue activo hasta el ${fecha(datos.accesoHasta)} y no se renueva. Después tu cuenta pasa a Público.`);
        if (plan === 'socio') items.push(subirAFundador());
    } else if (plan === 'publico') {
        items.push(enlacePlan('socio', 'Subir a Socio'), enlacePlan('fundador', 'Subir a Fundador'));
    } else if (plan === 'socio') {
        items.push(subirAFundador(), botonBaja(user, datos, plan, 'publico', 'Bajar a Público'));
    } else {
        items.push(botonBaja(user, datos, plan, 'socio', 'Bajar a Socio'), botonBaja(user, datos, plan, 'publico', 'Bajar a Público'));
    }
    panel.replaceChildren(...items);
}

onAuthStateChanged(auth, async (user) => {
    const rolEl = document.getElementById('profile-role');
    if (!rolEl) return;
    if (!user) {
        panel?.remove();
        panel = null;
        return;
    }
    if (!panel) {
        panel = crear('div', 'mb-3');
        panel.id = 'profile-planes';
        rolEl.parentElement.insertAdjacentElement('afterend', panel);
        // Que en pantallas bajas se pueda llegar a «Cerrar Sesión»
        const caja = rolEl.parentElement.parentElement;
        caja.style.maxHeight = '90vh';
        caja.style.overflowY = 'auto';
    }
    try {
        const snap = await getDoc(doc(db, 'usuarios', user.uid));
        const datos = snap.exists() ? snap.data() : {};
        if (datos.bajaProgramada && datos.accesoHasta && new Date(datos.accesoHasta) <= new Date()) {
            await llamarApi(user, { accion: 'actualizar' });
            localStorage.setItem('rol_usuario', 'publico');
            window.location.reload();
            return;
        }
        mostrar(user, datos);
    } catch (err) {
        console.error('Error al cargar las opciones de plan:', err);
    }
});

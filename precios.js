// precios.js
// ÚNICO lugar donde se cambian precios, beneficios y planes de pago.
// Lo usan index, suscripcion, faqs y curso_azar, y también los webhooks (api/).
//
// Para actualizar los precios en pesos: cambiar tipoCambio y poner los montos nuevos
// en los planes de Mercado Pago. Los dos tienen que coincidir.

(function (raiz) {
    const LUDO = {
        // Se revisa cada tres meses, con aviso previo a los socios. Próxima revisión: 1/5/2027.
        // Pesos = USD × (1 + recargo) × tipoCambio, redondeado a 100. Dólar del 31/12/2026.
        tipoCambio: 1662,
        recargo: 0.10,
        mesesPorAnio: 10, // el año completo cuesta 10 meses

        // Precio por mes, en USD
        mensual: {
            AR:  { socio: 10, fundador: 15 }, // Mercado Pago, se cobra en pesos con el recargo
            INT: { socio: 15, fundador: 20 }  // PayPal, se cobra en USD
        },

        // Cursos y consultoría, en USD. En Argentina se muestra al lado el valor en pesos.
        servicios: { clase: 10, consultoriaPublico: 25, consultoriaSocio: 20, consultoriaFundador: 15 },
        textos: { descuentoSocio: '40%', consultoriaMinutos: '40' },

        // IDs de los planes NUEVOS. Mientras uno esté vacío, la web no deja pagar ese plan.
        // Mercado Pago → Suscripciones → Crear plan: el ID es lo que sigue a preapproval_plan_id=
        // PayPal → Suscripciones → Crear plan: el ID empieza con P-
        planes: {
            mp: {
                socio:    { mensual: '', anual: '' },
                fundador: { mensual: '', anual: '' }
            },
            paypal: {
                socio:    { mensual: '', anual: '' },
                fundador: { mensual: '', anual: '' }
            }
        },

        // Planes con el precio viejo. No se ofrecen más, pero los webhooks tienen que reconocerlos.
        planesAnteriores: {
            mp: {
                'de1ab5218f6346b492ce47cc6be53385': { rol: 'socio', periodo: 'mensual' },
                'a83d97070a10460391a08efd923cd0bd': { rol: 'fundador', periodo: 'anual' }
            },
            paypal: {
                'P-25F417313S297331VNIKEUVI': { rol: 'socio', periodo: 'mensual' },
                'P-96X51494K0392870MNIKEVUI': { rol: 'fundador', periodo: 'anual' }
            }
        }
    };

    LUDO.enPesos = (usd) => Math.round(usd * (1 + LUDO.recargo) * LUDO.tipoCambio / 100) * 100;

    // Lo que se cobra: pesos en Argentina, USD en el exterior
    LUDO.monto = function (region, rol, periodo) {
        const usd = LUDO.mensual[region][rol];
        return (region === 'AR' ? LUDO.enPesos(usd) : usd) * (periodo === 'anual' ? LUDO.mesesPorAnio : 1);
    };

    // Qué plan es un ID de Mercado Pago o PayPal: { rol, periodo } o null
    LUDO.buscarPlan = function (proveedor, id) {
        if (!id) return null;
        for (const rol of ['socio', 'fundador']) {
            for (const periodo of ['mensual', 'anual']) {
                if (LUDO.planes[proveedor][rol][periodo] === id) return { rol, periodo };
            }
        }
        return LUDO.planesAnteriores[proveedor][id] || null;
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = LUDO;
        return;
    }
    raiz.LUDO = LUDO;

    // ─── En la página ─────────────────────────────────────────────────────
    const guardado = (clave) => { try { return localStorage.getItem(clave); } catch { return null; } };
    const guardar = (clave, valor) => { try { localStorage.setItem(clave, valor); } catch { /* sin almacenamiento */ } };

    LUDO.region = guardado('ludo_region_elegida') || guardado('ludo_region') || 'AR';
    LUDO.periodo = guardado('ludo_periodo') === 'anual' ? 'anual' : 'mensual';

    const pesos = (monto) => `$ ${monto.toLocaleString('es-AR')}`;

    LUDO.textoPrecio = function (rol) {
        const monto = LUDO.monto(LUDO.region, rol, LUDO.periodo);
        return LUDO.region === 'AR' ? pesos(monto) : `USD ${monto}`;
    };

    LUDO.textoDato = function (clave) {
        if (clave in LUDO.textos) return LUDO.textos[clave];
        const usd = LUDO.servicios[clave];
        return LUDO.region === 'AR' ? `USD ${usd} (${pesos(LUDO.enPesos(usd))})` : `USD ${usd}`;
    };

    LUDO.elegir = function (cambio) {
        if (cambio.region) { LUDO.region = cambio.region; guardar('ludo_region_elegida', cambio.region); }
        if (cambio.periodo) { LUDO.periodo = cambio.periodo; guardar('ludo_periodo', cambio.periodo); }
        pintar();
        document.dispatchEvent(new Event('ludo:precios'));
    };

    function pintar() {
        document.querySelectorAll('[data-precio]').forEach((el) => { el.textContent = LUDO.textoPrecio(el.dataset.precio); });
        document.querySelectorAll('[data-periodo]').forEach((el) => { el.textContent = LUDO.periodo === 'anual' ? '/ año' : '/ mes'; });
        document.querySelectorAll('[data-nota-periodo]').forEach((el) => {
            el.textContent = LUDO.periodo === 'anual' ? `Pagás ${LUDO.mesesPorAnio} meses en vez de 12` : 'Cancelá cuando quieras';
        });
        document.querySelectorAll('[data-dato]').forEach((el) => { el.textContent = LUDO.textoDato(el.dataset.dato); });
        document.querySelectorAll('[data-elegir]').forEach((b) => {
            const [campo, valor] = b.dataset.elegir.split(':');
            const activo = LUDO[campo] === valor;
            b.setAttribute('aria-pressed', activo);
            b.classList.toggle('bg-xul_ink', activo);
            b.classList.toggle('text-white', activo);
            b.classList.toggle('bg-white', !activo);
            b.classList.toggle('text-xul_ink', !activo);
        });
    }

    // Región por IP, salvo que la persona ya la haya elegido. ipapi.co: 1000 consultas gratis por día.
    async function detectarRegion() {
        if (guardado('ludo_region_elegida')) return;
        if (guardado('ludo_region') && Date.now() - Number(guardado('ludo_region_ts') || 0) < 86400000) return;
        try {
            const d = await (await fetch('https://ipapi.co/json/')).json();
            if (!d.country_code) return;
            const region = d.country_code === 'AR' ? 'AR' : 'INT';
            guardar('ludo_region', region);
            guardar('ludo_region_ts', Date.now().toString());
            if (guardado('ludo_region_elegida') || region === LUDO.region) return;
            LUDO.region = region;
            pintar();
            document.dispatchEvent(new Event('ludo:precios'));
        } catch { /* queda Argentina, y se puede cambiar a mano */ }
    }

    function iniciar() {
        document.querySelectorAll('[data-elegir]').forEach((b) => b.addEventListener('click', () => {
            const [campo, valor] = b.dataset.elegir.split(':');
            LUDO.elegir({ [campo]: valor });
        }));
        pintar();
        if (document.querySelector('[data-precio]')) detectarRegion();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})(typeof window !== 'undefined' ? window : globalThis);

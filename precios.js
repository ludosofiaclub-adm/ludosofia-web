// precios.js
// ÚNICO lugar donde se cambian precios, beneficios y planes de pago.
// Lo usan index, suscripcion, faqs y curso_azar, y también los webhooks (api/).
//
// Para actualizar los precios en pesos: cambiar tipoCambio y los montos de AR,
// y cambiar el monto de los planes en Mercado Pago. Los dos tienen que coincidir.

(function (raiz) {
    const LUDO = {
        // Dólar oficial, venta, Banco Nación, 30/12/2026. Pesos = USD × 1,10 × tipo de cambio, redondeado a 100.
        tipoCambio: 1655,
        precios: {
            AR: { // Mercado Pago. Socio USD 10 y Fundador USD 15, más 10%
                socio:    { mensual: 18200, anual: 182000 },
                fundador: { mensual: 27300, anual: 273000 }
            },
            INT: { // PayPal, en USD
                socio:    { mensual: 15, anual: 150 },
                fundador: { mensual: 20, anual: 200 }
            }
        },

        // PROVISORIO: descuentoSocio y consultoría están a confirmar
        datos: {
            clase: 'USD 10',
            descuentoSocio: '40%',
            consultoriaMinutos: '40',
            consultoriaPublico: 'USD 25',
            consultoriaSocio: 'USD 20',
            consultoriaFundador: 'USD 15'
        },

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

    LUDO.textoPrecio = function (rol) {
        const monto = LUDO.precios[LUDO.region][rol][LUDO.periodo];
        return LUDO.region === 'AR' ? `$ ${monto.toLocaleString('es-AR')}` : `USD ${monto}`;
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
            el.textContent = LUDO.periodo === 'anual' ? 'Pagás 10 meses en vez de 12' : 'Cancelá cuando quieras';
        });
        document.querySelectorAll('[data-dato]').forEach((el) => { el.textContent = LUDO.datos[el.dataset.dato]; });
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

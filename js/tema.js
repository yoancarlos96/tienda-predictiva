(function () {
    'use strict';
    const CLAVE = 'tienda-unificada-tema';
    const TEMAS = [
        { id: 'claro', nombre: 'Claro' },
        { id: 'oscuro', nombre: 'Oscuro' },
        { id: 'azul-claro', nombre: 'Azul claro' },
        { id: 'violeta-oscuro', nombre: 'Violeta oscuro' }
    ];
    const TEMA_DEFECTO = 'claro';
    const VALIDOS = TEMAS.map(t => t.id);
    let actual = TEMA_DEFECTO;
    let memoria = null;

    function normalizar(id) {
        return VALIDOS.includes(id) ? id : TEMA_DEFECTO;
    }

    function leerGuardado() {
        try {
            const guardado = window.localStorage.getItem(CLAVE);
            return guardado ? normalizar(guardado) : memoria;
        } catch (e) {
            return memoria;
        }
    }

    function guardar(id) {
        memoria = id;
        try {
            window.localStorage.setItem(CLAVE, id);
        } catch (e) { }
    }

    function aplicar(id, persistir) {
        const tema = normalizar(id);
        actual = tema;
        document.documentElement.setAttribute('data-tema', tema);
        if (persistir) guardar(tema);
        const selector = document.getElementById('selectorTema');
        if (selector && selector.value !== tema) selector.value = tema;
        document.dispatchEvent(new CustomEvent('tema-cambiado', { detail: { tema } }));
    }

    function token(nombre, respaldo) {
        try {
            const valor = window.getComputedStyle(document.documentElement).getPropertyValue(nombre);
            return valor && valor.trim() ? valor.trim() : (respaldo || '');
        } catch (e) {
            return respaldo || '';
        }
    }

    // El selector de tema vive únicamente en Configuración; aquí se conecta si está en la página.
    function conectarSelector() {
        const selector = document.getElementById('selectorTema');
        if (!selector) return;
        if (!selector.options.length) {
            TEMAS.forEach(t => {
                const opcion = document.createElement('option');
                opcion.value = t.id;
                opcion.textContent = t.nombre;
                selector.appendChild(opcion);
            });
        }
        selector.value = actual;
        if (selector.dataset.temaConectado === '1') return;
        selector.dataset.temaConectado = '1';
        selector.addEventListener('change', () => aplicar(selector.value, true));
    }

    function iniciar() {
        aplicar(actual, false);
        conectarSelector();
        window.addEventListener('storage', event => {
            if (event.key !== CLAVE) return;
            aplicar(event.newValue || TEMA_DEFECTO, false);
        });
        window.addEventListener('pageshow', () => {
            const guardado = leerGuardado();
            if (guardado && guardado !== actual) aplicar(guardado, false);
        });
    }

    window.TemaApp = {
        temas: TEMAS.slice(),
        actual: () => actual,
        aplicar: id => aplicar(id, true),
        token
    };

    actual = normalizar(leerGuardado() || TEMA_DEFECTO);
    document.documentElement.setAttribute('data-tema', actual);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();

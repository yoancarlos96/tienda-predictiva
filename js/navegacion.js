(function () {
    'use strict';
    const CONFIG_KEY = 'tienda_config';

    function almacenActivo() {
        try {
            const raw = localStorage.getItem(CONFIG_KEY);
            const cfg = raw ? JSON.parse(raw) : {};
            return !!(cfg && cfg.almacenActivo === true);
        } catch (e) {
            return false;
        }
    }

    function aplicar() {
        const activo = almacenActivo();
        document.documentElement.setAttribute('data-almacen-activo', activo ? 'true' : 'false');
        document.querySelectorAll('[data-nav-almacen]').forEach(el => {
            if (activo) el.removeAttribute('aria-hidden');
            else el.setAttribute('aria-hidden', 'true');
        });
    }

    // Oculta los accesos al almacén desde el primer pintado si está desactivado
    const style = document.createElement('style');
    style.id = 'estiloNavAlmacen';
    style.textContent = 'html:not([data-almacen-activo="true"]) [data-nav-almacen] { display: none !important; }';
    (document.head || document.documentElement).appendChild(style);

    aplicar();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', aplicar);
    } else {
        aplicar();
    }
    window.addEventListener('storage', event => {
        if (event.key === CONFIG_KEY) aplicar();
    });
    window.addEventListener('pageshow', aplicar);

    window.NavegacionApp = { aplicar, almacenActivo };
})();

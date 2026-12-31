(function () {
    'use strict';
    const App = window.EstadisticasApp;
    App.renderTodo = function () {
        const ctx = App.construirContexto();
        App.ultimoAnalisis = ctx;
        App.renderResumen(ctx);
        App.renderKPIs(ctx);
        App.renderTemporal(ctx);
        App.renderProductos(ctx);
        App.renderAlertasPanel(ctx);
        App.renderAvanzado(ctx);
        App.llenarSelectsComparador(ctx);
        App.inicializarComparadorRangos();
        App.compararRangosLibres(true);
    };

    function cambiarOrdenProducto(key) {
        if (App.ordenProductos === key) App.direccionProductos = App.direccionProductos === 1 ? -1 : 1;
        else {
            App.ordenProductos = key;
            App.direccionProductos = key === 'nombre' ? 1 : -1;
        }
        const sel = document.getElementById('ordenProductos');
        if (sel && sel.value !== key) sel.value = key;
        if (App.ultimoAnalisis) App.renderProductos(App.ultimoAnalisis);
    }

    function conectarEventos() {
        const btnToggleResumen = document.getElementById('btnToggleResumen');
        const panelResumen = document.getElementById('panelResumen');
        const boxResumen = document.getElementById('resumenEstadisticas');
        let resumenAbierto = false;
        function aplicarEstadoResumen(abierto) {
            resumenAbierto = abierto;
            if (boxResumen) boxResumen.hidden = !abierto;
            if (panelResumen) panelResumen.classList.toggle('collapsed', !abierto);
            if (btnToggleResumen) {
                btnToggleResumen.setAttribute('aria-expanded', abierto ? 'true' : 'false');
                btnToggleResumen.textContent = abierto ? 'Ocultar resumen' : 'Mostrar resumen';
            }
        }
        aplicarEstadoResumen(false);
        if (btnToggleResumen) btnToggleResumen.addEventListener('click', () => aplicarEstadoResumen(!resumenAbierto));

        const selRango = document.getElementById('rango');
        const selDesde = document.getElementById('desde');
        const selHasta = document.getElementById('hasta');
        const btnAplicarRango = document.getElementById('btnAplicarRango');
        const contenedorPersonalizado = document.getElementById('rangoPersonalizado');

        if (selRango) {
            selRango.addEventListener('change', (e) => {
                App.rangoActual = e.target.value;
                if (contenedorPersonalizado) contenedorPersonalizado.hidden = App.rangoActual !== 'personalizado';
                if (App.rangoActual === 'personalizado') {
                    if (selDesde && !selDesde.value && App.todosLosDias.length) selDesde.value = App.todosLosDias[0].fecha;
                    if (selHasta && !selHasta.value && App.todosLosDias.length) selHasta.value = App.todosLosDias[App.todosLosDias.length - 1].fecha;
                    return;
                }
                App.aplicarFiltro();
                App.renderTodo();
            });
        }
        if (btnAplicarRango) {
            btnAplicarRango.addEventListener('click', () => {
                App.fechaDesde = selDesde ? selDesde.value : '';
                App.fechaHasta = selHasta ? selHasta.value : '';
                if (!App.fechaDesde && !App.fechaHasta) {
                    App.toast('Elige al menos una fecha (desde o hasta)', 'warning');
                    return;
                }
                App.rangoActual = 'personalizado';
                if (selRango) selRango.value = 'personalizado';
                App.aplicarFiltro();
                App.renderTodo();
                App.toast('Rango aplicado', 'success');
            });
        }

        const selVista = document.getElementById('vistaTemporal');
        if (selVista) selVista.addEventListener('change', (e) => {
            App.vistaTemporal = e.target.value;
            if (!App.ultimoAnalisis) return;
            App.renderTemporal(App.ultimoAnalisis);
            App.llenarSelectsComparador(App.ultimoAnalisis);
        });
        const selOrdenTemporal = document.getElementById('ordenTemporal');
        if (selOrdenTemporal) selOrdenTemporal.addEventListener('change', (e) => {
            App.ordenTemporal = e.target.value;
            if (App.ultimoAnalisis) App.renderTemporal(App.ultimoAnalisis);
        });
        const selMetrica = document.getElementById('metricaGrafica');
        if (selMetrica) selMetrica.addEventListener('change', (e) => {
            App.metricaGrafica = e.target.value;
            if (App.ultimoAnalisis) App.dibujarGraficaTemporal(App.ultimoAnalisis);
        });
        const selTipoGrafica = document.getElementById('tipoGrafica');
        if (selTipoGrafica) selTipoGrafica.addEventListener('change', (e) => {
            App.tipoGrafica = e.target.value;
            if (App.ultimoAnalisis) App.dibujarGraficaTemporal(App.ultimoAnalisis);
        });
        const chkComparar = document.getElementById('compararAnterior');
        if (chkComparar) chkComparar.addEventListener('change', (e) => {
            App.compararAnterior = e.target.checked;
            if (App.ultimoAnalisis) App.dibujarGraficaTemporal(App.ultimoAnalisis);
        });
        const chkTendencia = document.getElementById('mostrarTendencia');
        if (chkTendencia) chkTendencia.addEventListener('change', (e) => {
            App.mostrarTendencia = e.target.checked;
            if (App.ultimoAnalisis) App.dibujarGraficaTemporal(App.ultimoAnalisis);
        });
        const btnExportPng = document.getElementById('btnExportPng');
        if (btnExportPng) btnExportPng.addEventListener('click', () => App.exportarGraficoPNG());

        const selOrdenProductos = document.getElementById('ordenProductos');
        if (selOrdenProductos) {
            selOrdenProductos.addEventListener('change', (e) => {
                App.ordenProductos = e.target.value;
                App.direccionProductos = e.target.value === 'nombre' ? 1 : -1;
                if (App.ultimoAnalisis) App.renderProductos(App.ultimoAnalisis);
            });
        }
        document.querySelectorAll('#tablaRanking th.sortable').forEach(th => {
            const activar = () => cambiarOrdenProducto(th.dataset.sort);
            th.addEventListener('click', activar);
            th.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activar(); }
            });
        });
        const buscar = document.getElementById('buscarProducto');
        if (buscar) {
            buscar.addEventListener('input', (e) => {
                App.busquedaProducto = e.target.value;
                if (App.ultimoAnalisis) App.renderProductos(App.ultimoAnalisis);
            });
        }
        const btnVerTodos = document.getElementById('btnVerTodosProductos');
        if (btnVerTodos) btnVerTodos.addEventListener('click', () => {
            App.verTodosProductos = !App.verTodosProductos;
            if (App.ultimoAnalisis) App.renderProductos(App.ultimoAnalisis);
        });
        const tbodyRanking = document.querySelector('#tablaRanking tbody');
        if (tbodyRanking) {
            tbodyRanking.addEventListener('click', (e) => {
                const tr = e.target.closest('tr[data-clave]');
                if (tr) App.abrirModalProducto(tr.dataset.clave);
            });
            tbodyRanking.addEventListener('keydown', (e) => {
                if (e.key !== 'Enter' && e.key !== ' ') return;
                const tr = e.target.closest('tr[data-clave]');
                if (tr) { e.preventDefault(); App.abrirModalProducto(tr.dataset.clave); }
            });
        }

        const modal = document.getElementById('modalProducto');
        const btnCerrarModal = document.getElementById('btnCerrarModal');
        if (btnCerrarModal) btnCerrarModal.addEventListener('click', () => App.cerrarModalProducto());
        if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) App.cerrarModalProducto(); });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && modal && !modal.hidden) App.cerrarModalProducto();
        });

        const selCompA = document.getElementById('compA');
        const selCompB = document.getElementById('compB');
        if (selCompA) selCompA.addEventListener('change', () => App.renderComparacion());
        if (selCompB) selCompB.addEventListener('change', () => App.renderComparacion());
        const btnExportComp = document.getElementById('btnExportComp');
        if (btnExportComp) btnExportComp.addEventListener('click', () => App.exportarComparacionActual());
        const btnCompararRangos = document.getElementById('btnCompararRangos');
        if (btnCompararRangos) btnCompararRangos.addEventListener('click', () => App.compararRangosLibres(false));
        const btnExportCompRangos = document.getElementById('btnExportCompRangos');
        if (btnExportCompRangos) btnExportCompRangos.addEventListener('click', () => App.exportarComparacionRangos());

        const btnRefresh = document.getElementById('btnRefresh');
        if (btnRefresh) btnRefresh.addEventListener('click', async () => {
            try {
                await App.cargarDatos();
                App.renderTodo();
                App.toast('Datos actualizados', 'success');
            } catch (e) { console.error(e); App.toast('Error al actualizar datos', 'error'); }
        });
        const btnExportCsv = document.getElementById('btnExportCsv');
        if (btnExportCsv) btnExportCsv.addEventListener('click', () => App.exportarCSV());
        const btnExportRanking = document.getElementById('btnExportRanking');
        if (btnExportRanking) btnExportRanking.addEventListener('click', () => App.exportarRankingCSV());

        let resizeTimer = null;
        window.addEventListener('resize', () => {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(() => App.dibujarTodasLasGraficas(), 200);
        });
        document.addEventListener('tema-cambiado', () => {
            if (App.ultimoAnalisis && typeof App.dibujarTodasLasGraficas === 'function') App.dibujarTodasLasGraficas();
        });
    }

    async function init() {
        try {
            conectarEventos();
            await App.abrirDB();
            await App.cargarDatos();
            App.renderTodo();
            if (window.RespaldosApp) {
                try { await window.RespaldosApp.backupAutomaticoDiario(App.db); } catch (e) { console.error(e); }
            }
        } catch (e) {
            console.error(e);
            alert('Error al iniciar: ' + e.message);
        }
    }

    init();
})();

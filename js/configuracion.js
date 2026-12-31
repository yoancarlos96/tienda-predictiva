(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { ALMACEN_STORE, STORE, num, formatoMoneda } = Core;
    const RespaldosApp = window.RespaldosApp;
    let db = null;
    let toastTimer = null;

    function toast(msg, tipo) {
        const el = document.getElementById('toast');
        if (!el) return;
        el.textContent = msg;
        el.className = 'toast show ' + (tipo || '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.className = 'toast ' + (tipo || ''); }, 3000);
    }

    function escapeHtml(valor) {
        return String(valor === null || valor === undefined ? '' : valor)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function guardarDia(dia) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const req = tx.objectStore(STORE).put(dia);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function pintarEstadoAlmacen() {
        const activo = Core.almacenActivo();
        const chk = document.getElementById('chkActivarAlmacen');
        const badge = document.getElementById('estadoAlmacen');
        const texto = document.getElementById('textoEstadoAlmacen');
        if (chk) chk.checked = activo;
        if (badge) {
            badge.className = 'status-badge ' + (activo ? 'ok' : 'warning');
            badge.textContent = activo ? 'Activado' : 'Desactivado';
        }
        if (texto) texto.textContent = activo ? 'Activado' : 'Desactivado';
    }

    async function renderResumenAlmacen() {
        const box = document.getElementById('resumenAlmacen');
        if (!box) return;
        let productos = [];
        try {
            productos = await Core.dbGetAllStore(db, ALMACEN_STORE);
        } catch (e) {
            productos = [];
        }
        const lista = (productos || []).filter(p => p && String(p.nombre || '').trim());
        let unidades = 0;
        let valorVenta = 0;
        let valorCosto = 0;
        lista.forEach(p => {
            const cantidad = num(p.cantidad);
            const precio = num(p.precio);
            const costo = (p.costo !== undefined && p.costo !== null && p.costo !== '') ? num(p.costo) : precio;
            unidades += cantidad;
            valorVenta += cantidad * precio;
            valorCosto += cantidad * costo;
        });
        box.replaceChildren();
        const stats = [
            ['Productos', String(lista.length)],
            ['Unidades', unidades.toFixed(0)],
            ['Valor a venta', formatoMoneda(valorVenta)],
            ['Valor a costo', formatoMoneda(valorCosto)]
        ];
        stats.forEach(([label, valor]) => {
            const d = document.createElement('div');
            d.className = 'config-stat';
            const s = document.createElement('span');
            s.textContent = label;
            const strong = document.createElement('strong');
            strong.textContent = valor;
            d.appendChild(s);
            d.appendChild(strong);
            box.appendChild(d);
        });
        const nota = document.createElement('p');
        nota.className = 'panel-note config-stats-note';
        nota.textContent = lista.length
            ? 'El almacén tiene productos guardados.'
            : 'No hay productos en el almacén.';
        nota.style.gridColumn = '1 / -1';
        nota.style.margin = '0';
        box.appendChild(nota);
    }

    function pintarEstadoDrive() {
        const el = document.getElementById('driveStatus');
        if (!el) return;
        let config = {};
        let state = {};
        try { config = JSON.parse(localStorage.getItem('gdrive_config')) || {}; } catch (e) { config = {}; }
        try { state = JSON.parse(localStorage.getItem('sync_state')) || {}; } catch (e) { state = {}; }
        if (!config || !config.clientId) {
            el.textContent = 'Sin configurar';
            return;
        }
        if (state && state.lastSync) {
            const fecha = new Date(state.lastSync);
            el.textContent = 'Configurado · última sincronización: ' + (isNaN(fecha.getTime()) ? state.lastSync : fecha.toLocaleString('es'));
        } else {
            el.textContent = 'Configurado · sin sincronizaciones';
        }
    }

    async function renderTablaBackups() {
        if (!db || !RespaldosApp) return;
        const tbody = document.querySelector('#tablaBackups tbody');
        if (!tbody) return;
        const lista = await RespaldosApp.listar(db);
        if (!lista.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="empty-row">Sin respaldos</td></tr>';
            return;
        }
        tbody.innerHTML = lista.map(b => {
            const dias = b.meta && b.meta.diasCount !== undefined ? b.meta.diasCount : (b.dias ? b.dias.length : 0);
            const productos = b.meta && b.meta.productosCount !== undefined ? b.meta.productosCount : 0;
            return `<tr>
                <td>${escapeHtml(new Date(b.timestamp).toLocaleString('es-ES'))}</td>
                <td>${b.tipo === 'auto' ? '🤖 Auto' : '✋ Manual'}</td>
                <td>${escapeHtml(dias)}</td>
                <td>${escapeHtml(productos)}</td>
                <td>${((b.tamano || 0) / 1024).toFixed(1)} KB</td>
                <td class="backup-cell-actions">
                    <button class="btn btn-primary btn-sm" type="button" data-restore="${Number(b.id)}">Restaurar</button>
                    <button class="btn btn-danger btn-sm" type="button" data-del="${Number(b.id)}" aria-label="Eliminar respaldo">Eliminar</button>
                </td>
            </tr>`;
        }).join('');
        tbody.querySelectorAll('[data-restore]').forEach(btn => btn.addEventListener('click', () => restaurarBackup(parseInt(btn.dataset.restore, 10))));
        tbody.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', () => eliminarBackup(parseInt(btn.dataset.del, 10))));
    }

    async function restaurarBackup(id) {
        const backup = (await RespaldosApp.listar(db)).find(b => b.id === id);
        if (!backup) { toast('Respaldo no encontrado', 'error'); return; }
        if (!confirm('¿Restaurar este respaldo? Se reemplazarán TODOS los datos actuales.')) return;
        if (!confirm('Última confirmación: los datos actuales se perderán. ¿Continuar?')) return;
        try {
            await RespaldosApp.restaurar(db, backup);
            await renderTablaBackups();
            await renderResumenAlmacen();
            toast('Respaldo restaurado', 'success');
        } catch (e) {
            console.error(e);
            toast('Error al restaurar el respaldo', 'error');
        }
    }

    async function eliminarBackup(id) {
        if (!confirm('¿Eliminar este respaldo?')) return;
        try {
            await RespaldosApp.eliminar(db, id);
            await renderTablaBackups();
            toast('Respaldo eliminado', 'success');
        } catch (e) {
            toast('Error al eliminar el respaldo', 'error');
        }
    }

    async function exportarTodosBackups() {
        const lista = await RespaldosApp.listar(db);
        if (!lista.length) { toast('No hay respaldos', 'warning'); return; }
        RespaldosApp.exportar(lista);
        toast('Respaldos exportados', 'success');
    }

    async function limpiarBackups() {
        if (!confirm('¿Eliminar TODOS los respaldos?')) return;
        if (!confirm('Última confirmación: acción irreversible.')) return;
        try {
            await RespaldosApp.limpiar(db);
            await renderTablaBackups();
            toast('Respaldos eliminados', 'success');
        } catch (e) {
            toast('Error al eliminar los respaldos', 'error');
        }
    }

    async function obtenerDb() {
        if (!db) db = await Core.abrirDB();
        return db;
    }

    function conectarEventosDatos() {
        const GD = window.GestionDatos;
        if (!GD) return;

        const enlazarBoton = (id, fn) => {
            const el = document.getElementById(id);
            if (el) el.addEventListener('click', fn);
        };
        const mensajeError = (accion, e) => {
            console.error(e);
            toast(`Error al ${accion}: ` + (e && e.message ? e.message : 'desconocido'), 'error');
        };

        enlazarBoton('btnExportInvJSON', async () => {
            try {
                const res = await GD.exportarInventarioJSON(await obtenerDb());
                toast(`JSON exportado (${res.dias} día(s))`, 'success');
            } catch (e) { mensajeError('exportar JSON del inventario', e); }
        });
        enlazarBoton('btnExportInvCSV', async () => {
            try {
                const res = await GD.exportarInventarioCSV(await obtenerDb());
                toast(`CSV exportado (${res.filas} fila(s))`, 'success');
            } catch (e) { mensajeError('exportar CSV del inventario', e); }
        });
        enlazarBoton('btnExportAlmJSON', async () => {
            try {
                const res = await GD.exportarAlmacenJSON(await obtenerDb());
                toast(`JSON exportado (${res.productos} producto(s))`, 'success');
            } catch (e) { mensajeError('exportar JSON del almacén', e); }
        });
        enlazarBoton('btnExportAlmCSV', async () => {
            try {
                const res = await GD.exportarAlmacenCSV(await obtenerDb());
                toast(`CSV exportado (${res.filas} fila(s))`, 'success');
            } catch (e) { mensajeError('exportar CSV del almacén', e); }
        });

        const enlazarImportacion = (btnId, inputId, importar, etiqueta) => {
            const btn = document.getElementById(btnId);
            const input = document.getElementById(inputId);
            if (!btn || !input) return;
            btn.addEventListener('click', () => {
                input.value = '';
                input.click();
            });
            input.addEventListener('change', async () => {
                const file = input.files && input.files[0];
                if (!file) return;
                input.value = '';
                try {
                    const res = await importar(file);
                    if (res && res.cancelado) {
                        toast(res.error || 'Importación cancelada', res.error ? 'error' : 'warning');
                        return;
                    }
                    await renderResumenAlmacen();
                    toast(`Importación de ${etiqueta} completada`, 'success');
                } catch (e) {
                    mensajeError(`importar ${etiqueta}`, e);
                }
            });
        };
        enlazarImportacion('btnImportInv', 'fileImportInv',
            async file => GD.importarInventarioJSON(await obtenerDb(), file), 'inventario');
        enlazarImportacion('btnImportAlm', 'fileImportAlm',
            async file => GD.importarAlmacenJSON(await obtenerDb(), file), 'almacén');

        enlazarBoton('btnClearInv', async () => {
            try {
                const res = await GD.limpiarInventario(await obtenerDb());
                if (res && res.cancelado) {
                    toast(res.error || 'Operación cancelada', res.error ? 'error' : 'warning');
                    return;
                }
                await renderResumenAlmacen();
                toast('Inventario eliminado', 'success');
            } catch (e) { mensajeError('limpiar el inventario', e); }
        });
        enlazarBoton('btnClearAlm', async () => {
            try {
                const res = await GD.limpiarAlmacen(await obtenerDb());
                if (res && res.cancelado) {
                    toast(res.error || 'Operación cancelada', res.error ? 'error' : 'warning');
                    return;
                }
                await renderResumenAlmacen();
                toast('Almacén eliminado', 'success');
            } catch (e) { mensajeError('limpiar el almacén', e); }
        });
    }

    async function repararHistorial() {
        const todos = await Core.dbGetAll(db);
        const res = Core.evaluarArchivoHistorial(todos);
        const cambios = res.cambiados || [];
        if (!cambios.length) {
            toast('Sin cambios: no hay productos que archivar en el historial', 'success');
            return;
        }
        await RespaldosApp.crear(db, 'manual');
        for (const d of cambios) await guardarDia(d);
        await renderTablaBackups();
        toast(`${res.archivados} registro(s) de ${res.productosArchivados.size} producto(s) archivado(s) en ${cambios.length} día(s)`, 'success');
    }

    function conectarEventos() {
        const chk = document.getElementById('chkActivarAlmacen');
        if (chk) {
            chk.addEventListener('change', () => {
                const activo = chk.checked;
                Core.guardarConfig({ almacenActivo: activo });
                pintarEstadoAlmacen();
                if (window.NavegacionApp) window.NavegacionApp.aplicar();
                toast(activo
                    ? 'Almacén activado: Estadísticas e Inteligencia lo incluirán al abrirlas.'
                    : 'Almacén desactivado: Estadísticas e Inteligencia funcionan como antes.', 'success');
            });
        }

        const btnBackup = document.getElementById('btnBackup');
        if (btnBackup) btnBackup.addEventListener('click', async () => {
            try {
                await RespaldosApp.crear(db, 'manual');
                await renderTablaBackups();
                toast('Respaldo creado', 'success');
            } catch (e) {
                console.error(e);
                toast('Error al crear el respaldo', 'error');
            }
        });
        const btnExportBackups = document.getElementById('btnExportBackups');
        if (btnExportBackups) btnExportBackups.addEventListener('click', exportarTodosBackups);
        const btnClearBackups = document.getElementById('btnClearBackups');
        if (btnClearBackups) btnClearBackups.addEventListener('click', limpiarBackups);

        const btnRepararArchivo = document.getElementById('btnRepararArchivo');
        if (btnRepararArchivo) btnRepararArchivo.addEventListener('click', async () => {
            if (!confirm(`Se archivarán los productos sin stock por más de ${Core.DIAS_SIN_STOCK_ARCHIVO} días en todo el historial: pasarán a estado archivado y se ocultarán de las hojas (seguirán visibles en búsquedas). Se creará un respaldo antes de guardar los cambios. ¿Continuar?`)) return;
            try {
                btnRepararArchivo.disabled = true;
                await repararHistorial();
            } catch (e) {
                console.error(e);
                toast('Error al reparar el historial', 'error');
            } finally {
                btnRepararArchivo.disabled = false;
            }
        });
    }

    async function init() {
        try {
            pintarEstadoAlmacen();
            pintarEstadoDrive();
            if (window.NavegacionApp) window.NavegacionApp.aplicar();
            conectarEventos();
            conectarEventosDatos();
            db = await Core.abrirDB();
            await renderResumenAlmacen();
            await RespaldosApp.backupAutomaticoDiario(db);
            await renderTablaBackups();
            window.addEventListener('focus', () => { pintarEstadoDrive(); });
            document.addEventListener('click', () => {
                const overlay = document.getElementById('syncOverlay');
                if (!overlay || overlay.style.display === 'none') pintarEstadoDrive();
            });
        } catch (e) {
            console.error(e);
            toast('Error al iniciar la configuración: ' + (e && e.message ? e.message : 'desconocido'), 'error');
        }
    }

    init();
})();

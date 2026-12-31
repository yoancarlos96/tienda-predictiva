(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { STORE, num, formatoMoneda, normalizarNombre, idProducto } = Core;
    let db = null;
    let productosCache = [];
    let ordenActual = 'alfabetico';
    let filtroBusqueda = '';
    let historial = [];
    let rehacerHistorial = [];
    const MAX_HISTORIAL = 5;

    function hoyISO() {
        const d = new Date();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${d.getFullYear()}-${m}-${day}`;
    }

    function formatearFechaEs(iso) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '';
        const [y, m, d] = iso.split('-');
        return `${d}/${m}/${y}`;
    }

    let toastTimer = null;
    function toast(msg, tipo) {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.className = 'toast show ' + (tipo || '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.className = 'toast ' + (tipo || '');
        }, 2800);
    }

    function confirmarDoble({ titulo, mensaje, extraHTML, textoOk, validarAntesDeCerrar }) {
        return new Promise((resolve) => {
            const overlay = document.getElementById('confirmOverlay');
            const titleEl = document.getElementById('confirmTitle');
            const msgEl = document.getElementById('confirmMessage');
            const extraEl = document.getElementById('confirmExtra');
            const btnOk = document.getElementById('btnConfirmOk');
            const btnCancel = document.getElementById('btnConfirmCancel');
            titleEl.textContent = titulo || 'Confirmar';
            msgEl.textContent = mensaje || '';
            extraEl.innerHTML = extraHTML || '';
            extraEl.style.display = extraHTML ? 'block' : 'none';
            btnOk.textContent = textoOk || 'Confirmar';
            overlay.classList.add('active');
            function limpiar(resultado) {
                overlay.classList.remove('active');
                btnOk.removeEventListener('click', onOk);
                btnCancel.removeEventListener('click', onCancel);
                overlay.removeEventListener('click', onOverlay);
                resolve(resultado);
            }
            function onOk() {
                if (typeof validarAntesDeCerrar === 'function' && !validarAntesDeCerrar()) {
                    return;
                }
                limpiar(true);
            }
            function onCancel() { limpiar(false); }
            function onOverlay(e) { if (e.target === overlay) limpiar(false); }
            btnOk.addEventListener('click', onOk);
            btnCancel.addEventListener('click', onCancel);
            overlay.addEventListener('click', onOverlay);
        });
    }

    function actualizarBotonesHistorial() {
        const btnUndo = document.getElementById('btnUndo');
        if (btnUndo) {
            btnUndo.disabled = historial.length === 0;
            btnUndo.title = historial.length > 0
                ? `Deshacer último cambio (${historial.length}/${MAX_HISTORIAL} disponibles · Ctrl+Z)`
                : 'Sin cambios para deshacer';
        }
        const btnRedo = document.getElementById('btnRedo');
        if (btnRedo) {
            btnRedo.disabled = rehacerHistorial.length === 0;
            btnRedo.title = rehacerHistorial.length > 0
                ? `Rehacer cambio (${rehacerHistorial.length}/${MAX_HISTORIAL} disponibles · Ctrl+Y)`
                : 'Sin cambios para rehacer';
        }
    }

    function guardarEnHistorial() {
        const copia = JSON.parse(JSON.stringify(productosCache));
        if (historial.length > 0) {
            const ultimo = JSON.stringify(historial[historial.length - 1]);
            if (ultimo === JSON.stringify(copia)) return;
        }
        historial.push(copia);
        if (historial.length > MAX_HISTORIAL) {
            historial.shift();
        }
        rehacerHistorial = [];
        actualizarBotonesHistorial();
    }

    async function deshacer() {
        if (historial.length === 0) return;
        const actual = JSON.parse(JSON.stringify(productosCache));
        rehacerHistorial.push(actual);
        if (rehacerHistorial.length > MAX_HISTORIAL) {
            rehacerHistorial.shift();
        }
        productosCache = historial.pop();
        await persistirCache();
        for (const p of productosCache) {
            if (p && idProducto(p) !== null) await sincronizarNombreTienda(p.id, p.nombre);
        }
        render();
        actualizarBotonesHistorial();
        toast(`Cambio deshecho (${historial.length} restantes)`, 'success');
    }

    async function rehacer() {
        if (rehacerHistorial.length === 0) return;
        const actual = JSON.parse(JSON.stringify(productosCache));
        historial.push(actual);
        if (historial.length > MAX_HISTORIAL) {
            historial.shift();
        }
        productosCache = rehacerHistorial.pop();
        await persistirCache();
        for (const p of productosCache) {
            if (p && idProducto(p) !== null) await sincronizarNombreTienda(p.id, p.nombre);
        }
        render();
        actualizarBotonesHistorial();
        toast(`Cambio rehecho (${rehacerHistorial.length} restantes)`, 'success');
    }

    function obtenerListaOrdenada() {
        let lista = productosCache.map((p, i) => ({ producto: p, idx: i }));
        const busqueda = normalizarNombre(filtroBusqueda);
        if (busqueda) {
            lista = lista.filter(({ producto }) => normalizarNombre(producto.nombre || '').includes(busqueda));
        }
        
        if (ordenActual === 'alfabetico') {
            lista.sort((a, b) => {
                const na = (a.producto.nombre || '').toLowerCase();
                const nb = (b.producto.nombre || '').toLowerCase();
                return na.localeCompare(nb, 'es');
            });
        } else if (ordenActual === 'cantidad') {
            lista.sort((a, b) => {
                return num(b.producto.cantidad) - num(a.producto.cantidad);
            });
        } else if (ordenActual === 'precio') {
            lista.sort((a, b) => {
                return num(b.producto.precio) - num(a.producto.precio);
            });
        }
        
        return lista;
    }

    function dbGetAllProductos() {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readonly');
            const req = tx.objectStore('almacen_productos').getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    function dbPutProducto(producto) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readwrite');
            const req = tx.objectStore('almacen_productos').put(producto);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function dbDeleteProducto(id) {
        const pid = idProducto(id);
        if (pid === null) return Promise.resolve();
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readwrite');
            const req = tx.objectStore('almacen_productos').delete(pid);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function dbClearAlmacen() {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readwrite');
            const req = tx.objectStore('almacen_productos').clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    // Reescribe todo el almacén desde la caché (usado por deshacer/rehacer)
    async function persistirCache() {
        await dbClearAlmacen();
        for (const p of productosCache) {
            if (p && idProducto(p) !== null) await dbPutProducto(p);
        }
    }

    // Garantiza IDs en la caché del almacén (datos legacy)
    async function asegurarIDsEnCache() {
        let cambios = false;
        for (const p of productosCache) {
            if (!p) continue;
            if (idProducto(p) === null) {
                try { p.id = await Core.siguienteID(db); cambios = true; }
                catch (e) { console.error('No se pudo asignar ID:', e); }
            } else if (p.id !== idProducto(p)) {
                p.id = idProducto(p);
                cambios = true;
            }
        }
        if (cambios) await persistirCache();
        return cambios;
    }

    // Busca por nombre el ID de un producto ya existente en la tienda (para enlazar el mismo producto)
    async function idDeTiendaPorNombre(nombreNorm, idsEnUso) {
        if (!nombreNorm) return null;
        try {
            const dias = await Core.dbGetAll(db);
            dias.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
            for (const d of dias) {
                const items = (d && d.items) || [];
                for (let i = items.length - 1; i >= 0; i--) {
                    const p = items[i];
                    if (!p || normalizarNombre(p.nombre) !== nombreNorm) continue;
                    const pid = idProducto(p);
                    if (pid !== null && !idsEnUso.has(pid)) return pid;
                }
            }
        } catch (e) {
            console.error('No se pudo buscar el ID en la tienda:', e);
        }
        return null;
    }

    // Mantiene el mismo nombre en los días de la tienda para el mismo ID (sin pisar nombres en conflicto)
    async function sincronizarNombreTienda(id, nuevoNombre) {
        const pid = idProducto(id);
        if (pid === null) return;
        try {
            const dias = await Core.dbGetAll(db);
            const cambios = [];
            const norm = normalizarNombre(nuevoNombre);
            dias.forEach(d => {
                if (!d || !Array.isArray(d.items)) return;
                const enConflicto = d.items.some(p => p && idProducto(p) !== pid && normalizarNombre(p.nombre) === norm);
                if (enConflicto) return;
                let cambio = false;
                d.items.forEach(p => {
                    if (p && idProducto(p) === pid && p.nombre !== nuevoNombre) {
                        p.nombre = nuevoNombre;
                        cambio = true;
                    }
                });
                if (cambio) cambios.push(d);
            });
            if (!cambios.length) return;
            await new Promise((resolve, reject) => {
                const tx = db.transaction(STORE, 'readwrite');
                const store = tx.objectStore(STORE);
                cambios.forEach(d => store.put(d));
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            });
        } catch (e) {
            console.error('No se pudo sincronizar el nombre en la tienda:', e);
        }
    }

    const tbody = document.getElementById('tbody');
    const totalGeneralEl = document.getElementById('totalGeneral');
    const ordenSelect = document.getElementById('orden');
    const printHeader = document.getElementById('printHeader');

    function render() {
        tbody.innerHTML = '';
        printHeader.textContent = `Almacén - ${formatearFechaEs(hoyISO())}`;
        let totalGeneral = 0;
        const lista = obtenerListaOrdenada();
        if (lista.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 7;
            td.className = 'empty-msg';
            const busqueda = normalizarNombre(filtroBusqueda);
            if (busqueda) {
                td.textContent = `No se encontraron productos que coincidan con "${filtroBusqueda}".`;
            } else if (productosCache.length === 0) {
                td.textContent = 'No hay productos en el almacén. Haz clic en "Añadir" para agregar productos.';
            } else {
                td.textContent = 'No hay productos activos en el almacén.';
            }
            tr.appendChild(td);
            tbody.appendChild(tr);
            totalGeneralEl.textContent = formatoMoneda(0);
            return;
        }
        lista.forEach(({ producto: p, idx }) => {
            const valorTotal = num(p.precio) * num(p.cantidad);
            totalGeneral += valorTotal;
            const tr = document.createElement('tr');
            const tdNombre = document.createElement('td');
            tdNombre.setAttribute('data-label', 'Producto');
            const nombreWrap = document.createElement('div');
            nombreWrap.className = 'nombre-celda';
            const inputNombre = document.createElement('input');
            inputNombre.type = 'text';
            inputNombre.className = 'cell-input name';
            inputNombre.value = p.nombre || '';
            inputNombre.addEventListener('change', async (e) => {
                const nuevoNombre = e.target.value.trim();
                const nombreAnterior = productosCache[idx].nombre || '';
                if (!nuevoNombre) {
                    e.target.value = nombreAnterior;
                    toast('El nombre no puede estar vacío', 'error');
                    return;
                }
                if (nuevoNombre === nombreAnterior) return;
                const nombreNorm = normalizarNombre(nuevoNombre);
                const dup = productosCache.findIndex((item, i) =>
                    i !== idx && normalizarNombre(item.nombre) === nombreNorm
                );
                if (dup !== -1) {
                    e.target.value = nombreAnterior;
                    toast(`Ya existe "${productosCache[dup].nombre}".`, 'error');
                    return;
                }
                guardarEnHistorial();
                // Mismo ID: se actualiza el registro sin borrar/reinsertar
                productosCache[idx].nombre = nuevoNombre;
                await dbPutProducto(productosCache[idx]);
                await sincronizarNombreTienda(productosCache[idx].id, nuevoNombre);
                if (ordenActual === 'alfabetico') render();
            });
            if (idProducto(p) !== null) {
                tr.dataset.id = String(idProducto(p));
                inputNombre.title = `ID: ${idProducto(p)}`;
            }
            nombreWrap.appendChild(inputNombre);
            tdNombre.appendChild(nombreWrap);
            tr.appendChild(tdNombre);

            const tdPrecio = document.createElement('td');
            tdPrecio.setAttribute('data-label', 'Precio ($)');
            const inputPrecio = document.createElement('input');
            inputPrecio.type = 'number';
            inputPrecio.className = 'cell-input';
            inputPrecio.step = '0.01';
            inputPrecio.min = '0';
            inputPrecio.value = p.precio || 0;
            inputPrecio.addEventListener('change', async (e) => {
                const v = parseFloat(e.target.value);
                if (isNaN(v) || v < 0) {
                    e.target.value = productosCache[idx].precio;
                    toast('Precio inválido', 'error');
                    return;
                }
                guardarEnHistorial();
                productosCache[idx].precio = v;
                await dbPutProducto(productosCache[idx]);
                render();
            });
            tdPrecio.appendChild(inputPrecio);
            tr.appendChild(tdPrecio);

            const tdCosto = document.createElement('td');
            tdCosto.setAttribute('data-label', 'Costo ($)');
            const inputCosto = document.createElement('input');
            inputCosto.type = 'number';
            inputCosto.className = 'cell-input';
            inputCosto.step = '1';
            inputCosto.min = '0';
            inputCosto.value = p.costo || 0;
            inputCosto.addEventListener('change', async (e) => {
                const v = parseFloat(e.target.value);
                if (isNaN(v) || v < 0) {
                    e.target.value = productosCache[idx].costo;
                    toast('Costo inválido', 'error');
                    return;
                }
                guardarEnHistorial();
                productosCache[idx].costo = v;
                await dbPutProducto(productosCache[idx]);
                render();
            });
            tdCosto.appendChild(inputCosto);
            tr.appendChild(tdCosto);

            const tdCantidad = document.createElement('td');
            tdCantidad.setAttribute('data-label', 'Cantidad en almacén');
            const inputCantidad = document.createElement('input');
            inputCantidad.type = 'number';
            inputCantidad.className = 'cell-input';
            inputCantidad.step = '1';
            inputCantidad.min = '0';
            inputCantidad.value = p.cantidad || 0;
            inputCantidad.addEventListener('change', async (e) => {
                const v = parseFloat(e.target.value);
                if (isNaN(v) || v < 0) {
                    e.target.value = productosCache[idx].cantidad;
                    toast('Cantidad inválida', 'error');
                    return;
                }
                guardarEnHistorial();
                productosCache[idx].cantidad = v;
                await dbPutProducto(productosCache[idx]);
                render();
            });
            tdCantidad.appendChild(inputCantidad);
            tr.appendChild(tdCantidad);

            const tdValorTotal = document.createElement('td');
            tdValorTotal.className = 'calculated';
            tdValorTotal.setAttribute('data-label', 'Valor total ($)');
            tdValorTotal.textContent = formatoMoneda(valorTotal);
            tr.appendChild(tdValorTotal);

            const tdEstado = document.createElement('td');
            tdEstado.setAttribute('data-label', 'Estado');
            const spanEstado = document.createElement('span');
            spanEstado.className = p.cantidad > 0 ? 'badge-archivado' : 'badge-inactivo';
            spanEstado.textContent = p.cantidad > 0 ? 'Disponible' : 'Agotado';
            tdEstado.appendChild(spanEstado);
            tr.appendChild(tdEstado);

            const tdAcciones = document.createElement('td');
            tdAcciones.className = 'actions-cell';
            tdAcciones.setAttribute('data-label', 'Acciones');
            
            const btnEdit = document.createElement('button');
            btnEdit.className = 'btn-warning';
            btnEdit.textContent = '✏';
            btnEdit.title = 'Editar';
            btnEdit.addEventListener('click', () => abrirModalEditar(idx));
            tdAcciones.appendChild(btnEdit);
            
            const btnDelete = document.createElement('button');
            btnDelete.className = 'btn-danger';
            btnDelete.textContent = '🗑';
            btnDelete.title = 'Eliminar';
            btnDelete.addEventListener('click', () => eliminarProducto(idx));
            tdAcciones.appendChild(btnDelete);
            
            tr.appendChild(tdAcciones);
            tbody.appendChild(tr);
        });
        totalGeneralEl.textContent = formatoMoneda(totalGeneral);
    }

    const modalOverlay = document.getElementById('modalOverlay');
    const modalTitle = document.getElementById('modalTitle');
    const editIndex = document.getElementById('editIndex');
    const inputNombre = document.getElementById('inputNombre');
    const inputPrecio = document.getElementById('inputPrecio');
    const inputCosto = document.getElementById('inputCosto');
    const inputCantidad = document.getElementById('inputCantidad');
    const grupoIdProducto = document.getElementById('grupoIdProducto');
    const inputIdProducto = document.getElementById('inputIdProducto');

    function mostrarIdEnModal(id) {
        const pid = idProducto(id);
        if (grupoIdProducto && inputIdProducto) {
            if (pid !== null) {
                inputIdProducto.value = String(pid);
                grupoIdProducto.style.display = '';
            } else {
                inputIdProducto.value = '';
                grupoIdProducto.style.display = 'none';
            }
        }
    }

    function abrirModalNuevo() {
        modalTitle.textContent = 'Añadir Producto al Almacén';
        editIndex.value = '-1';
        mostrarIdEnModal(null);
        inputNombre.value = '';
        inputPrecio.value = '';
        inputCosto.value = '';
        inputCantidad.value = '';
        modalOverlay.classList.add('active');
        inputNombre.focus();
    }

    function abrirModalEditar(idx) {
        const p = productosCache[idx];
        modalTitle.textContent = 'Editar Producto del Almacén';
        editIndex.value = String(idx);
        mostrarIdEnModal(p.id);
        inputNombre.value = p.nombre || '';
        inputPrecio.value = p.precio || 0;
        inputCosto.value = p.costo || 0;
        inputCantidad.value = p.cantidad || 0;
        modalOverlay.classList.add('active');
        inputNombre.focus();
    }

    function cerrarModal() {
        modalOverlay.classList.remove('active');
    }

    async function guardarModal() {
        const nombre = inputNombre.value.trim();
        if (!nombre) {
            toast('Ingresa un nombre de producto.', 'error');
            inputNombre.focus();
            return;
        }
        const idx = parseInt(editIndex.value, 10);
        const nombreNorm = normalizarNombre(nombre);
        const duplicado = productosCache.findIndex((p, i) =>
            i !== idx && normalizarNombre(p.nombre) === nombreNorm
        );
        if (duplicado !== -1) {
            const original = productosCache[duplicado].nombre;
            await confirmarDoble({
                titulo: 'Producto duplicado',
                mensaje: `Ya existe un producto llamado "${original}" en el almacén.`,
                extraHTML: `Los nombres se comparan sin distinguir mayúsculas/minúsculas.<br>
                    <strong>No se puede guardar un duplicado.</strong>`,
                textoOk: 'Entendido'
            });
            inputNombre.focus();
            inputNombre.select();
            return;
        }

        const campos = [
            { el: inputPrecio, nombre: 'Precio', min: 0 },
            { el: inputCosto, nombre: 'Costo', min: 0 },
            { el: inputCantidad, nombre: 'Cantidad', min: 0 }
        ];
        for (const c of campos) {
            const val = c.el.value === '' ? 0 : parseFloat(c.el.value);
            if (isNaN(val)) {
                toast(`"${c.nombre}" debe ser un número válido.`, 'error');
                c.el.focus();
                return;
            }
            if (val < c.min) {
                toast(`"${c.nombre}" no puede ser negativo (valor: ${val}).`, 'error');
                c.el.focus();
                return;
            }
        }

        const previo = (idx >= 0 && productosCache[idx]) ? productosCache[idx] : null;
        const nombreAnterior = previo ? (previo.nombre || '') : '';
        let id = previo ? idProducto(previo) : null;
        if (id === null) {
            // Mismo nombre que un producto de la tienda -> mismo ID; si no, ID nuevo
            const idsEnUso = new Set(productosCache.map(p => idProducto(p)).filter(v => v !== null));
            id = await idDeTiendaPorNombre(nombreNorm, idsEnUso);
            if (id === null) {
                try { id = await Core.siguienteID(db); }
                catch (e) { console.error('No se pudo asignar un ID al producto:', e); }
            }
        }
        const nuevo = {};
        if (id !== null) nuevo.id = id;
        Object.assign(nuevo, {
            nombre,
            precio: num(inputPrecio.value),
            costo: num(inputCosto.value),
            cantidad: num(inputCantidad.value)
        });

        if (previo) {
            guardarEnHistorial();
            // Mismo keyPath (id): renombrar no borra ni cambia el ID
            productosCache[idx] = nuevo;
        } else {
            guardarEnHistorial();
            productosCache.push(nuevo);
        }
        await dbPutProducto(nuevo);
        if (previo && previo.nombre !== nombre) {
            await sincronizarNombreTienda(nuevo.id, nombre);
        }
        cerrarModal();
        render();
        toast('Producto guardado en el almacén', 'success');
    }

    async function eliminarProducto(idx) {
        const p = productosCache[idx];
        const ok = await confirmarDoble({
            titulo: 'Eliminar producto del almacén',
            mensaje: `¿Eliminar "${p.nombre}" del almacén?`,
            extraHTML: '<strong>Esta acción no se puede deshacer.</strong> El producto se eliminará del almacén.',
            textoOk: 'Eliminar'
        });
        if (!ok) return;
        guardarEnHistorial();
        await dbDeleteProducto(p.id);
        productosCache.splice(idx, 1);
        render();
        toast('Producto eliminado del almacén', 'success');
    }

    // Event listeners
    document.getElementById('btnAddProduct').addEventListener('click', abrirModalNuevo);
    document.getElementById('btnCancelModal').addEventListener('click', cerrarModal);
    document.getElementById('btnSaveModal').addEventListener('click', guardarModal);
    document.getElementById('btnUndo').addEventListener('click', deshacer);
    const btnRedoEl = document.getElementById('btnRedo');
    if (btnRedoEl) btnRedoEl.addEventListener('click', rehacer);
    modalOverlay.addEventListener('click', (e) => {
        if (e.target === modalOverlay) cerrarModal();
    });
    document.addEventListener('keydown', (e) => {
        if (modalOverlay.classList.contains('active') && e.key === 'Enter') { guardarModal(); }
        if (modalOverlay.classList.contains('active') && e.key === 'Escape') { cerrarModal(); }
    });
    document.addEventListener('keydown', (e) => {
        const el = document.activeElement;
        const escribiendo = el && (
            el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable
        );
        if (!escribiendo && (e.key === 'f' || e.key === 'F')) {
            if (!e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                const inputBuscar = document.getElementById('inputBuscar');
                if (inputBuscar) {
                    inputBuscar.focus();
                    inputBuscar.select();
                }
            }
        }
        if (e.key === 'Escape' && document.activeElement ===
            document.getElementById('inputBuscar')) {
            const inputBuscar = document.getElementById('inputBuscar');
            inputBuscar.value = '';
            filtroBusqueda = '';
            render();
            inputBuscar.blur();
        }
    });
    document.getElementById('btnPrint').addEventListener('click', () => window.print());
    document.getElementById('inputBuscar').addEventListener('input', (e) => {
        filtroBusqueda = e.target.value;
        render();
    });

    document.addEventListener('keydown', (e) => {
        if (modalOverlay.classList.contains('active')) return;
        const mod = e.ctrlKey || e.metaKey;
        if (!mod) return;
        const keyLower = e.key.toLowerCase();
        if (keyLower === 'z' && !e.shiftKey && historial.length > 0) {
            const el = document.activeElement;
            if (el && el.classList && el.classList.contains('cell-input')) {
                el.blur();
            }
            e.preventDefault();
            deshacer();
        } else if ((keyLower === 'y' || (keyLower === 'z' && e.shiftKey)) && rehacerHistorial.length > 0) {
            e.preventDefault();
            rehacer();
        }
    });

    // Initialize
    async function init() {
        try {
            // Use Core.abrirDB() which now includes the warehouse store
            db = await Core.abrirDB();

            // Load products from warehouse
            productosCache = await dbGetAllProductos();
            await asegurarIDsEnCache();
            render();
        } catch (e) {
            console.error('Error inicializando almacén:', e);
            toast('No se pudo abrir la base de datos del almacén.', 'error');
        }
    }

    init();
})();
(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { STORE, ALMACEN_STORE, num, celdaCsvSegura, idProducto } = Core;

    function descargarBlob(blob, nombre) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombre;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function csvEscape(v) {
        const s = celdaCsvSegura(v);
        if (/[",\n\r;]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
        return s;
    }

    function clearStore(db, storeName) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function putDia(db, fecha, items) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const req = tx.objectStore(STORE).put({ fecha, items });
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function putProductoAlmacen(db, producto) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(ALMACEN_STORE, 'readwrite');
            const req = tx.objectStore(ALMACEN_STORE).put(producto);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    async function leerArchivoJSON(file) {
        const texto = await file.text();
        try {
            return JSON.parse(texto);
        } catch (e) {
            throw new Error('El archivo no es un JSON válido.');
        }
    }

    // ============================================
    // INVENTARIO (TIENDA)
    // ============================================
    async function exportarInventarioJSON(db) {
        const todos = await Core.dbGetAll(db);
        const salida = {
            app: 'Control de Almacén',
            exportado: new Date().toISOString(),
            version: Core.DB_VERSION,
            dias: todos
                .filter(r => r.items && r.items.length > 0)
                .sort((a, b) => a.fecha.localeCompare(b.fecha))
                .map(r => ({
                    fecha: r.fecha,
                    productos: r.items.map(p => {
                        const item = {
                            nombre: p.nombre,
                            precio: num(p.precio),
                            costo: num(p.costo !== undefined ? p.costo : p.precio),
                            inicio: num(p.inicio),
                            entradas: num(p.entradas),
                            mermas: num(p.mermas),
                            final: num(p.final),
                            estado: Core.estadoProducto(p)
                        };
                        if (idProducto(p) !== null) item.id = idProducto(p);
                        if (Core.fechaISOValida(p.estadoFecha)) item.estadoFecha = p.estadoFecha;
                        return item;
                    })
                }))
        };
        const blob = new Blob([JSON.stringify(salida, null, 2)], { type: 'application/json' });
        descargarBlob(blob, `almacen_backup_${Core.hoyISO()}.json`);
        return { archivo: `almacen_backup_${Core.hoyISO()}.json`, dias: salida.dias.length };
    }

    async function exportarInventarioCSV(db) {
        const todos = await Core.dbGetAll(db);
        const filas = [
            ['Fecha', 'ID', 'Producto', 'Precio', 'Costo', 'Inicio', 'Entradas', 'Mermas', 'Final', 'Vendido', 'Subtotal', 'Estado']
        ];
        todos
            .filter(r => r.items && r.items.length > 0)
            .sort((a, b) => a.fecha.localeCompare(b.fecha))
            .forEach(r => {
                r.items.forEach(p => {
                    const vendido = Core.calcularVendido(p);
                    const subtotal = vendido * num(p.precio);
                    const costoReal = p.costo !== undefined ? p.costo : p.precio;
                    filas.push([
                        r.fecha,
                        idProducto(p) !== null ? idProducto(p) : '',
                        p.nombre,
                        num(p.precio).toFixed(2),
                        num(costoReal).toFixed(2),
                        num(p.inicio),
                        num(p.entradas),
                        num(p.mermas),
                        num(p.final),
                        vendido,
                        subtotal.toFixed(2),
                        Core.estadoProducto(p) === 'archivado' ? 'Archivado' : 'Activo'
                    ]);
                });
            });
        const csv = filas.map(f => f.map(csvEscape).join(';')).join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        descargarBlob(blob, `almacen_${Core.hoyISO()}.csv`);
        return { archivo: `almacen_${Core.hoyISO()}.csv`, filas: filas.length - 1 };
    }

    function validarImportInventario(obj) {
        if (!obj || typeof obj !== 'object') throw new Error('El archivo no tiene el formato esperado.');
        if (!Array.isArray(obj.dias)) throw new Error('Falta la propiedad "dias".');
        const vistos = new Set();
        for (const d of obj.dias) {
            if (!d.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(d.fecha)) {
                throw new Error(`Fecha inválida: ${d.fecha}`);
            }
            if (vistos.has(d.fecha)) {
                throw new Error(`Fecha duplicada en el archivo: ${d.fecha}`);
            }
            vistos.add(d.fecha);
            if (!Array.isArray(d.productos)) throw new Error(`"productos" inválido en ${d.fecha}`);
            for (const p of d.productos) {
                if (!p.nombre || typeof p.nombre !== 'string') {
                    throw new Error(`Producto sin nombre en ${d.fecha}`);
                }
                ['precio', 'costo', 'inicio', 'entradas', 'mermas', 'final'].forEach(c => {
                    if (p[c] != null) {
                        if (typeof p[c] !== 'number' || isNaN(p[c])) {
                            throw new Error(`Campo "${c}" inválido en "${p.nombre}" (${d.fecha})`);
                        }
                        if (p[c] < 0) {
                            throw new Error(`Campo "${c}" no puede ser negativo en "${p.nombre}" (${d.fecha}): ${p[c]}`);
                        }
                    }
                });
                if (p.estado != null && p.estado !== 'activo' && p.estado !== 'archivado') {
                    throw new Error(`Estado inválido en "${p.nombre}" (${d.fecha}): ${p.estado}`);
                }
                if (p.estadoFecha != null && !Core.fechaISOValida(p.estadoFecha)) {
                    throw new Error(`Fecha de estado inválida en "${p.nombre}" (${d.fecha}): ${p.estadoFecha}`);
                }
                if (p.id != null && idProducto(p) === null) {
                    throw new Error(`ID inválido en "${p.nombre}" (${d.fecha}): ${p.id}`);
                }
            }
        }
        return true;
    }

    async function normalizarImportInventario(db, obj) {
        const dias = obj.dias.map(d => ({
            fecha: d.fecha,
            items: d.productos.map(p => {
                const item = {
                    nombre: String(p.nombre),
                    precio: num(p.precio),
                    costo: num(p.costo !== undefined ? p.costo : p.precio),
                    inicio: num(p.inicio),
                    entradas: num(p.entradas),
                    mermas: num(p.mermas),
                    final: num(p.final),
                    estado: p.estado === 'archivado' ? 'archivado' : 'activo'
                };
                if (idProducto(p) !== null) item.id = idProducto(p);
                if (Core.fechaISOValida(p.estadoFecha)) item.estadoFecha = p.estadoFecha;
                return item;
            })
        }));
        let almacen = [];
        let contador = 0;
        try { almacen = await Core.almacenProductos(db); } catch (e) { almacen = []; }
        try { contador = await Core.obtenerContador(db); } catch (e) { contador = 0; }
        // Los productos legacy sin ID se enlazan por nombre con el almacén o reciben uno nuevo
        const res = Core.asignarIDsEnMemoria(dias, almacen.map(p => Object.assign({}, p)), contador + 1);
        return { dias: res.dias, maxId: res.maxId };
    }

    async function importarInventarioJSON(db, file) {
        const obj = await leerArchivoJSON(file);
        validarImportInventario(obj);
        const preparado = await normalizarImportInventario(db, obj);
        const dias = preparado.dias;
        const totalProductos = dias.reduce((s, d) => s + d.items.length, 0);
        const ok1 = confirm(
            `Se van a importar ${dias.length} día(s) con ${totalProductos} producto(s) en total.\n\n` +
            `⚠ Esta operación reemplazará los datos actuales del inventario.\n` +
            `Fechas en el archivo: ${dias.map(d => Core.formatearFechaEs(d.fecha)).join(', ')}\n\n` +
            `Se pedirá una segunda confirmación antes de aplicar los cambios.`
        );
        if (!ok1) return { cancelado: true };
        const ok2 = confirm(
            '¿Confirmar importación?\n\n' +
            'Se borrará la base de datos actual del inventario y se cargarán los datos del archivo.\n' +
            'Última advertencia: esta acción no se puede deshacer.\n¿Deseas continuar?'
        );
        if (!ok2) return { cancelado: true };
        await clearStore(db, STORE);
        for (const d of dias) await putDia(db, d.fecha, d.items);
        await Core.asegurarContador(db, preparado.maxId);
        return { importado: true, dias: dias.length, productos: totalProductos };
    }

    async function limpiarInventario(db) {
        const ok1 = confirm(
            'Se eliminarán TODOS los días y productos del inventario guardados en este navegador.\n\n' +
            '⚠ Esta acción es irreversible. Se recomienda exportar un respaldo en JSON antes de continuar.'
        );
        if (!ok1) return { cancelado: true };
        const palabra = prompt('Confirmación final: escribe BORRAR (en mayúsculas) para eliminar todo el inventario.');
        if (palabra === null) return { cancelado: true };
        if (palabra.trim() !== 'BORRAR') {
            return { cancelado: true, error: 'Debes escribir BORRAR en mayúsculas para confirmar.' };
        }
        await clearStore(db, STORE);
        return { eliminado: true };
    }

    // ============================================
    // ALMACÉN
    // ============================================
    async function exportarAlmacenJSON(db) {
        const almacen = await Core.almacenProductos(db);
        const productos = almacen.map(p => {
            const item = {
                nombre: p.nombre,
                precio: num(p.precio),
                costo: num(p.costo),
                cantidad: num(p.cantidad)
            };
            if (idProducto(p) !== null) item.id = idProducto(p);
            return item;
        });
        const salida = {
            app: 'Control de Almacén - Almacén',
            exportado: new Date().toISOString(),
            version: Core.DB_VERSION,
            productos: productos
        };
        const blob = new Blob([JSON.stringify(salida, null, 2)], { type: 'application/json' });
        descargarBlob(blob, `almacen_warehouse_${Core.hoyISO()}.json`);
        return { archivo: `almacen_warehouse_${Core.hoyISO()}.json`, productos: productos.length };
    }

    async function exportarAlmacenCSV(db) {
        const almacen = await Core.almacenProductos(db);
        const filas = [
            ['ID', 'Producto', 'Precio', 'Costo', 'Cantidad', 'Valor Total', 'Estado']
        ];
        almacen.forEach(p => {
            const valorTotal = num(p.precio) * num(p.cantidad);
            const estado = num(p.cantidad) > 0 ? 'Disponible' : 'Agotado';
            filas.push([
                idProducto(p) !== null ? idProducto(p) : '',
                p.nombre,
                num(p.precio).toFixed(2),
                num(p.costo).toFixed(2),
                num(p.cantidad),
                valorTotal.toFixed(2),
                estado
            ]);
        });
        const csv = filas.map(f => f.map(csvEscape).join(';')).join('\r\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
        descargarBlob(blob, `almacen_warehouse_${Core.hoyISO()}.csv`);
        return { archivo: `almacen_warehouse_${Core.hoyISO()}.csv`, filas: filas.length - 1 };
    }

    function validarImportAlmacen(obj) {
        if (!obj || typeof obj !== 'object') throw new Error('El archivo no tiene el formato esperado.');
        if (!Array.isArray(obj.productos)) throw new Error('Falta la propiedad "productos".');
        for (const p of obj.productos) {
            if (!p.nombre || typeof p.nombre !== 'string') {
                throw new Error('Producto sin nombre');
            }
            ['precio', 'costo', 'cantidad'].forEach(c => {
                if (p[c] != null) {
                    if (typeof p[c] !== 'number' || isNaN(p[c])) {
                        throw new Error(`Campo "${c}" inválido en "${p.nombre}"`);
                    }
                    if (p[c] < 0) {
                        throw new Error(`Campo "${c}" no puede ser negativo en "${p.nombre}": ${p[c]}`);
                    }
                }
            });
            if (p.id != null && idProducto(p) === null) {
                throw new Error(`ID inválido en "${p.nombre}": ${p.id}`);
            }
        }
        const idsVistos = new Set();
        for (const p of obj.productos) {
            const pid = idProducto(p);
            if (pid === null) continue;
            if (idsVistos.has(pid)) throw new Error(`ID duplicado en el archivo: ${pid}`);
            idsVistos.add(pid);
        }
        return true;
    }

    async function importarAlmacenJSON(db, file) {
        const obj = await leerArchivoJSON(file);
        validarImportAlmacen(obj);
        const totalProductos = obj.productos.length;
        const ok1 = confirm(
            `Se van a importar ${totalProductos} producto(s) al almacén.\n\n` +
            `⚠ Esta operación reemplazará los datos actuales del almacén.\n` +
            `Se pedirá una segunda confirmación antes de aplicar los cambios.`
        );
        if (!ok1) return { cancelado: true };
        const ok2 = confirm(
            '¿Confirmar importación al almacén?\n\n' +
            'Se borrará el almacén actual y se cargarán los datos del archivo.\n' +
            'Última advertencia: esta acción no se puede deshacer.\n¿Deseas continuar?'
        );
        if (!ok2) return { cancelado: true };
        const importados = obj.productos.map(p => {
            const producto = {
                nombre: String(p.nombre),
                precio: num(p.precio),
                costo: num(p.costo),
                cantidad: num(p.cantidad)
            };
            if (idProducto(p) !== null) producto.id = idProducto(p);
            return producto;
        });
        let dias = [];
        let contador = 0;
        try { dias = await Core.dbGetAll(db); } catch (e) { dias = []; }
        try { contador = await Core.obtenerContador(db); } catch (e) { contador = 0; }
        // Archivos legacy sin ID: se enlazan por nombre con la tienda o reciben ID nuevo
        const copiaDias = dias.map(d => ({ fecha: d.fecha, items: (d.items || []).map(p => Object.assign({}, p)) }));
        const res = Core.asignarIDsEnMemoria(copiaDias, importados, contador + 1);
        await clearStore(db, ALMACEN_STORE);
        for (const producto of res.almacen) {
            await putProductoAlmacen(db, producto);
        }
        await Core.asegurarContador(db, Math.max(res.maxId, contador));
        return { importado: true, productos: totalProductos };
    }

    async function limpiarAlmacen(db) {
        const ok1 = confirm(
            'Se eliminarán TODOS los productos guardados en el almacén de este navegador.\n\n' +
            '⚠ Esta acción es irreversible. Se recomienda exportar un respaldo en JSON antes de continuar.'
        );
        if (!ok1) return { cancelado: true };
        const palabra = prompt('Confirmación final: escribe BORRAR (en mayúsculas) para eliminar todo el almacén.');
        if (palabra === null) return { cancelado: true };
        if (palabra.trim() !== 'BORRAR') {
            return { cancelado: true, error: 'Debes escribir BORRAR en mayúsculas para confirmar.' };
        }
        await clearStore(db, ALMACEN_STORE);
        return { eliminado: true };
    }

    window.GestionDatos = {
        exportarInventarioJSON,
        exportarInventarioCSV,
        importarInventarioJSON,
        limpiarInventario,
        exportarAlmacenJSON,
        exportarAlmacenCSV,
        importarAlmacenJSON,
        limpiarAlmacen
    };
})();

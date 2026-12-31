(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { STORE, num, formatoMoneda, normalizarNombre, calcularVendido, calcularCosto, idProducto, claveProducto } = Core;
    let db = null;
    let fechaActual = hoyISO();
    let productosCache = [];
    let ordenActual = 'alfabetico';
    let filtroBusqueda = '';
    let mostrarTodos = false;
    let archivadosHistorial = [];
    let busquedaSeq = 0;
    let historial = [];
    let rehacerHistorial = [];
    let historialProductosRef = {};
    let ultimoDiaAnteriorRef = null;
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

    async function actualizarReferenciasHistoricas(fecha) {
        try {
            const todos = await Core.dbGetAll(db);
            const anteriores = todos
                .filter(r => r.fecha < fecha && r.items && r.items.length > 0)
                .sort((a, b) => a.fecha.localeCompare(b.fecha));
            ultimoDiaAnteriorRef = anteriores.length ? anteriores[anteriores.length - 1] : null;
            const mapa = {};
            anteriores.forEach(dia => {
                dia.items.forEach(p => {
                    const clave = claveProducto(p);
                    if (!clave) return;
                    if (!mapa[clave]) {
                        mapa[clave] = {
                            ultimoPrecio: 0,
                            ultimoCosto: 0,
                            ultimoFinal: null,
                            ultimaFecha: '',
                            entradasPositivas: [],
                            mermasList: [],
                            ventasList: []
                        };
                    }
                    const ref = mapa[clave];
                    ref.ultimoPrecio = num(p.precio);
                    ref.ultimoCosto = calcularCosto(p);
                    ref.ultimoFinal = num(p.final);
                    ref.ultimaFecha = dia.fecha;
                    const ent = num(p.entradas);
                    if (ent > 0) ref.entradasPositivas.push(ent);
                    ref.mermasList.push(num(p.mermas));
                    ref.ventasList.push(Math.max(0, calcularVendido(p)));
                });
            });
            historialProductosRef = mapa;
        } catch (e) {
            console.error('Error cargando referencias históricas:', e);
            historialProductosRef = {};
            ultimoDiaAnteriorRef = null;
        }
    }
    function promedioArr(arr) {
        return arr && arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
    }
    function obtenerAdvertenciaCampo(productoActual, campo, nuevoValor) {
        const clave = claveProducto(productoActual);
        const ref = clave ? historialProductosRef[clave] : null;
        const precio = campo === 'precio' ? nuevoValor : num(productoActual.precio);
        const costo = campo === 'costo' ? nuevoValor : calcularCosto(productoActual);
        const inicio = campo === 'inicio' ? nuevoValor : num(productoActual.inicio);
        const entradas = campo === 'entradas' ? nuevoValor : num(productoActual.entradas);
        const mermas = campo === 'mermas' ? nuevoValor : num(productoActual.mermas);
        const finalVal = campo === 'final' ? nuevoValor : num(productoActual.final);
        const disponible = inicio + entradas - mermas;

        if (campo === 'final' && finalVal > disponible) {
            return {
                titulo: 'Stock final inconsistente',
                mensaje: `El stock final (${finalVal}) supera el disponible (${disponible}).`,
                extraHTML: 'El "Vendido" sería <strong>negativo</strong> y quedará marcado en rojo.',
                textoOk: 'Guardar igual'
            };
        }

        if (campo === 'precio' && ref && ref.ultimoPrecio > 0 && nuevoValor > 0) {
            const ratio = nuevoValor / ref.ultimoPrecio;
            if (ratio >= 1.5 || ratio <= 0.33) {
                return {
                    titulo: 'Posible error de tipeo en Precio',
                    mensaje: `El precio anterior de "${productoActual.nombre}" era ${formatoMoneda(ref.ultimoPrecio)} y escribiste ${formatoMoneda(nuevoValor)}.`,
                    extraHTML: `Variación de <strong>${ratio >= 1 ? ratio.toFixed(1) + 'x' : (1 / ratio).toFixed(1) + 'x menos'}</strong>. Verifica si sobró o faltó un dígito.`,
                    textoOk: 'Guardar precio'
                };
            }
        }

        if (campo === 'costo') {
            if (precio > 0 && nuevoValor > precio) {
                return {
                    titulo: 'Costo mayor al precio',
                    mensaje: `El costo (${formatoMoneda(nuevoValor)}) supera el precio de venta (${formatoMoneda(precio)}).`,
                    extraHTML: 'Esto generará margen negativo.',
                    textoOk: 'Guardar igual'
                };
            }
            if (ref && ref.ultimoCosto > 0 && nuevoValor > 0) {
                const ratio = nuevoValor / ref.ultimoCosto;
                if (ratio >= 3 || ratio <= 0.33) {
                    return {
                        titulo: 'Posible error de tipeo en Costo',
                        mensaje: `El costo anterior era ${formatoMoneda(ref.ultimoCosto)} y escribiste ${formatoMoneda(nuevoValor)}.`,
                        extraHTML: 'Verifica si hubo un error al teclear.',
                        textoOk: 'Guardar costo'
                    };
                }
            }
            if (precio > 0 && nuevoValor > 0 && nuevoValor < precio * 0.1) {
                return {
                    titulo: 'Margen inusualmente alto (>90%)',
                    mensaje: `El costo (${formatoMoneda(nuevoValor)}) es menos del 10% del precio (${formatoMoneda(precio)}).`,
                    extraHTML: 'Verifica que no falte un dígito en el costo.',
                    textoOk: 'Guardar costo'
                };
            }
        }

        if (campo === 'inicio' && ref && ref.ultimoFinal !== null && nuevoValor !== ref.ultimoFinal) {
            const diff = nuevoValor - ref.ultimoFinal;
            const signo = diff > 0 ? `+${diff}` : `${diff}`;
            return {
                titulo: 'Descuadre con cierre anterior',
                mensaje: `"${productoActual.nombre}" cerró con ${ref.ultimoFinal} uds el ${formatearFechaEs(ref.ultimaFecha)}, pero hoy inicia con ${nuevoValor} uds (${signo}).`,
                extraHTML: 'Si ingresó mercancía nueva, regístrala en <strong>Entradas</strong> en lugar de modificar el Inicio.',
                textoOk: 'Guardar inicio'
            };
        }

        if (campo === 'mermas' && nuevoValor > 0) {
            const stockBase = inicio + entradas;
            const pctMerma = stockBase > 0 ? (nuevoValor / stockBase) * 100 : 100;
            const promMermas = ref ? promedioArr(ref.mermasList.filter(m => m > 0)) : 0;
            if (stockBase > 0 && nuevoValor > stockBase) {
                return {
                    titulo: 'Mermas mayores al stock disponible',
                    mensaje: `Las mermas (${nuevoValor}) superan el stock disponible (${stockBase}).`,
                    extraHTML: 'Verifica la cantidad ingresada.',
                    textoOk: 'Guardar igual'
                };
            }
            if ((stockBase >= 5 && pctMerma >= 20) || (promMermas > 0 && nuevoValor >= promMermas * 3 && nuevoValor >= 3)) {
                return {
                    titulo: 'Merma inusualmente alta',
                    mensaje: `Registraste ${nuevoValor} uds de merma (${pctMerma.toFixed(0)}% del stock disponible${promMermas > 0 ? `, prom. histórico: ${promMermas.toFixed(1)}` : ''}).`,
                    extraHTML: 'Confirma si no se tecleó un dígito adicional.',
                    textoOk: 'Confirmar merma'
                };
            }
        }

        if (campo === 'entradas' && nuevoValor > 0 && ref && ref.entradasPositivas.length >= 2) {
            const promEntradas = promedioArr(ref.entradasPositivas);
            if (promEntradas > 0 && nuevoValor >= promEntradas * 1.5 && nuevoValor >= 10) {
                return {
                    titulo: 'Entrada inusualmente alta',
                    mensaje: `Registraste ${nuevoValor} uds en entradas (promedio habitual: ${promEntradas.toFixed(1)} uds).`,
                    extraHTML: 'Verifica si ingresaste paquetes/cajas o un cero de más.',
                    textoOk: 'Confirmar entrada'
                };
            }
        }
        return null;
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
        render();
        actualizarBotonesHistorial();
        toast(`Cambio rehecho (${rehacerHistorial.length} restantes)`, 'success');
    }

    function obtenerListaOrdenada() {
        let lista = productosCache.map((p, i) => ({ producto: p, idx: i }));
        const busqueda = normalizarNombre(filtroBusqueda);
        if (busqueda) {
            lista = lista.filter(({ producto }) => normalizarNombre(producto.nombre || '').includes(busqueda));
            archivadosHistorial.forEach(({ producto }) => {
                if (normalizarNombre(producto.nombre || '').includes(busqueda)) {
                    lista.push({ producto, idx: -1 });
                }
            });
        } else if (mostrarTodos) {
            archivadosHistorial.forEach(({ producto }) => {
                lista.push({ producto, idx: -1 });
            });
        } else {
            lista = lista.filter(({ producto }) => !Core.esProductoArchivado(producto));
        }
        if (ordenActual === 'alfabetico') {
            lista.sort((a, b) => {
                const na = (a.producto.nombre || '').toLowerCase();
                const nb = (b.producto.nombre || '').toLowerCase();
                return na.localeCompare(nb, 'es');
            });
        }
        return lista;
    }

    function dbGet(fecha) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readonly');
            const req = tx.objectStore(STORE).get(fecha);
            req.onsuccess = () => {
                const reg = req.result;
                resolve(reg ? reg.items : []);
            };
            req.onerror = () => reject(req.error);
        });
    }
    function dbPut(fecha, items) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, 'readwrite');
            const req = tx.objectStore(STORE).put({ fecha, items });
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }
    // Warehouse database functions
    function dbGetAllAlmacen() {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readonly');
            const req = tx.objectStore('almacen_productos').getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    function dbGetProductoAlmacenPorId(id) {
        const pid = idProducto(id);
        if (pid === null) return Promise.resolve(undefined);
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readonly');
            const req = tx.objectStore('almacen_productos').get(pid);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    function dbPutProductoAlmacen(producto) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction('almacen_productos', 'readwrite');
            const req = tx.objectStore('almacen_productos').put(producto);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    // Al renombrar un producto en la tienda, mantiene el mismo nombre en el almacén (mismo ID)
    async function sincronizarNombreAlmacen(id, nuevoNombre) {
        const pid = idProducto(id);
        if (pid === null) return;
        try {
            const almacen = await dbGetAllAlmacen();
            const productoAlmacen = almacen.find(p => idProducto(p) === pid);
            if (!productoAlmacen || productoAlmacen.nombre === nuevoNombre) return;
            const norm = normalizarNombre(nuevoNombre);
            const conflicto = almacen.some(p => idProducto(p) !== pid && normalizarNombre(p.nombre) === norm);
            if (conflicto) return;
            productoAlmacen.nombre = nuevoNombre;
            await dbPutProductoAlmacen(productoAlmacen);
        } catch (e) {
            console.error('No se pudo sincronizar el nombre en el almacén:', e);
        }
    }

    // Garantiza que todos los productos de la caché tengan ID (datos legacy o heredados)
    async function asegurarIDsEnCache() {
        let cambios = false;
        for (const p of productosCache) {
            if (!p) continue;
            const pid = idProducto(p);
            if (pid === null) {
                try { p.id = await Core.siguienteID(db); cambios = true; }
                catch (e) { console.error('No se pudo asignar ID:', e); }
            } else if (p.id !== pid) {
                p.id = pid;
                cambios = true;
            }
        }
        return cambios;
    }
    function calcularSubtotal(p) {
        return calcularVendido(p) * num(p.precio);
    }
    async function obtenerUltimoDiaAnterior(fecha) {
        const todos = await Core.dbGetAll(db);
        const anteriores = todos
            .filter(r => r.fecha < fecha && r.items && r.items.length > 0)
            .sort((a, b) => b.fecha.localeCompare(a.fecha));
        return anteriores.length ? anteriores[0] : null;
    }
    function heredarDelDiaAnterior(itemsAnterior) {
        return itemsAnterior
            .filter(p => !Core.esProductoArchivado(p))
            .map(p => {
                const finalAyer = Math.max(0, num(p.final));
                const item = {
                    id: idProducto(p),
                    nombre: p.nombre,
                    precio: num(p.precio),
                    costo: num(p.costo !== undefined ? p.costo : p.precio),
                    inicio: finalAyer,
                    entradas: 0,
                    mermas: 0,
                    final: finalAyer,
                    estado: 'activo'
                };
                if (item.id === null) delete item.id;
                if (Core.fechaISOValida(p.estadoFecha)) item.estadoFecha = p.estadoFecha;
                return item;
            });
    }

    const tbody = document.getElementById('tbody');
    const totalGeneralEl = document.getElementById('totalGeneral');
    const fechaInput = document.getElementById('fecha');
    const ordenSelect = document.getElementById('orden');
    const printHeader = document.getElementById('printHeader');
    function render() {
        tbody.innerHTML = '';
        printHeader.textContent = `Fecha: ${formatearFechaEs(fechaActual)}`;
        let totalGeneral = 0;
        const lista = obtenerListaOrdenada();
        if (lista.length === 0) {
            const tr = document.createElement('tr');
            const td = document.createElement('td');
            td.colSpan = 9;
            td.className = 'empty-msg';
            const busqueda = normalizarNombre(filtroBusqueda);
            if (busqueda) {
                td.textContent = `No se encontraron productos que coincidan con "${filtroBusqueda}".`;
            } else if (productosCache.length === 0) {
                td.textContent = 'No hay productos para esta fecha. Haz clic en "Añadir", pulsa "Mostrar todos" o busca un producto archivado por su nombre.';
            } else {
                td.textContent = 'No hay productos activos para esta fecha. Pulsa "Mostrar todos" o busca un producto archivado por su nombre.';
            }
            tr.appendChild(td);
            tbody.appendChild(tr);
            totalGeneralEl.textContent = formatoMoneda(0);
            return;
        }
        lista.forEach(({ producto: p, idx }) => {
            const archivado = Core.esProductoArchivado(p);
            const esHistorial = idx < 0;
            const vendido = calcularVendido(p);
            const subtotal = calcularSubtotal(p);
            if (!archivado) totalGeneral += subtotal;
            const tr = document.createElement('tr');
            if (archivado) tr.className = 'fila-archivada';
            const tdNombre = document.createElement('td');
            tdNombre.setAttribute('data-label', 'Producto');
            const nombreWrap = document.createElement('div');
            nombreWrap.className = 'nombre-celda';
            const inputNombre = document.createElement('input');
            inputNombre.type = 'text';
            inputNombre.className = 'cell-input name';
            inputNombre.value = p.nombre || '';
            if (esHistorial) {
                inputNombre.disabled = true;
                inputNombre.title = 'Producto archivado en el historial. Reactívalo para volver a usarlo.';
            } else {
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
                    productosCache[idx].nombre = nuevoNombre;
                    await persistirCache();
                    await sincronizarNombreAlmacen(productosCache[idx].id, nuevoNombre);
                    if (ordenActual === 'alfabetico') render();
                });
            }
            if (idProducto(p) !== null) {
                tr.dataset.id = String(idProducto(p));
                inputNombre.title = `ID: ${idProducto(p)}`;
            }
            nombreWrap.appendChild(inputNombre);
            if (archivado) {
                const badge = document.createElement('span');
                badge.className = 'badge-archivado';
                badge.textContent = 'Archivado';
                nombreWrap.appendChild(badge);
            }
            tdNombre.appendChild(nombreWrap);
            tr.appendChild(tdNombre);
            if (esHistorial) {
                tr.appendChild(crearCeldaHistorial(p, 'precio', 'Precio ($)', 'number', '0.01'));
                tr.appendChild(crearCeldaHistorial(p, 'inicio', 'Inicio del día', 'number', '1'));
                tr.appendChild(crearCeldaHistorial(p, 'entradas', 'Entradas', 'number', '1'));
                tr.appendChild(crearCeldaHistorial(p, 'mermas', 'Mermas', 'number', '1'));
                tr.appendChild(crearCeldaHistorial(p, 'final', 'Final', 'number', '1'));
            } else {
                tr.appendChild(crearCeldaEditable(idx, 'precio', 'Precio ($)', 'number', '0.01'));
                tr.appendChild(crearCeldaEditable(idx, 'inicio', 'Inicio del día', 'number', '1'));
                tr.appendChild(crearCeldaEditable(idx, 'entradas', 'Entradas', 'number', '1'));
                tr.appendChild(crearCeldaEditable(idx, 'mermas', 'Mermas', 'number', '1'));
                tr.appendChild(crearCeldaEditable(idx, 'final', 'Final', 'number', '1'));
            }
            const tdVendido = document.createElement('td');
            tdVendido.className = 'calculated calc-vendido' + (vendido < 0 ? ' negative' : '');
            tdVendido.setAttribute('data-label', 'Vendido');
            tdVendido.textContent = vendido.toFixed(0);
            if (vendido < 0) {
                tdVendido.title = '⚠ Vendido negativo: el stock final supera el disponible. Revise el conteo.';
            }
            tr.appendChild(tdVendido);
            const tdSubtotal = document.createElement('td');
            tdSubtotal.className = 'calculated calc-subtotal';
            tdSubtotal.setAttribute('data-label', 'Subtotal ($)');
            tdSubtotal.textContent = formatoMoneda(subtotal);
            tr.appendChild(tdSubtotal);
            const tdAcciones = document.createElement('td');
            tdAcciones.className = 'actions-cell';
            tdAcciones.setAttribute('data-label', 'Acciones');
            if (esHistorial) {
                const btnReactivar = document.createElement('button');
                btnReactivar.type = 'button';
                btnReactivar.className = 'btn-info';
                btnReactivar.textContent = 'Reactivar';
                btnReactivar.title = 'Reactivar producto para que vuelva a aparecer en la hoja';
                btnReactivar.addEventListener('click', () => reactivarDesdeHistorial(p));
                tdAcciones.appendChild(btnReactivar);
            } else {
                const btnEdit = document.createElement('button');
                btnEdit.className = 'btn-warning';
                btnEdit.textContent = '✏';
                btnEdit.title = 'Editar';
                btnEdit.addEventListener('click', () => abrirModalEditar(idx));
                tdAcciones.appendChild(btnEdit);
                const btnDel = document.createElement('button');
                btnDel.className = 'btn-danger';
                btnDel.textContent = '🗑';
                btnDel.title = 'Eliminar';
                btnDel.addEventListener('click', () => eliminarProducto(idx));
                tdAcciones.appendChild(btnDel);
                const btnEstado = document.createElement('button');
                btnEstado.type = 'button';
                btnEstado.className = archivado ? 'btn-info' : 'btn-secondary';
                btnEstado.textContent = archivado ? 'Reactivar' : 'Archivar';
                btnEstado.title = archivado
                    ? 'Reactivar producto para que vuelva a aparecer en las hojas'
                    : 'Archivar producto para ocultarlo de la hoja y de los reportes';
                btnEstado.addEventListener('click', () => cambiarEstadoProducto(idx));
                tdAcciones.appendChild(btnEstado);
            }
            tr.appendChild(tdAcciones);
            tbody.appendChild(tr);
        });
        totalGeneralEl.textContent = formatoMoneda(totalGeneral);
    }
    function crearCeldaHistorial(p, campo, etiqueta, tipo, step) {
        const td = document.createElement('td');
        td.setAttribute('data-label', etiqueta);
        const input = document.createElement('input');
        input.type = tipo;
        input.className = 'cell-input';
        input.step = step;
        input.value = p[campo] !== undefined ? p[campo] : 0;
        input.disabled = true;
        input.title = 'Producto archivado en el historial. Reactívalo para editarlo.';
        td.appendChild(input);
        return td;
    }
    async function cargarArchivadosHistorial(seq) {
        const busqueda = normalizarNombre(filtroBusqueda);
        if ((!busqueda && !mostrarTodos) || !db) {
            archivadosHistorial = [];
            return;
        }
        try {
            const todos = await Core.dbGetAll(db);
            if (seq !== busquedaSeq) return;
            const enCache = new Set(productosCache.map(p => claveProducto(p)));
            const ultimos = new Map();
            todos.forEach(d => {
                if (!d || !Core.fechaISOValida(d.fecha) || d.fecha > fechaActual) return;
                (d.items || []).forEach(p => {
                    if (!p || !p.nombre) return;
                    const clave = claveProducto(p);
                    if (!clave || enCache.has(clave)) return;
                    const prev = ultimos.get(clave);
                    if (!prev || d.fecha > prev.fecha) ultimos.set(clave, { producto: p, fecha: d.fecha });
                });
            });
            const res = [];
            ultimos.forEach(({ producto }) => {
                if (!Core.esProductoArchivado(producto)) return;
                if (busqueda && !normalizarNombre(producto.nombre).includes(busqueda)) return;
                res.push({ producto });
            });
            archivadosHistorial = res;
        } catch (e) {
            console.error('Error al buscar productos archivados:', e);
            archivadosHistorial = [];
        }
    }
    function actualizarBotonMostrarTodos() {
        const btn = document.getElementById('btnMostrarTodos');
        if (!btn) return;
        btn.setAttribute('aria-pressed', mostrarTodos ? 'true' : 'false');
        btn.classList.toggle('activo', mostrarTodos);
        btn.textContent = mostrarTodos ? 'Ocultar archivados ▴' : '👁 Mostrar todos ▾';
        btn.title = mostrarTodos
            ? 'Ocultar los productos archivados y volver a la hoja normal'
            : 'Mostrar todos los productos, incluidos los archivados y los del historial';
    }
    async function refrescarArchivados() {
        const seq = ++busquedaSeq;
        const busqueda = normalizarNombre(filtroBusqueda);
        if (!busqueda && !mostrarTodos) {
            archivadosHistorial = [];
            return;
        }
        await cargarArchivadosHistorial(seq);
        if (seq === busquedaSeq) render();
    }
    async function reactivarDesdeHistorial(p) {
        const clave = claveProducto(p);
        if (!clave) return;
        const existente = productosCache.findIndex(x => claveProducto(x) === clave);
        if (existente >= 0) {
            if (Core.esProductoArchivado(productosCache[existente])) await cambiarEstadoProducto(existente);
            archivadosHistorial = archivadosHistorial.filter(x => claveProducto(x.producto) !== clave);
            render();
            return;
        }
        const stock = Math.max(0, num(p.final));
        let id = idProducto(p);
        if (id === null) {
            try { id = await Core.siguienteID(db); } catch (e) { console.error(e); }
        }
        guardarEnHistorial();
        const nuevo = {
            nombre: p.nombre,
            precio: num(p.precio),
            costo: num(p.costo !== undefined ? p.costo : p.precio),
            inicio: stock,
            entradas: 0,
            mermas: 0,
            final: stock,
            estado: 'activo',
            estadoFecha: fechaActual
        };
        if (id !== null) nuevo.id = id;
        productosCache.push(nuevo);
        archivadosHistorial = archivadosHistorial.filter(x => claveProducto(x.producto) !== clave);
        await persistirCache();
        render();
        toast('Producto reactivado', 'success');
    }
    function crearCeldaEditable(idx, campo, etiqueta, tipo, step) {
        const td = document.createElement('td');
        td.setAttribute('data-label', etiqueta);
        const input = document.createElement('input');
        input.type = tipo;
        input.className = 'cell-input';
        input.step = step;
        input.min = '0';
        input.value = productosCache[idx][campo] !== undefined ? productosCache[idx][campo] : 0;
        input.addEventListener('change', async (e) => {
            const v = parseFloat(e.target.value);
            const valorPrevio = num(productosCache[idx][campo]);
            if (isNaN(v)) {
                e.target.value = valorPrevio;
                toast(`"${etiqueta}" debe ser un número válido.`, 'error');
                return;
            }
            if (v < 0) {
                e.target.value = valorPrevio;
                toast(`"${etiqueta}" no puede ser negativo.`, 'error');
                return;
            }
            if (v === valorPrevio) {
                e.target.value = valorPrevio;
                return;
            }
            const p = productosCache[idx];
            const advertencia = obtenerAdvertenciaCampo(p, campo, v);
            if (advertencia) {
                const ok = await confirmarDoble(advertencia);
                if (!ok) {
                    e.target.value = valorPrevio;
                    return;
                }
            }
            guardarEnHistorial();
            e.target.value = v;
            productosCache[idx][campo] = v;
            await persistirCache();
            render();
        });
        input.addEventListener('keydown', (e) => {
            if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
        });
        td.appendChild(input);
        return td;
    }
    async function cambiarEstadoProducto(idx) {
        const p = productosCache[idx];
        if (!p) return;
        const archivando = !Core.esProductoArchivado(p);
        if (archivando) {
            const ok = await confirmarDoble({
                titulo: 'Archivar producto',
                mensaje: `¿Archivar "${p.nombre}"?`,
                extraHTML: 'Se ocultará de la hoja y de los reportes impresos, pero podrás verlo en las búsquedas y reactivarlo cuando quieras.',
                textoOk: 'Archivar'
            });
            if (!ok) return;
        }
        guardarEnHistorial();
        p.estado = archivando ? 'archivado' : 'activo';
        p.estadoFecha = fechaActual;
        await persistirCache();
        render();
        toast(archivando
            ? 'Producto archivado. Búscalo por nombre para verlo o reactivarlo.'
            : 'Producto reactivado', 'success');
    }
    async function persistirCache() {
        try {
            await dbPut(fechaActual, productosCache);
        } catch (e) {
            console.error('Error al guardar:', e);
            toast('No se pudieron guardar los cambios', 'error');
        }
    }
    async function cargarFecha(fecha) {
        fechaActual = fecha;
        fechaInput.value = fecha;
        filtroBusqueda = '';
        mostrarTodos = false;
        actualizarBotonMostrarTodos();
        archivadosHistorial = [];
        busquedaSeq++;
        document.getElementById('inputBuscar').value = '';
        historial = [];
        rehacerHistorial = [];
        actualizarBotonesHistorial();
        await actualizarReferenciasHistoricas(fecha);
        try {
            const existentes = await dbGet(fecha);
            if (existentes.length > 0) {
                let modificado = false;
                const migrados = existentes.map(p => {
                    if (p.costo === undefined || p.costo === null) {
                        p.costo = p.precio || 0;
                        modificado = true;
                    }
                    return p;
                });
                productosCache = migrados;
                if (modificado) {
                    await dbPut(fecha, productosCache);
                }
            } else {
                const anterior = ultimoDiaAnteriorRef || await obtenerUltimoDiaAnterior(fecha);
                if (anterior) {
                    productosCache = heredarDelDiaAnterior(anterior.items);
                    await dbPut(fecha, productosCache);
                    if (productosCache.length > 0) {
                        toast(`Productos heredados del ${formatearFechaEs(anterior.fecha)}`, 'success');
                    }
                } else {
                    productosCache = [];
                }
            }
            const idCambiado = await asegurarIDsEnCache();
            if (idCambiado && productosCache.length > 0) {
                await dbPut(fecha, productosCache);
            }
        } catch (e) {
            console.error('Error al cargar:', e);
            productosCache = [];
        }
        render();
    }
    async function eliminarProducto(idx) {
        const p = productosCache[idx];
        const ok = await confirmarDoble({
            titulo: 'Eliminar producto',
            mensaje: `¿Eliminar "${p.nombre}"?`,
            extraHTML: '<strong>Esta acción no se puede deshacer.</strong> El producto se eliminará de este día.',
            textoOk: 'Eliminar'
        });
        if (!ok) return;
        guardarEnHistorial();
        productosCache.splice(idx, 1);
        await persistirCache();
        render();
        toast('Producto eliminado', 'success');
    }
    const modalOverlay = document.getElementById('modalOverlay');
    const modalTitle = document.getElementById('modalTitle');
    const editIndex = document.getElementById('editIndex');
    const inputNombre = document.getElementById('inputNombre');
    const inputPrecio = document.getElementById('inputPrecio');
    const inputCosto = document.getElementById('inputCosto');
    const inputInicio = document.getElementById('inputInicio');
    const inputEntradas = document.getElementById('inputEntradas');
    const inputMermas = document.getElementById('inputMermas');
    const inputFinal = document.getElementById('inputFinal');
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
        modalTitle.textContent = 'Añadir Producto';
        editIndex.value = '-1';
        mostrarIdEnModal(null);
        inputNombre.value = '';
        inputPrecio.value = '';
        inputCosto.value = '';
        inputInicio.value = '';
        inputEntradas.value = '';
        inputMermas.value = '';
        inputFinal.value = '';
        modalOverlay.classList.add('active');
        inputNombre.focus();
    }
    function abrirModalEditar(idx) {
        const p = productosCache[idx];
        modalTitle.textContent = 'Editar Producto';
        editIndex.value = String(idx);
        mostrarIdEnModal(p.id);
        inputNombre.value = p.nombre || '';
        inputPrecio.value = p.precio || 0;
        inputCosto.value = p.costo || 0;
        inputInicio.value = p.inicio || 0;
        inputEntradas.value = p.entradas || 0;
        inputMermas.value = p.mermas || 0;
        inputFinal.value = p.final || 0;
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
                mensaje: `Ya existe un producto llamado "${original}".`,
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
            { el: inputInicio, nombre: 'Inicio', min: 0 },
            { el: inputEntradas, nombre: 'Entradas', min: 0 },
            { el: inputMermas, nombre: 'Mermas', min: 0 },
            { el: inputFinal, nombre: 'Stock final', min: 0 }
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
        let coincidenciaAlmacen = null;
        if (idx < 0) {
            try {
                const listaAlmacen = await dbGetAllAlmacen();
                coincidenciaAlmacen = listaAlmacen.find(a => normalizarNombre(a.nombre) === nombreNorm) || null;
            } catch (e) {
                console.error('Error al consultar almacén:', e);
            }
        }
        const nuevo = {};
        const idPrevio = previo ? idProducto(previo) : null;
        if (idPrevio !== null) nuevo.id = idPrevio;
        else if (coincidenciaAlmacen && idProducto(coincidenciaAlmacen) !== null) nuevo.id = idProducto(coincidenciaAlmacen);
        Object.assign(nuevo, {
            nombre,
            precio: num(inputPrecio.value),
            costo: num(inputCosto.value),
            inicio: num(inputInicio.value),
            entradas: num(inputEntradas.value),
            mermas: num(inputMermas.value),
            final: num(inputFinal.value),
            estado: previo && Core.esProductoArchivado(previo) ? 'archivado' : 'activo'
        });
        if (previo && Core.fechaISOValida(previo.estadoFecha)) nuevo.estadoFecha = previo.estadoFecha;
        if (previo && JSON.stringify(previo) === JSON.stringify(nuevo)) {
            cerrarModal();
            return;
        }

        const camposValidar = ['precio', 'costo', 'inicio', 'entradas', 'mermas', 'final'];
        for (const c of camposValidar) {
            if (!previo || previo[c] !== nuevo[c]) {
                const adv = obtenerAdvertenciaCampo(nuevo, c, nuevo[c]);
                if (adv) {
                    const ok = await confirmarDoble(adv);
                    if (!ok) return;
                }
            }
        }

        // Check warehouse when adding new product (mismo ID si coincide por nombre)
        if (idx < 0 && coincidenciaAlmacen && num(coincidenciaAlmacen.cantidad) > 0) {
            try {
                const productoAlmacen = coincidenciaAlmacen;
                const cantidadDisponible = num(productoAlmacen.cantidad);
                const cantidadSolicitada = num(inputEntradas.value);

                if (cantidadSolicitada > 0) {
                    const cantidadADescontar = Math.min(cantidadSolicitada, cantidadDisponible);
                    const restanteAlmacen = cantidadDisponible - cantidadADescontar;

                    // Se actualiza el stock del almacén (misma clave id). Si queda en 0, el producto
                    // permanece como "Agotado": nunca se elimina sin que el usuario lo confirme allí.
                    productoAlmacen.cantidad = restanteAlmacen;
                    await dbPutProductoAlmacen(productoAlmacen);
                    if (restanteAlmacen > 0) {
                        toast(`Descuentadas ${cantidadADescontar} unidades del almacén. Quedan ${restanteAlmacen} unidades.`, 'success');
                    } else {
                        toast(`Producto agotado en el almacén (quedó en 0). Se movieron ${cantidadADescontar} unidades al inventario.`, 'success');
                    }
                } else {
                    toast(`Producto disponible en el almacén: ${cantidadDisponible} unidades. Ingresa la cantidad en "Entradas" para descontarlo.`, 'warning');
                }
            } catch (e) {
                console.error('Error al verificar almacén:', e);
            }
        }

        if (idProducto(nuevo) === null) {
            try { nuevo.id = await Core.siguienteID(db); }
            catch (e) { console.error('No se pudo asignar un ID al producto:', e); }
        }

        if (idx >= 0 && productosCache[idx]) {
            guardarEnHistorial();
            productosCache[idx] = nuevo;
        } else {
            guardarEnHistorial();
            productosCache.push(nuevo);
        }
        await persistirCache();
        if (idx >= 0 && nuevo.nombre !== nombreAnterior) {
            await sincronizarNombreAlmacen(nuevo.id, nuevo.nombre);
        }
        cerrarModal();
        render();
        toast('Producto guardado', 'success');
    }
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
            archivadosHistorial = [];
            render();
            if (mostrarTodos) refrescarArchivados();
            inputBuscar.blur();
        }
    });
    document.getElementById('btnHoy').addEventListener('click', () =>
        cargarFecha(hoyISO()));
    fechaInput.addEventListener('change', (e) => {
        if (e.target.value) cargarFecha(e.target.value);
    });
    ordenSelect.addEventListener('change', (e) => {
        ordenActual = e.target.value;
        render();
    });
    document.getElementById('btnPrint').addEventListener('click', () => window.print());
    document.getElementById('inputBuscar').addEventListener('input', async (e) => {
        filtroBusqueda = e.target.value;
        const seq = ++busquedaSeq;
        if (!normalizarNombre(filtroBusqueda)) archivadosHistorial = [];
        render();
        if (normalizarNombre(filtroBusqueda) || mostrarTodos) {
            await cargarArchivadosHistorial(seq);
            if (seq === busquedaSeq) render();
        }
    });
    const btnMostrarTodos = document.getElementById('btnMostrarTodos');
    if (btnMostrarTodos) {
        btnMostrarTodos.addEventListener('click', () => {
            mostrarTodos = !mostrarTodos;
            actualizarBotonMostrarTodos();
            archivadosHistorial = [];
            render();
            if (mostrarTodos || normalizarNombre(filtroBusqueda)) refrescarArchivados();
        });
    }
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
    async function init() {
        try {
            db = await Core.abrirDB();
            // Warehouse database is now handled by Core.abrirDB()
            const params = new URLSearchParams(window.location.search);
            const fechaParam = params.get('fecha');
            const productoParam = params.get('producto');
            let fechaInicial = fechaActual;
            if (fechaParam && /^\d{4}-\d{2}-\d{2}$/.test(fechaParam)) {
                const itemsFecha = await dbGet(fechaParam);
                if (itemsFecha.length > 0) fechaInicial = fechaParam;
            }
            await cargarFecha(fechaInicial);
            let productoBusqueda = productoParam;
            const idParam = params.get('id');
            if (!productoBusqueda && idParam) {
                const pid = idProducto(idParam);
                if (pid !== null) {
                    try {
                        let nombreEncontrado = '';
                        const enActual = productosCache.find(p => idProducto(p) === pid);
                        if (enActual) {
                            nombreEncontrado = enActual.nombre;
                        } else {
                            let fechaEncontrada = '';
                            const todos = await Core.dbGetAll(db);
                            todos.forEach(d => {
                                (d.items || []).forEach(p => {
                                    if (idProducto(p) === pid && (!fechaEncontrada || d.fecha >= fechaEncontrada)) {
                                        fechaEncontrada = d.fecha;
                                        nombreEncontrado = p.nombre;
                                    }
                                });
                            });
                            if (!nombreEncontrado) {
                                const almacen = await dbGetAllAlmacen();
                                const pa = almacen.find(p => idProducto(p) === pid);
                                if (pa) nombreEncontrado = pa.nombre;
                            }
                        }
                        if (nombreEncontrado) productoBusqueda = nombreEncontrado;
                    } catch (e) {
                        console.error('No se pudo localizar el producto por ID:', e);
                    }
                }
            }
            if (productoBusqueda) {
                const buscador = document.getElementById('inputBuscar');
                if (buscador) {
                    buscador.value = productoBusqueda;
                    filtroBusqueda = productoBusqueda;
                    const seq = ++busquedaSeq;
                    render();
                    buscador.focus();
                    await cargarArchivadosHistorial(seq);
                    if (seq === busquedaSeq) render();
                }
            }
        } catch (e) {
            console.error('Error inicializando BD:', e);
            toast('No se pudo abrir la base de datos local.', 'error');
        }
        [inputPrecio, inputCosto, inputInicio, inputEntradas, inputMermas, inputFinal].forEach(el => {
            el.addEventListener('keydown', (e) => {
                if (e.key === '-' || e.key === 'e' || e.key === 'E') e.preventDefault();
            });
        });
    }
    init();
})();
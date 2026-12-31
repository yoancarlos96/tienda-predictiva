(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const A = window.AnalisisEstadistico;
    const G = window.GraficosEstadisticas;
    const { DB_NAME, DB_VERSION, STORE, BACKUP_STORE, ALMACEN_STORE, num, formatoMoneda, formatearFechaEs, hoyISO, restarDias, celdaCsvSegura } = Core;

    const App = window.EstadisticasApp = {
        Core, A, G,
        db: null, todosLosDias: [], datosFiltrados: [], almacenProductos: [],
        rangoActual: '30', fechaDesde: '', fechaHasta: '',
        ultimaTemporal: [], vistaTemporal: 'dia', ordenTemporal: 'fecha',
        metricaGrafica: 'ventas', tipoGrafica: 'barras', compararAnterior: false, mostrarTendencia: true,
        ordenProductos: 'unidades', direccionProductos: -1, busquedaProducto: '', verTodosProductos: false,
        ultimoAnalisis: null, datosComparador: [], comparacionActual: null, comparacionRangosActual: null,
        productoModalActual: null, focoPrevioModal: null, toastTimer: null
    };

    App.toast = function (msg, tipo) {
        const el = document.getElementById('toast');
        if (!el) return;
        el.textContent = msg;
        el.className = 'toast show ' + (tipo || '');
        clearTimeout(App.toastTimer);
        App.toastTimer = setTimeout(() => { el.className = 'toast ' + (tipo || ''); }, 2800);
    };

    App.escapeHtml = function (valor) {
        return String(valor === null || valor === undefined ? '' : valor)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };

    App.texto = function (id, valor) {
        const el = document.getElementById(id);
        if (el) el.textContent = valor;
    };

    App.pintarCambio = function (id, texto, clase) {
        const el = document.getElementById(id);
        if (!el) return;
        el.textContent = texto;
        el.className = 'kpi-change ' + (clase || 'neutral');
    };

    App.variacionHtml = function (id, actual, anterior, hayPrev, invertir, esNumero) {
        if (!hayPrev) { App.pintarCambio(id, 'Sin periodo anterior con datos', 'neutral'); return; }
        const formatoNumero = d => (d > 0 ? '+' : '') + d.toFixed(0);
        const v = A.variacion(actual, anterior, esNumero ? formatoNumero : null);
        let clase = 'neutral';
        if (v.direccion === 'sube') clase = invertir ? 'bad-up' : 'good-up';
        else if (v.direccion === 'baja') clase = invertir ? 'good-down' : 'bad-down';
        const flecha = v.direccion === 'sube' ? '▲ ' : v.direccion === 'baja' ? '▼ ' : '• ';
        App.pintarCambio(id, flecha + v.texto, clase);
    };

    App.descargarCSV = function (nombreArchivo, filas) {
        const csv = '\uFEFF' + filas.map(r => r.map(v => '"' + celdaCsvSegura(v).replace(/"/g, '""') + '"').join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    App.abrirDB = async function () {
        // Usa el esquema centralizado (migraciones e IDs) de Core
        App.db = await Core.abrirDB();
        return App.db;
    };

    App.dbGetAll = function (storeName) {
        return new Promise((resolve, reject) => {
            const tx = App.db.transaction(storeName, 'readonly');
            const req = tx.objectStore(storeName).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    };

    App.dbPut = function (storeName, obj) {
        return new Promise((resolve, reject) => {
            const tx = App.db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).put(obj);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    };

    App.dbDelete = function (storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = App.db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).delete(key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    };

    App.dbClear = function (storeName) {
        return new Promise((resolve, reject) => {
            const tx = App.db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    };

    App.cargarDatos = async function () {
        const raw = await App.dbGetAll(STORE);
        App.todosLosDias = raw.filter(r => r.items && r.items.length > 0).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        if (Core.almacenActivo()) {
            App.almacenProductos = await Core.almacenProductos(App.db);
        } else {
            App.almacenProductos = [];
        }
        App.aplicarFiltro();
    };

    App.aplicarFiltro = function () {
        const info = A.rangoEsperado(App.rangoActual, App.fechaDesde, App.fechaHasta, App.todosLosDias, hoyISO());
        App.datosFiltrados = A.filtrarRango(App.todosLosDias, info.desde, info.hasta);
    };

    function almacenInactivo() {
        return {
            activo: false, productos: [], mapa: new Map(),
            totalProductos: 0, totalUnidades: 0, valorVenta: 0, valorCosto: 0
        };
    }

    function resumenAlmacen(productos) {
        const res = almacenInactivo();
        res.activo = true;
        const lista = (productos || []).filter(p => p && String(p.nombre || '').trim());
        res.productos = lista;
        lista.forEach(p => {
            const clave = Core.claveProducto(p);
            const cantidad = num(p.cantidad);
            const precio = num(p.precio);
            const costo = (p.costo !== undefined && p.costo !== null && p.costo !== '') ? num(p.costo) : precio;
            res.totalUnidades += cantidad;
            res.valorVenta += cantidad * precio;
            res.valorCosto += cantidad * costo;
            if (clave) res.mapa.set(clave, { id: Core.idProducto(p), clave, nombre: String(p.nombre).trim(), cantidad, precio, costo });
        });
        res.totalProductos = lista.length;
        return res;
    }

    App.construirContexto = function () {
        const filtrados = App.datosFiltrados;
        const todos = App.todosLosDias;
        const esperado = A.rangoEsperado(App.rangoActual, App.fechaDesde, App.fechaHasta, todos, hoyISO());
        const tot = A.totalesRango(filtrados);
        const productos = A.analizarProductos(filtrados, tot);
        const prevInfo = A.rangoAnterior(esperado);
        const prevDias = prevInfo ? A.filtrarRango(todos, prevInfo.desde, prevInfo.hasta) : [];
        const prevTot = A.totalesRango(prevDias);
        const almacen = Core.almacenActivo() ? resumenAlmacen(App.almacenProductos) : almacenInactivo();
        const cobertura = A.coberturaStock(productos, tot.dias, almacen);
        const alertas = A.analizarAlertas(todos, filtrados, tot, esperado, productos, cobertura, almacen);
        const abc = A.analisisABC(productos);
        const semanal = A.estacionalidadSemanal(filtrados);
        const anomalias = A.anomaliasVentas(filtrados, esperado, 1.8);
        const proyeccion = A.proyeccionCierreMes(todos, hoyISO());
        const ultimoDia = todos.length ? todos[todos.length - 1] : null;
        const inventario = {
            actual: A.valorInventarioDia(ultimoDia),
            fecha: ultimoDia ? ultimoDia.fecha : null,
            evolucion: A.evolucionInventario(filtrados)
        };
        const rotacion = A.calcularRotacion(productos, filtrados, tot, almacen.activo ? almacen.totalUnidades : 0);
        return {
            filtrados, todos, esperado, tot, productos, prevInfo, prevDias, prevTot,
            hayPrev: prevDias.length > 0, cobertura, alertas, abc, semanal, anomalias,
            proyeccion, inventario, rotacion, almacen, productosVista: [], temporalChart: []
        };
    };

    App.agruparTemporal = function (dias) {
        const mapa = new Map();
        (dias || []).forEach(d => {
            let clave = d.fecha;
            if (App.vistaTemporal === 'semana') clave = Core.obtenerSemanaISO(d.fecha);
            if (App.vistaTemporal === 'mes') clave = String(d.fecha).slice(0, 7);
            if (!mapa.has(clave)) {
                mapa.set(clave, { label: clave, dias: 0, unidades: 0, ventas: 0, costo: 0, ganancia: 0, mermas: 0, margen: 0 });
            }
            const e = mapa.get(clave);
            e.dias++;
            (d.items || []).forEach(p => {
                e.unidades += Core.calcularVendido(p);
                e.ventas += Core.calcularVentas(p);
                e.costo += Core.calcularCostoVentas(p);
                e.ganancia += Core.calcularGanancia(p);
                e.mermas += Core.calcularMermaValor(p);
            });
        });
        const arr = Array.from(mapa.values());
        arr.forEach(e => { e.margen = e.ventas > 0 ? (e.ganancia / e.ventas) * 100 : 0; });
        return arr;
    };

    function crearCardResumen(title, parrafos, lista) {
        const d = document.createElement('div');
        d.className = 'summary-card';
        const h = document.createElement('h3');
        h.textContent = title;
        d.appendChild(h);
        (parrafos || []).forEach(t => { const p = document.createElement('p'); p.textContent = t; d.appendChild(p); });
        if (lista && lista.length) {
            const ul = document.createElement('ul');
            lista.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); });
            d.appendChild(ul);
        }
        return d;
    }

    App.renderResumen = function (ctx) {
        const box = document.getElementById('resumenEstadisticas');
        if (!box) return;
        const { tot, filtrados } = ctx;
        const margen = tot.margen;
        const promedio = tot.promedioDiario;
        const diasVentas = filtrados.map(d => ({ fecha: d.fecha, ventas: A.ventasDia(d) }));
        const mejor = diasVentas.slice().sort((a, b) => b.ventas - a.ventas)[0];
        const peor = diasVentas.filter(d => d.ventas > 0).slice().sort((a, b) => a.ventas - b.ventas)[0];
        const desde = filtrados[0] ? filtrados[0].fecha : null;
        const hasta = filtrados.length ? filtrados[filtrados.length - 1].fecha : null;
        App.texto('resumenPeriodo', desde && hasta ? (formatearFechaEs(desde) + ' — ' + formatearFechaEs(hasta)) : 'Sin datos en el rango');

        const sem = ctx.alertas.semaforo;
        const badge = document.getElementById('semaforoSalud');
        if (badge) {
            const clase = sem.nivel === 'ok' ? 'ok' : sem.nivel === 'danger' ? 'danger' : 'warning';
            badge.className = 'status-badge ' + clase;
            badge.textContent = (sem.nivel === 'ok' ? '● ' : sem.nivel === 'danger' ? '● ' : '● ') + sem.label;
            badge.title = sem.detalle;
        }

        box.replaceChildren();
        box.appendChild(crearCardResumen('Ventas y ganancia', [
            'Ventas brutas: ' + formatoMoneda(tot.ventas) + ' en ' + tot.dias + ' día(s).',
            'Ganancia neta: ' + formatoMoneda(tot.ganancia) + ' (margen ' + margen.toFixed(1) + '%).',
            'Promedio diario: ' + formatoMoneda(promedio) + ' · Ticket por día activo: ' + formatoMoneda(tot.ticketPromedio) + '.'
        ]));
        box.appendChild(crearCardResumen('Días destacados', [
            mejor && mejor.ventas > 0 ? 'Mejor día: ' + formatearFechaEs(mejor.fecha) + ' con ' + formatoMoneda(mejor.ventas) + '.' : 'No hay mejor día con ventas.',
            peor && mejor && peor.fecha !== mejor.fecha ? 'Día más bajo (con ventas): ' + formatearFechaEs(peor.fecha) + ' con ' + formatoMoneda(peor.ventas) + '.' : 'No hay otro día con ventas para comparar.',
            'Días con ventas: ' + tot.diasConVentas + ' de ' + tot.dias + ' día(s) con datos.'
        ]));
        const trend = ctx.alertas.tendencia;
        const trendTitulo = trend.disponible ? (trend.direccion === 'sube' ? 'Tendencia al alza' : trend.direccion === 'baja' ? 'Tendencia a la baja' : 'Tendencia estable') : 'Tendencia';
        box.appendChild(crearCardResumen(trendTitulo, [
            trend.texto,
            trend.disponible ? `Comparación entre la primera y la segunda mitad del periodo (${trend.dias1} vs ${trend.dias2} día(s) con datos).` : 'Se necesitan al menos 2 días con datos para calcular la tendencia.'
        ]));
        box.appendChild(crearCardResumen('Salud del negocio: ' + sem.label, [
            sem.detalle,
            'Alertas críticas: ' + ctx.alertas.alertas.filter(a => a.nivel === 'critico').length + ' · altas: ' + ctx.alertas.alertas.filter(a => a.nivel === 'alto').length + ' · medias: ' + ctx.alertas.alertas.filter(a => a.nivel === 'medio').length + '.'
        ]));
        box.appendChild(crearCardResumen('Sugerencias', [], ctx.alertas.sugerencias.slice(0, 6)));
        if (ctx.almacen && ctx.almacen.activo) {
            const alm = ctx.almacen;
            const parrafos = alm.totalProductos > 0
                ? [
                    'Productos en almacén: ' + alm.totalProductos + ' · Unidades disponibles: ' + alm.totalUnidades.toFixed(0) + '.',
                    'Valor a precio de venta: ' + formatoMoneda(alm.valorVenta) + ' · Valor a costo: ' + formatoMoneda(alm.valorCosto) + '.'
                ]
                : ['El almacén está activo pero no tiene productos registrados.'];
            box.appendChild(crearCardResumen('Almacén', parrafos, []));
        }
    };

    App.renderKPIs = function (ctx) {
        const { tot, prevTot, hayPrev, productos, inventario, rotacion } = ctx;
        const prevConDatos = hayPrev && prevTot.dias > 0;
        const tienePrev = prevConDatos;
        const almacen = ctx.almacen || almacenInactivo();
        const almacenActivo = !!almacen.activo;
        const valorAlmacen = almacenActivo ? almacen.valorVenta : 0;

        App.texto('kpiInventario', formatoMoneda(inventario.actual + valorAlmacen));
        const ev = inventario.evolucion;
        if (ctx.filtrados.length >= 2) {
            const inicioTotal = ev.inicio + valorAlmacen;
            const finTotal = ev.fin + valorAlmacen;
            const pct = inicioTotal > 0 ? (ev.dif / inicioTotal) * 100 : null;
            const pctTxt = pct === null ? 'sin base inicial' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
            const signo = ev.dif > 0 ? '+' : '';
            App.pintarCambio('kpiInventarioCambio', `${ev.dif >= 0 ? '▲' : '▼'} ${signo}${formatoMoneda(ev.dif)} (${pctTxt}) en el periodo`, 'neutral');
            App.texto('kpiInventarioSub', `Inicio del rango: ${formatoMoneda(ev.inicio)} → Fin: ${formatoMoneda(ev.fin)}${almacenActivo ? ` · Almacén: ${formatoMoneda(valorAlmacen)} (${almacen.totalUnidades.toFixed(0)} u)` : ''}`);
        } else {
            App.pintarCambio('kpiInventarioCambio', 'Sin variación comparable en el rango', 'neutral');
            if (inventario.fecha) {
                App.texto('kpiInventarioSub', `Al cierre del ${formatearFechaEs(inventario.fecha)} · ${App.todosLosDias.length} día(s) registrados${almacenActivo ? ` · Almacén: ${formatoMoneda(valorAlmacen)} (${almacen.totalUnidades.toFixed(0)} u)` : ''}`);
            } else {
                App.texto('kpiInventarioSub', (almacenActivo && almacen.totalProductos > 0)
                    ? `Solo almacén: ${formatoMoneda(valorAlmacen)} · ${almacen.totalUnidades.toFixed(0)} u en ${almacen.totalProductos} producto(s)`
                    : 'Sin datos');
            }
        }

        App.texto('kpiVendido', formatoMoneda(tot.ventas));
        App.texto('kpiVendidoSub', `${tot.dias} día(s) con datos · ${tot.unidades.toFixed(0)} unidades vendidas`);
        App.variacionHtml('kpiVendidoCambio', tot.ventas, prevTot.ventas, tienePrev, false);

        App.texto('kpiGanancia', formatoMoneda(tot.ganancia));
        App.texto('kpiGananciaSub', `Margen operativo: ${tot.margen.toFixed(1)}%`);
        App.variacionHtml('kpiGananciaCambio', tot.ganancia, prevTot.ganancia, tienePrev, false);

        App.texto('kpiMargen', `${tot.margen.toFixed(1)}%`);
        if (tienePrev) {
            const pp = tot.margen - prevTot.margen;
            const clase = pp > 0.05 ? 'good-up' : pp < -0.05 ? 'bad-down' : 'neutral';
            const flecha = pp > 0.05 ? '▲ ' : pp < -0.05 ? '▼ ' : '• ';
            App.pintarCambio('kpiMargenCambio', `${flecha}${pp >= 0 ? '+' : ''}${pp.toFixed(1)} pp vs periodo anterior`, clase);
        } else App.pintarCambio('kpiMargenCambio', 'Sin periodo anterior con datos', 'neutral');

        App.texto('kpiPromedio', formatoMoneda(tot.promedioDiario));
        App.variacionHtml('kpiPromedioCambio', tot.promedioDiario, prevTot.promedioDiario, tienePrev, false);
        const mejorDia = ctx.filtrados.map(d => ({ fecha: d.fecha, ventas: A.ventasDia(d) })).sort((a, b) => b.ventas - a.ventas)[0];
        App.texto('kpiPromedioSub', mejorDia && mejorDia.ventas > 0 ? `Mejor día: ${formatearFechaEs(mejorDia.fecha)} (${formatoMoneda(mejorDia.ventas)})` : 'Sin ventas en el rango');

        App.texto('kpiUnidades', tot.unidades.toFixed(0));
        App.variacionHtml('kpiUnidadesCambio', tot.unidades, prevTot.unidades, tienePrev, false, true);
        App.texto('kpiUnidadesSub', `${(tot.dias > 0 ? tot.unidades / tot.dias : 0).toFixed(1)} u/día · ${tot.registros} registro(s)`);

        App.texto('kpiTicket', formatoMoneda(tot.ticketPromedio));
        App.variacionHtml('kpiTicketCambio', tot.ticketPromedio, prevTot.ticketPromedio, tienePrev, false);
        App.texto('kpiTicketSub', `${tot.diasConVentas} día(s) con ventas de ${tot.dias} con datos`);

        App.texto('kpiMermas', formatoMoneda(tot.mermas));
        App.variacionHtml('kpiMermasCambio', tot.mermas, prevTot.mermas, tienePrev, true);
        App.texto('kpiMermasSub', `Representa el ${ctx.alertas.pctMerma.toFixed(1)}% de las ventas`);

        App.texto('kpiMermasUnidades', `${tot.mermasUnidades.toFixed(0)} u`);
        App.pintarCambio('kpiMermasCosto', `Costo estimado de pérdida: ${formatoMoneda(tot.mermasCosto)}`, 'neutral');
        const unidadesDisponibles = Math.max(0, tot.unidades) + tot.mermasUnidades;
        const pctUnidMerma = unidadesDisponibles > 0 ? (tot.mermasUnidades / unidadesDisponibles) * 100 : 0;
        App.texto('kpiMermasUnidadesSub', `Equivale al ${pctUnidMerma.toFixed(1)}% de las unidades vendidas o perdidas (${unidadesDisponibles.toFixed(0)} u)`);

        App.texto('kpiRotacion', rotacion.rotacion === null ? '—' : `${rotacion.rotacion.toFixed(2)}x`);
        App.pintarCambio('kpiRotacionCambio', `Cobertura del stock: ${rotacion.cobertura === null ? '—' : rotacion.cobertura.toFixed(1) + ' día(s)'}`, 'neutral');
        App.texto('kpiRotacionSub', `Stock final: ${rotacion.stockFinal.toFixed(0)} u${almacenActivo && almacen.totalUnidades > 0 ? ` (incluye ${almacen.totalUnidades.toFixed(0)} u de almacén)` : ''} · Venta diaria: ${rotacion.ventaDiaria.toFixed(1)} u · ${productos.length} producto(s)`);
    };
})();

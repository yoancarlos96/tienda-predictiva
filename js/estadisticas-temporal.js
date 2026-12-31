(function () {
    'use strict';
    const App = window.EstadisticasApp;
    const { A, G, Core } = App;
    const { num, formatoMoneda, formatearFechaEs, formatearMesEs, obtenerSemanaISO, hoyISO, restarDias, normalizarNombre } = Core;
    const colorTema = (nombre, respaldo) => window.TemaApp ? window.TemaApp.token(nombre, respaldo) : respaldo;

    App.obtenerDatosTemporales = function () {
        const arr = App.agruparTemporal(App.datosFiltrados);
        arr.sort((a, b) => {
            if (App.ordenTemporal === 'ventas') return b.ventas - a.ventas;
            if (App.ordenTemporal === 'ganancia') return b.ganancia - a.ganancia;
            if (App.ordenTemporal === 'unidades') return b.unidades - a.unidades;
            return a.label.localeCompare(b.label);
        });
        return arr;
    };

    App.renderTemporal = function (ctx) {
        const tbody = document.querySelector('#tablaTemporal tbody');
        const tfoot = document.getElementById('tfootTemporal');
        if (!tbody) return;
        const cronologico = App.agruparTemporal(App.datosFiltrados).sort((a, b) => a.label.localeCompare(b.label));
        ctx.temporalChart = cronologico;
        App.ultimaTemporal = cronologico.map(f => ({
            label: f.label, dias: f.dias, ventas: f.ventas, costo: f.costo,
            ganancia: f.ganancia, unidades: f.unidades, mermas: f.mermas, margen: f.margen
        }));

        if (!cronologico.length) {
            tbody.innerHTML = '<tr><td colspan="8" class="empty-row">Sin datos en el rango</td></tr>';
            if (tfoot) tfoot.innerHTML = '';
            App.dibujarGraficaTemporal(ctx);
            return;
        }

        const conVentas = cronologico.filter(f => f.ventas > 0);
        const mejor = conVentas.slice().sort((a, b) => b.ventas - a.ventas)[0] || null;
        const peor = conVentas.slice().sort((a, b) => a.ventas - b.ventas)[0] || null;
        const mejorLabel = mejor ? mejor.label : null;
        const peorLabel = peor && peor !== mejor ? peor.label : null;

        const filas = App.obtenerDatosTemporales();
        tbody.innerHTML = filas.map(f => {
            const clase = f.label === mejorLabel ? ' class="row-best"' : (f.label === peorLabel ? ' class="row-worst"' : '');
            return '<tr' + clase + '>' +
                '<td>' + App.escapeHtml(f.label) + '</td>' +
                '<td>' + f.dias + '</td>' +
                '<td>' + f.unidades.toFixed(0) + '</td>' +
                '<td>' + formatoMoneda(f.ventas) + '</td>' +
                '<td>' + formatoMoneda(f.costo) + '</td>' +
                '<td>' + formatoMoneda(f.ganancia) + '</td>' +
                '<td>' + formatoMoneda(f.mermas) + '</td>' +
                '<td>' + f.margen.toFixed(1) + '%</td>' +
                '</tr>';
        }).join('');

        let tVentas = 0, tCosto = 0, tGanancia = 0, tUnidades = 0, tMermas = 0, tDias = 0;
        filas.forEach(f => {
            tVentas += f.ventas; tCosto += f.costo; tGanancia += f.ganancia;
            tUnidades += f.unidades; tMermas += f.mermas; tDias += f.dias;
        });
        const tMargen = tVentas > 0 ? (tGanancia / tVentas) * 100 : 0;
        if (tfoot) {
            tfoot.innerHTML = '<tr>' +
                '<td>TOTALES</td><td>' + tDias + '</td><td>' + tUnidades.toFixed(0) + '</td>' +
                '<td>' + formatoMoneda(tVentas) + '</td><td>' + formatoMoneda(tCosto) + '</td>' +
                '<td>' + formatoMoneda(tGanancia) + '</td><td>' + formatoMoneda(tMermas) + '</td>' +
                '<td>' + tMargen.toFixed(1) + '%</td></tr>';
        }
        App.dibujarGraficaTemporal(ctx);
    };

    function mediaMovil(valores, ventana) {
        return valores.map((v, i) => {
            if (valores.length < ventana) {
                const parte = valores.slice(0, i + 1).filter(Number.isFinite);
                return parte.length ? parte.reduce((s, x) => s + x, 0) / parte.length : null;
            }
            if (i < ventana - 1) return null;
            const parte = valores.slice(i - ventana + 1, i + 1).filter(Number.isFinite);
            return parte.length ? parte.reduce((s, x) => s + x, 0) / parte.length : null;
        });
    }

    App.dibujarGraficaTemporal = function (ctx) {
        const canvas = document.getElementById('chartTemporal');
        if (!canvas) return;
        const legendEl = document.getElementById('leyendaTemporal');
        const chartData = ctx.temporalChart || [];
        if (!chartData.length) {
            G.dibujarTemporal(canvas, { labels: [], series: [], legendEl, mensajeVacio: 'Sin datos en el rango', ariaLabel: 'Gráfico temporal sin datos en el rango' });
            return;
        }

        const metricas = {
            ventas: { nombre: 'Ventas', color: colorTema('--chart-blue', '#3498db') },
            ganancia: { nombre: 'Ganancia', color: colorTema('--chart-green', '#27ae60') },
            unidades: { nombre: 'Unidades', color: colorTema('--chart-purple', '#8e44ad') },
            mermas: { nombre: 'Mermas', color: colorTema('--chart-red', '#e74c3c') },
            margen: { nombre: 'Margen', color: colorTema('--chart-teal', '#16a085') }
        };
        const metrica = App.metricaGrafica;
        const cfg = metricas[metrica] || metricas.ventas;
        const valorMetrica = f => {
            if (metrica === 'ganancia') return f.ganancia;
            if (metrica === 'unidades') return f.unidades;
            if (metrica === 'mermas') return f.mermas;
            if (metrica === 'margen') return f.margen;
            return f.ventas;
        };
        const formato = metrica === 'unidades' ? (v => v.toFixed(0) + ' u')
            : metrica === 'margen' ? (v => v.toFixed(1) + '%') : (v => formatoMoneda(v));
        const formatoEje = metrica === 'unidades' ? (v => Number(v.toFixed(0)).toString())
            : metrica === 'margen' ? (v => v.toFixed(0) + '%') : (v => '$' + G.formatoEje(v));

        const valores = chartData.map(valorMetrica);
        const prevBuckets = App.compararAnterior && ctx.hayPrev
            ? App.agruparTemporal(ctx.prevDias).sort((a, b) => a.label.localeCompare(b.label))
            : [];
        const valoresPrev = prevBuckets.length
            ? chartData.map((_, i) => prevBuckets[i] ? valorMetrica(prevBuckets[i]) : null)
            : [];

        let mejor = -1, peor = -1;
        if (valores.length > 1) {
            const validos = valores.filter(Number.isFinite);
            const max = Math.max(...validos);
            const min = Math.min(...validos);
            if (max !== min) {
                const iMax = valores.indexOf(max);
                const iMin = valores.indexOf(min);
                if (metrica === 'mermas') { mejor = iMin; peor = iMax; }
                else { mejor = iMax; peor = iMin; }
            }
        }

        const tipoPrincipal = App.tipoGrafica === 'lineas' ? 'line' : 'bar';
        const series = [{ name: cfg.nombre, type: tipoPrincipal, color: cfg.color, values: valores }];
        if (valoresPrev.length) {
            if (App.tipoGrafica === 'lineas') {
                series.push({ name: 'Periodo anterior', type: 'line', color: colorTema('--chart-gray', '#95a5a6'), values: valoresPrev, dashed: true, width: 2 });
            } else {
                series.push({ name: 'Periodo anterior', type: 'bar', color: colorTema('--chart-gray-2', '#b0bec5'), values: valoresPrev, opacity: 0.9 });
            }
        }
        if (App.mostrarTendencia && valores.length >= 2) {
            series.push({
                name: 'Media móvil 7', type: 'line', color: colorTema('--chart-purple', '#8e44ad'), width: 2.2,
                dashed: App.tipoGrafica === 'lineas' && valoresPrev.length > 0,
                values: mediaMovil(valores, 7)
            });
        }

        const coloresPorIndice = valores.map((_, i) => i === mejor ? colorTema('--chart-green', '#27ae60') : i === peor ? colorTema('--chart-red', '#e74c3c') : cfg.color);
        const detalles = i => {
            const f = chartData[i];
            const lines = [
                'Ventas: ' + formatoMoneda(f.ventas),
                'Costo: ' + formatoMoneda(f.costo),
                'Ganancia: ' + formatoMoneda(f.ganancia) + ' (margen ' + f.margen.toFixed(1) + '%)',
                'Unidades: ' + f.unidades.toFixed(0),
                'Mermas: ' + formatoMoneda(f.mermas) + ' · ' + f.dias + ' día(s)'
            ];
            if (prevBuckets[i]) {
                lines.push('Periodo anterior: ' + formato(valorMetrica(prevBuckets[i])) + ' (' + prevBuckets[i].label + ')');
            }
            return lines;
        };

        const etiquetaAria = `Gráfico de ${cfg.nombre.toLowerCase()} con ${chartData.length} periodo(s).` +
            (mejor >= 0 ? ` Mejor: ${chartData[mejor].label} (${formato(valores[mejor])}).` : '') +
            (peor >= 0 ? ` Peor: ${chartData[peor].label} (${formato(valores[peor])}).` : '');

        G.dibujarTemporal(canvas, {
            labels: chartData.map(f => f.label),
            series, detalles, formato, formatoEje, porcentaje: metrica === 'margen',
            legendEl, coloresPorIndice,
            destacar: App.tipoGrafica === 'lineas' ? { mejor, peor } : null,
            ariaLabel: etiquetaAria, alturaMinima: 240
        });
        if (legendEl && series.length <= 1) {
            legendEl.replaceChildren();
            legendEl.hidden = true;
        }
        const nota = document.getElementById('notaGrafica');
        if (nota) {
            nota.textContent = (mejor >= 0 ? `Mejor periodo: ${chartData[mejor].label} (${formato(valores[mejor])}). Peor periodo: ${chartData[peor].label} (${formato(valores[peor])}). ` : '') +
                'El verde marca el mejor periodo y el rojo el peor. Usa las flechas del teclado sobre el gráfico para recorrer los datos.';
        }
    };

    App.renderProductos = function (ctx) {
        const tbody = document.querySelector('#tablaRanking tbody');
        if (!tbody) return;
        const q = normalizarNombre(App.busquedaProducto);
        const arr = ctx.productos.filter(p => !q || normalizarNombre(p.nombre).includes(q));
        const clave = App.ordenProductos;
        arr.sort((a, b) => {
            let cmp;
            if (clave === 'nombre') cmp = String(a.nombre).localeCompare(String(b.nombre), 'es', { sensitivity: 'base' });
            else cmp = (Number(a[clave]) || 0) - (Number(b[clave]) || 0);
            if (cmp === 0) cmp = (a.ventas || 0) - (b.ventas || 0);
            return cmp * App.direccionProductos;
        });
        ctx.productosVista = arr;

        document.querySelectorAll('#tablaRanking th.sortable').forEach(th => {
            th.setAttribute('aria-sort', th.dataset.sort === clave ? (App.direccionProductos === 1 ? 'ascending' : 'descending') : 'none');
        });

        const limite = (App.verTodosProductos || q) ? arr.length : 15;
        const visibles = arr.slice(0, limite);
        const btnTodos = document.getElementById('btnVerTodosProductos');
        if (btnTodos) {
            btnTodos.hidden = arr.length <= 15 || !!q;
            btnTodos.textContent = App.verTodosProductos ? 'Mostrar top 15' : `Ver todos (${arr.length})`;
        }
        App.texto('pistaProductos', q
            ? `Mostrando ${arr.length} resultado(s) para la búsqueda.`
            : arr.length > 15 && !App.verTodosProductos
                ? `Mostrando 15 de ${arr.length} productos. Haz clic en una fila para ver su serie diaria.`
                : `Mostrando ${arr.length} producto(s). Haz clic en una fila para ver su serie diaria.`);
        App.texto('resumenProductos', arr.length
            ? `${arr.length} producto(s) en la vista · ${ctx.productos.length} en el periodo · ordenados por ${clave} (${App.direccionProductos === 1 ? 'ascendente' : 'descendente'}).`
            : (q ? `Sin productos para la búsqueda «${App.busquedaProducto}».` : 'Sin productos en el rango seleccionado.'));

        if (!visibles.length) {
            tbody.innerHTML = `<tr><td colspan="11" class="empty-row">${q ? 'Sin resultados para la búsqueda' : 'Sin productos en el rango'}</td></tr>`;
            App.dibujarGraficaTop(ctx);
            return;
        }

        tbody.innerHTML = visibles.map((d, i) => {
            const medalla = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : (i + 1);
            const claseGanancia = d.ganancia < 0 ? 'cell-bad' : 'cell-good';
            const claseMargen = d.margen < 0 ? 'cell-bad' : d.margen < 15 ? 'cell-warn' : 'cell-good';
            const claseMerma = d.mermas > 0 ? 'cell-warn' : 'cell-muted';
            return `<tr data-clave="${App.escapeHtml(d.clave)}" tabindex="0" title="Ver serie diaria de ${App.escapeHtml(d.nombre)}">
                <td>${medalla}</td>
                <td>${App.escapeHtml(d.nombre)}</td>
                <td>${d.unidades.toFixed(0)}</td>
                <td>${formatoMoneda(d.ventas)}</td>
                <td>${d.participacion.toFixed(1)}%</td>
                <td class="${claseGanancia}">${formatoMoneda(d.ganancia)}</td>
                <td class="${claseGanancia}">${formatoMoneda(d.margenUnitario)}</td>
                <td class="${claseMargen}">${d.margen.toFixed(1)}%</td>
                <td>${d.mermasUnidades.toFixed(0)}</td>
                <td class="${claseMerma}">${formatoMoneda(d.mermas)}</td>
                <td>${d.stockFinal.toFixed(0)} u</td>
            </tr>`;
        }).join('');

        App.dibujarGraficaTop(ctx);
    };

    App.dibujarGraficaTop = function (ctx) {
        const canvas = document.getElementById('chartTopProductos');
        if (!canvas) return;
        const arr = (ctx.productosVista || []).slice(0, 8);
        if (!arr.length) {
            G.dibujarBarrasHorizontales(canvas, { items: [], mensajeVacio: App.busquedaProducto ? 'Sin coincidencias para graficar' : 'Sin productos en el rango', alturaMinima: 200 });
            return;
        }
        let clave = App.ordenProductos;
        const config = {
            ventas: { color: colorTema('--chart-blue', '#3498db'), formato: v => formatoMoneda(v) },
            ganancia: { color: colorTema('--chart-green', '#27ae60'), formato: v => formatoMoneda(v) },
            unidades: { color: colorTema('--chart-purple', '#8e44ad'), formato: v => v.toFixed(0) + ' u' },
            mermas: { color: colorTema('--chart-red', '#e74c3c'), formato: v => formatoMoneda(v) },
            stockFinal: { color: colorTema('--chart-gray', '#7f8c8d'), formato: v => v.toFixed(0) + ' u' },
            participacion: { color: colorTema('--chart-teal', '#16a085'), formato: v => v.toFixed(1) + '%' },
            margen: { color: colorTema('--chart-amber', '#d35400'), formato: v => v.toFixed(1) + '%' },
            margenUnitario: { color: colorTema('--chart-blue', '#2980b9'), formato: v => formatoMoneda(v) }
        };
        if (!config[clave]) clave = 'ventas';
        const cfg = config[clave];
        const items = arr.map(d => {
            let valor = Number(d[clave]) || 0;
            if (clave === 'margen' || clave === 'margenUnitario') valor = Math.max(0, valor);
            return {
                label: d.nombre, value: valor, color: cfg.color,
                extra: [
                    `Unidades: ${d.unidades.toFixed(0)} · Participación: ${d.participacion.toFixed(1)}%`,
                    `Ventas: ${formatoMoneda(d.ventas)} · Ganancia: ${formatoMoneda(d.ganancia)} (${d.margen.toFixed(1)}%)`,
                    `Mermas: ${formatoMoneda(d.mermas)} · Stock final: ${d.stockFinal.toFixed(0)} u`
                ]
            };
        });
        G.dibujarBarrasHorizontales(canvas, {
            items, color: cfg.color, formato: cfg.formato, alturaMinima: 200,
            ariaLabel: `Top ${items.length} productos por ${clave}: ` + items.map(it => `${it.label} ${cfg.formato(it.value)}`).join('; ')
        });
    };

    App.abrirModalProducto = function (clave) {
        const detalle = A.drillProducto(App.datosFiltrados, clave);
        if (!detalle.filas.length) { App.toast('Producto sin registros en el rango', 'warning'); return; }
        const modal = document.getElementById('modalProducto');
        if (!modal) return;
        const nombre = detalle.filas[detalle.filas.length - 1].nombre || clave;
        App.productoModalActual = { clave, nombre, detalle };
        App.focoPrevioModal = document.activeElement;
        App.texto('modalTitulo', 'Detalle: ' + nombre);

        const chips = document.getElementById('modalResumen');
        if (chips) {
            chips.replaceChildren();
            const t = detalle.totales;
            const datos = [
                ['Días con registro', String(t.dias)],
                ['Unidades vendidas', t.unidades.toFixed(0)],
                ['Ventas', formatoMoneda(t.ventas)],
                ['Ganancia', formatoMoneda(t.ganancia) + ' (' + (t.ventas > 0 ? (t.ganancia / t.ventas * 100).toFixed(1) : '0.0') + '%)'],
                ['Mermas', t.mermasUnidades.toFixed(0) + ' u · ' + formatoMoneda(t.mermas)],
                ['Stock final', t.stockFinal.toFixed(0) + ' u']
            ];
            datos.forEach(([k, v]) => {
                const chip = document.createElement('span');
                chip.className = 'summary-chip';
                const strong = document.createElement('strong');
                strong.textContent = k + ': ';
                chip.appendChild(strong);
                chip.appendChild(document.createTextNode(v));
                chips.appendChild(chip);
            });
        }

        const tbody = document.querySelector('#tablaProductoDetalle tbody');
        if (tbody) {
            tbody.innerHTML = detalle.filas.map(f => {
                const marca = f.costoFaltante ? ' <span class="cell-warn" title="Costo faltante">*</span>' : '';
                return '<tr>' +
                    '<td>' + App.escapeHtml(formatearFechaEs(f.fecha)) + '</td>' +
                    '<td>' + formatoMoneda(f.precio) + '</td>' +
                    '<td class="' + (f.costoFaltante ? 'cell-warn' : '') + '">' + formatoMoneda(f.costo) + marca + '</td>' +
                    '<td>' + f.inicio.toFixed(0) + '</td>' +
                    '<td>' + f.entradas.toFixed(0) + '</td>' +
                    '<td>' + f.mermas.toFixed(0) + '</td>' +
                    '<td>' + f.final.toFixed(0) + '</td>' +
                    '<td>' + f.vendido.toFixed(0) + '</td>' +
                    '<td>' + formatoMoneda(f.ventas) + '</td>' +
                    '<td class="' + (f.ganancia < 0 ? 'cell-bad' : 'cell-good') + '">' + formatoMoneda(f.ganancia) + '</td>' +
                    '</tr>';
            }).join('');
        }
        modal.hidden = false;
        document.body.classList.add('modal-open');
        App.dibujarGraficaDetalle();
        const btn = document.getElementById('btnCerrarModal');
        if (btn) btn.focus();
    };

    App.cerrarModalProducto = function () {
        const modal = document.getElementById('modalProducto');
        if (modal) modal.hidden = true;
        document.body.classList.remove('modal-open');
        App.productoModalActual = null;
        if (App.focoPrevioModal && typeof App.focoPrevioModal.focus === 'function') {
            try { App.focoPrevioModal.focus(); } catch (e) { }
        }
        App.focoPrevioModal = null;
    };

    App.dibujarGraficaDetalle = function () {
        const canvas = document.getElementById('chartProductoDetalle');
        if (!canvas) return;
        if (!App.productoModalActual) {
            G.dibujarTemporal(canvas, { labels: [], series: [], mensajeVacio: 'Sin producto seleccionado' });
            return;
        }
        const filas = App.productoModalActual.detalle.filas;
        const valores = filas.map(f => f.ventas);
        const labels = filas.map(f => f.fecha);
        const colores = filas.map(f => f.mermas > 0 ? colorTema('--chart-amber', '#f39c12') : colorTema('--chart-blue', '#3498db'));
        G.dibujarTemporal(canvas, {
            labels,
            series: [{ name: 'Ventas', type: 'bar', color: colorTema('--chart-blue', '#3498db'), values: valores }],
            coloresPorIndice: colores,
            formato: v => formatoMoneda(v),
            formatoEje: v => '$' + G.formatoEje(v),
            detalles: i => {
                const f = filas[i];
                return [
                    'Precio: ' + formatoMoneda(f.precio) + ' · Costo: ' + formatoMoneda(f.costo),
                    'Stock: inicio ' + f.inicio.toFixed(0) + ' + entradas ' + f.entradas.toFixed(0) + ' - mermas ' + f.mermas.toFixed(0) + ' = final ' + f.final.toFixed(0),
                    'Vendido: ' + f.vendido.toFixed(0) + ' u · Ganancia: ' + formatoMoneda(f.ganancia) + (f.mermas > 0 ? ' · Con mermas' : '')
                ];
            },
            ariaLabel: `Ventas diarias de ${App.productoModalActual.nombre}`
        });
    };

    App.etiquetaPeriodo = function (d) {
        if (App.vistaTemporal === 'semana') {
            const partes = String(d.label).split('-W');
            return `Sem ${partes[1] || d.label} (${partes[0] || ''})`;
        }
        if (App.vistaTemporal === 'mes') return formatearMesEs(d.label);
        return formatearFechaEs(d.label);
    };

    App.llenarSelectsComparador = function (ctx) {
        const selA = document.getElementById('compA');
        const selB = document.getElementById('compB');
        const result = document.getElementById('resultadoComparacion');
        if (!selA || !selB || !result) return;
        const datos = App.agruparTemporal(App.datosFiltrados).sort((a, b) => a.label.localeCompare(b.label));
        App.datosComparador = datos;
        selA.innerHTML = '';
        selB.innerHTML = '';
        if (datos.length < 2) {
            selA.innerHTML = '<option value="">Faltan datos</option>';
            selB.innerHTML = '<option value="">Faltan datos</option>';
            result.innerHTML = '<div class="empty-row">Se necesitan al menos 2 periodos en el rango para comparar.</div>';
            App.comparacionActual = null;
            return;
        }
        datos.forEach((d, i) => {
            const label = App.etiquetaPeriodo(d);
            selA.add(new Option(label, i));
            selB.add(new Option(label, i));
        });
        selA.selectedIndex = datos.length - 2;
        selB.selectedIndex = datos.length - 1;
        App.renderComparacion();
    };

    App.construirTablaComparacion = function (rows) {
        const makeRow = row => {
            const valA = row.a, valB = row.b;
            const diff = valB - valA;
            const pct = row.pct;
            const signo = diff > 0 ? '+' : '';
            const esDinero = row.tipo === 'money';
            const txtA = esDinero ? formatoMoneda(valA) : valA.toFixed(0);
            const txtB = esDinero ? formatoMoneda(valB) : valB.toFixed(0);
            let txtDiff = esDinero ? formatoMoneda(diff) : diff.toFixed(0);
            if (diff > 0) txtDiff = '+' + txtDiff;
            const pctTxt = pct === null ? 'nuevo' : `${signo}${pct.toFixed(1)}%`;
            const subidaMala = /Costo|Mermas/i.test(row.label);
            const clase = diff === 0 ? 'neutral' : ((diff > 0) !== subidaMala ? 'positive' : 'negative');
            return `<div class="comp-row" data-label="${App.escapeHtml(row.label)}">
                <div class="comp-name">${App.escapeHtml(row.label)}</div>
                <div class="comp-val" data-a="Periodo A">${txtA}</div>
                <div class="comp-val" data-a="Periodo B">${txtB}</div>
                <div class="comp-diff ${clase}">${txtDiff} (${pctTxt})</div>
            </div>`;
        };
        return `<div class="comp-row header">
                <div>Métrica</div>
                <div class="comp-val">Periodo A</div>
                <div class="comp-val">Periodo B</div>
                <div class="comp-diff">Diferencia</div>
            </div>` + rows.map(makeRow).join('');
    };

    App.renderComparacion = function () {
        const selA = document.getElementById('compA');
        const selB = document.getElementById('compB');
        const result = document.getElementById('resultadoComparacion');
        if (!selA || !selB || !result) return;
        const datos = App.datosComparador || [];
        const idxA = selA.value, idxB = selB.value;
        if (idxA === '' || idxB === '' || !datos[Number(idxA)] || !datos[Number(idxB)]) return;
        const a = datos[Number(idxA)], b = datos[Number(idxB)];
        const rows = A.compararTotales(a, b);
        App.comparacionActual = {
            rows,
            labelA: App.etiquetaPeriodo(a),
            labelB: App.etiquetaPeriodo(b),
            tipo: 'agrupados'
        };
        result.innerHTML = App.construirTablaComparacion(rows);
    };

    App.inicializarComparadorRangos = function () {
        const aD = document.getElementById('compADesde');
        const aH = document.getElementById('compAHasta');
        const bD = document.getElementById('compBDesde');
        const bH = document.getElementById('compBHasta');
        if (!aD || !aH || !bD || !bH) return;
        if (!aD.value || !aH.value || !bD.value || !bH.value) {
            const hoy = hoyISO();
            aD.value = restarDias(hoy, 59);
            aH.value = restarDias(hoy, 30);
            bD.value = restarDias(hoy, 29);
            bH.value = hoy;
        }
    };

    App.compararRangosLibres = function (silencioso) {
        const aD = document.getElementById('compADesde');
        const aH = document.getElementById('compAHasta');
        const bD = document.getElementById('compBDesde');
        const bH = document.getElementById('compBHasta');
        const result = document.getElementById('resultadoComparacionRangos');
        if (!aD || !aH || !bD || !bH || !result) return;
        let vA1 = aD.value, vA2 = aH.value, vB1 = bD.value, vB2 = bH.value;
        if (!vA1 || !vA2 || !vB1 || !vB2) {
            if (!silencioso) App.toast('Completa las cuatro fechas para comparar', 'warning');
            return;
        }
        if (vA1 > vA2) { const t = vA1; vA1 = vA2; vA2 = t; aD.value = vA1; aH.value = vA2; }
        if (vB1 > vB2) { const t = vB1; vB1 = vB2; vB2 = t; bD.value = vB1; bH.value = vB2; }
        const diasA = A.filtrarRango(App.todosLosDias, vA1, vA2);
        const diasB = A.filtrarRango(App.todosLosDias, vB1, vB2);
        if (!diasA.length || !diasB.length) {
            const mensaje = !diasA.length && !diasB.length
                ? 'No hay datos en ninguno de los dos rangos elegidos.'
                : `El Periodo ${diasA.length ? 'B' : 'A'} no tiene datos en esas fechas.`;
            result.innerHTML = `<div class="empty-row">${mensaje}</div>`;
            App.comparacionRangosActual = null;
            if (!silencioso) App.toast(!diasA.length && !diasB.length ? 'No hay datos en esos rangos' : 'Uno de los rangos no tiene datos', 'warning');
            return;
        }
        const rows = A.compararTotales(A.totalesRango(diasA), A.totalesRango(diasB));
        const labelA = `${formatearFechaEs(vA1)} — ${formatearFechaEs(vA2)}`;
        const labelB = `${formatearFechaEs(vB1)} — ${formatearFechaEs(vB2)}`;
        App.comparacionRangosActual = { rows, labelA, labelB, tipo: 'rangos' };
        result.innerHTML = App.construirTablaComparacion(rows);
        if (!silencioso) App.toast('Rangos comparados', 'success');
    };

    App.exportarCSV = function () {
        if (!App.ultimaTemporal.length) { App.toast('No hay datos para exportar', 'error'); return; }
        const filas = [['Periodo', 'Días', 'Unidades', 'Ventas', 'Costo', 'Ganancia', 'Mermas', 'Margen %']];
        App.ultimaTemporal.forEach(f => filas.push([
            f.label, f.dias, f.unidades.toFixed(0), f.ventas.toFixed(2), f.costo.toFixed(2),
            f.ganancia.toFixed(2), f.mermas.toFixed(2), f.margen.toFixed(1)
        ]));
        App.descargarCSV('estadisticas_' + hoyISO() + '.csv', filas);
        App.toast('CSV exportado', 'success');
    };

    App.exportarRankingCSV = function () {
        const arr = (App.ultimoAnalisis && App.ultimoAnalisis.productosVista) || [];
        if (!arr.length) { App.toast('No hay productos para exportar', 'error'); return; }
        const filas = [['ID', 'Producto', 'Unidades', 'Ventas', 'Participación %', 'Ganancia', 'Margen unitario', 'Margen %', 'Mermas unidades', 'Mermas $', 'Stock final']];
        arr.forEach(d => filas.push([
            d.id !== null && d.id !== undefined ? d.id : '', d.nombre, d.unidades.toFixed(0), d.ventas.toFixed(2), d.participacion.toFixed(1),
            d.ganancia.toFixed(2), d.margenUnitario.toFixed(2), d.margen.toFixed(1), d.mermasUnidades.toFixed(0), d.mermas.toFixed(2), d.stockFinal.toFixed(0)
        ]));
        App.descargarCSV('ranking_productos_' + hoyISO() + '.csv', filas);
        App.toast('Ranking exportado', 'success');
    };

    App.exportarComparacionActual = function () {
        const comp = App.comparacionActual;
        if (!comp) { App.toast('Primero selecciona dos periodos con datos', 'warning'); return; }
        const filas = [['Métrica', 'Periodo A (' + comp.labelA + ')', 'Periodo B (' + comp.labelB + ')', 'Diferencia', 'Diferencia %']];
        comp.rows.forEach(r => {
            const dinero = r.tipo === 'money';
            const va = Number(r.a) || 0, vb = Number(r.b) || 0;
            filas.push([
                r.label,
                dinero ? va.toFixed(2) : va.toFixed(0),
                dinero ? vb.toFixed(2) : vb.toFixed(0),
                dinero ? (vb - va).toFixed(2) : (vb - va).toFixed(0),
                r.pct === null || r.pct === undefined ? 'nuevo' : r.pct.toFixed(1)
            ]);
        });
        App.descargarCSV('comparacion_periodos_' + hoyISO() + '.csv', filas);
        App.toast('Comparación exportada', 'success');
    };

    App.exportarComparacionRangos = function () {
        const comp = App.comparacionRangosActual;
        if (!comp) { App.toast('Primero compara dos rangos de fechas', 'warning'); return; }
        const filas = [['Métrica', 'Periodo A (' + comp.labelA + ')', 'Periodo B (' + comp.labelB + ')', 'Diferencia', 'Diferencia %']];
        comp.rows.forEach(r => {
            const dinero = r.tipo === 'money';
            const va = Number(r.a) || 0, vb = Number(r.b) || 0;
            filas.push([
                r.label,
                dinero ? va.toFixed(2) : va.toFixed(0),
                dinero ? vb.toFixed(2) : vb.toFixed(0),
                dinero ? (vb - va).toFixed(2) : (vb - va).toFixed(0),
                r.pct === null || r.pct === undefined ? 'nuevo' : r.pct.toFixed(1)
            ]);
        });
        App.descargarCSV('comparacion_rangos_' + hoyISO() + '.csv', filas);
        App.toast('Comparación de rangos exportada', 'success');
    };

    App.exportarGraficoPNG = function () {
        const canvas = document.getElementById('chartTemporal');
        if (!canvas || !App.ultimaTemporal.length) { App.toast('No hay gráfico para exportar', 'warning'); return; }
        const ok = G.exportarPNG(canvas, 'estadisticas_' + hoyISO() + '.png');
        App.toast(ok ? 'Gráfico PNG exportado' : 'No se pudo exportar el gráfico', ok ? 'success' : 'error');
    };
})();

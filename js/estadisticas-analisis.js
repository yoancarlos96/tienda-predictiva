(function () {
    'use strict';
    const App = window.EstadisticasApp;
    const { G, Core } = App;
    const { formatoMoneda, formatearFechaEs } = Core;
    const colorTema = (nombre, respaldo) => window.TemaApp ? window.TemaApp.token(nombre, respaldo) : respaldo;

    const ETIQUETA_NIVEL = { critico: 'Crítica', alto: 'Alta', medio: 'Media', info: 'Info' };

    function claseRiesgo(riesgo) {
        if (riesgo === 'Quiebre pronto' || riesgo === 'Sin stock') return 'risk-quiebre';
        if (riesgo === 'Cobertura baja') return 'risk-baja';
        if (riesgo === 'Sobrestock') return 'risk-sobre';
        if (riesgo === 'Normal') return 'risk-normal';
        return 'risk-sinventa';
    }

    App.renderAlertasPanel = function (ctx) {
        const alertas = ctx.alertas.alertas;
        const lista = document.getElementById('listaAlertas');
        const sugerencias = document.getElementById('listaSugerencias');
        const criticas = alertas.filter(a => a.nivel === 'critico').length;
        const altas = alertas.filter(a => a.nivel === 'alto').length;
        const medias = alertas.filter(a => a.nivel === 'medio').length;
        App.texto('resumenAlertas', `${alertas.length} alerta(s): ${criticas} crítica(s), ${altas} alta(s), ${medias} media(s).`);
        if (lista) {
            lista.innerHTML = alertas.length
                ? alertas.map(a => `<li class="alert-item nivel-${App.escapeHtml(a.nivel)}">
                    <div class="alert-head">
                        <span class="alert-title">${App.escapeHtml(a.titulo)}</span>
                        <span class="alert-tag">${App.escapeHtml(ETIQUETA_NIVEL[a.nivel] || a.nivel)}</span>
                    </div>
                    <div class="alert-detail">${App.escapeHtml(a.detalle)}</div>
                </li>`).join('')
                : '<li class="alert-item nivel-info"><div class="alert-title">Sin alertas detectadas</div><div class="alert-detail">No se encontraron problemas en el periodo con los criterios actuales.</div></li>';
        }
        if (sugerencias) {
            sugerencias.innerHTML = ctx.alertas.sugerencias.length
                ? ctx.alertas.sugerencias.map(s => `<li>${App.escapeHtml(s)}</li>`).join('')
                : '<li>Sin sugerencias: no se detectaron aspectos por mejorar con los datos disponibles.</li>';
        }
    };

    App.dibujarGraficaSemanal = function (ctx) {
        const canvas = document.getElementById('chartSemanal');
        if (!canvas) return;
        const sem = ctx.semanal;
        if (!sem || sem.totalVentas <= 0) {
            G.dibujarBarrasHorizontales(canvas, { items: [], mensajeVacio: 'Sin ventas para analizar por día de la semana', alturaMinima: 200 });
            return;
        }
        const mejorProm = sem.mejor ? sem.mejor.promedio : null;
        const peorProm = sem.peor ? sem.peor.promedio : null;
        const destacar = sem.mejor && sem.peor && sem.mejor.indice !== sem.peor.indice;
        const items = sem.dias.map(d => {
            let color = colorTema('--chart-blue', '#3498db');
            if (d.dias === 0) color = colorTema('--chart-gray-2', '#b0bec5');
            else if (destacar && d.indice === sem.mejor.indice) color = colorTema('--chart-green', '#27ae60');
            else if (destacar && d.indice === sem.peor.indice) color = colorTema('--chart-red', '#e74c3c');
            return {
                label: d.nombre, value: d.promedio, color,
                extra: [
                    `Días con registro: ${d.dias} · Ventas totales: ${formatoMoneda(d.ventas)}`,
                    `Participación en ventas: ${d.participacion.toFixed(1)}% · Ganancia: ${formatoMoneda(d.ganancia)}`
                ]
            };
        });
        G.dibujarBarrasHorizontales(canvas, {
            items, formato: v => formatoMoneda(v), alturaMinima: 200,
            ariaLabel: 'Ventas promedio por día de la semana: ' + items.map(it => `${it.label} ${formatoMoneda(it.value)}`).join('; ')
        });
    };

    App.dibujarGraficaMermas = function (ctx) {
        const canvas = document.getElementById('chartMermasProductos');
        if (!canvas) return;
        const conMermas = ctx.productos.filter(p => p.mermas > 0).sort((a, b) => b.mermas - a.mermas).slice(0, 8);
        if (!conMermas.length) {
            G.dibujarBarrasHorizontales(canvas, { items: [], mensajeVacio: 'Sin mermas registradas en el periodo', alturaMinima: 200 });
            return;
        }
        const items = conMermas.map(p => ({
            label: p.nombre, value: p.mermas, color: colorTema('--chart-red', '#e74c3c'),
            extra: [
                `Mermas: ${p.mermasUnidades.toFixed(0)} u · ${p.ratioMerma.toFixed(1)}% de sus ventas`,
                `Costo estimado de la pérdida: ${formatoMoneda(p.mermasCosto)}`
            ]
        }));
        G.dibujarBarrasHorizontales(canvas, {
            items, color: colorTema('--chart-red', '#e74c3c'), formato: v => formatoMoneda(v), alturaMinima: 200,
            ariaLabel: 'Mermas por producto en dinero: ' + items.map(it => `${it.label} ${formatoMoneda(it.value)}`).join('; ')
        });
    };

    App.renderAvanzado = function (ctx) {
        const abc = ctx.abc;
        App.texto('resumenABC', abc.resumen + (abc.items.length > 8 ? ' Desplázate dentro de la tabla para ver todos los productos.' : ''));
        const tbodyABC = document.querySelector('#tablaABC tbody');
        if (tbodyABC) {
            tbodyABC.innerHTML = abc.items.length
                ? abc.items.map(it => {
                    const clase = it.clase === 'A' ? 'tag-a' : it.clase === 'B' ? 'tag-b' : 'tag-c';
                    return `<tr>
                        <td>${App.escapeHtml(it.nombre)}</td>
                        <td>${formatoMoneda(it.ventas)}</td>
                        <td>${it.pctVentas.toFixed(1)}%</td>
                        <td>${it.acumVentasPct.toFixed(1)}%</td>
                        <td><span class="tag ${clase}">${it.clase}</span></td>
                    </tr>`;
                }).join('')
                : '<tr><td colspan="5" class="empty-row">Sin productos en el rango</td></tr>';
        }

        const sem = ctx.semanal;
        App.texto('resumenSemanal', sem.resumen);
        const tbodySem = document.querySelector('#tablaSemanal tbody');
        if (tbodySem) {
            tbodySem.innerHTML = sem.dias.map(d => `<tr class="${d.dias === 0 ? 'cell-muted' : ''}">
                <td>${App.escapeHtml(d.nombre)}</td>
                <td>${d.dias}</td>
                <td>${d.unidades.toFixed(0)}</td>
                <td>${formatoMoneda(d.ventas)}</td>
                <td>${formatoMoneda(d.ganancia)}</td>
                <td>${formatoMoneda(d.promedio)}</td>
            </tr>`).join('');
        }
        App.dibujarGraficaSemanal(ctx);

        const cob = ctx.cobertura;
        App.texto('resumenCobertura', cob.resumen + (cob.items.length > 8 ? ' Desplázate dentro de la tabla para ver el resto.' : ''));
        const tbodyCob = document.querySelector('#tablaCobertura tbody');
        if (tbodyCob) {
            const almacenActivo = !!(ctx.almacen && ctx.almacen.activo);
            tbodyCob.innerHTML = cob.items.length
                ? cob.items.map(it => {
                    let stockTxt = `${it.stockFinal.toFixed(0)} u`;
                    if (it.soloAlmacen) stockTxt = `0 u <span class="muted-small">(${(it.stockAlmacen || 0).toFixed(0)} u en almacén)</span>`;
                    else if (almacenActivo && it.stockAlmacen > 0) stockTxt = `${it.stockFinal.toFixed(0)} u <span class="muted-small">(+${it.stockAlmacen.toFixed(0)} en almacén)</span>`;
                    const nombreTxt = App.escapeHtml(it.nombre) + (it.soloAlmacen ? ' <span class="muted-small">· solo almacén</span>' : '');
                    return `<tr>
                    <td>${nombreTxt}</td>
                    <td>${stockTxt}</td>
                    <td>${it.ventaDiaria.toFixed(2)} u/día</td>
                    <td>${it.cobertura === null ? '—' : it.cobertura.toFixed(1) + ' días'}</td>
                    <td><span class="tag ${claseRiesgo(it.riesgo)}">${App.escapeHtml(it.riesgo)}</span></td>
                </tr>`;
                }).join('')
                : '<tr><td colspan="5" class="empty-row">Sin productos en el rango</td></tr>';
        }

        const ano = ctx.anomalias;
        App.texto('resumenAnomalias', ano.resumen + (ano.items.length > 4 ? ' Desplázate dentro de la tabla para ver todas las anomalías.' : ''));
        const tbodyAno = document.querySelector('#tablaAnomalias tbody');
        if (tbodyAno) {
            tbodyAno.innerHTML = ano.items.length
                ? ano.items.map(it => {
                    const z = (it.z >= 0 ? '+' : '') + it.z.toFixed(2);
                    const clase = it.nivel === 'Fuerte' ? 'tag-fuerte' : 'tag-moderado';
                    const color = it.z >= 0 ? 'cell-warn' : 'cell-bad';
                    return `<tr>
                        <td>${App.escapeHtml(formatearFechaEs(it.fecha))}</td>
                        <td>${formatoMoneda(it.ventas)}</td>
                        <td>${formatoMoneda(it.media)}</td>
                        <td class="${color}">${z}</td>
                        <td><span class="tag ${clase}">${App.escapeHtml(it.tipo)} (${App.escapeHtml(it.nivel)})</span></td>
                    </tr>`;
                }).join('')
                : `<tr><td colspan="5" class="empty-row">${App.escapeHtml(ano.resumen)}</td></tr>`;
        }

        const p = ctx.proyeccion;
        const box = document.getElementById('proyeccionCierre');
        if (box) {
            box.replaceChildren();
            if (p.metodo === 'Sin datos') {
                const vacio = document.createElement('div');
                vacio.className = 'projection-main';
                vacio.textContent = 'Sin datos del mes';
                box.appendChild(vacio);
                const subVacio = document.createElement('div');
                subVacio.className = 'projection-sub';
                subVacio.textContent = p.resumen;
                box.appendChild(subVacio);
            } else {
                const main = document.createElement('div');
                main.className = 'projection-main';
                main.textContent = formatoMoneda(p.recomendada);
                box.appendChild(main);

                const sub = document.createElement('div');
                sub.className = 'projection-sub';
                sub.textContent = `Cierre estimado de ${p.mesNombre} por ${p.metodo.toLowerCase()}. Ventas registradas al día ${p.diaActual} de ${p.diasDelMes}: ${formatoMoneda(p.ventasActuales)}.`;
                box.appendChild(sub);

                const grid = document.createElement('div');
                grid.className = 'projection-grid';
                const metricas = [
                    ['Ventas del mes', formatoMoneda(p.ventasActuales)],
                    ['Promedio diario', formatoMoneda(p.promedio)],
                    ['Días restantes', String(p.diasRestantes)]
                ];
                metricas.forEach(([label, valor]) => {
                    const m = document.createElement('div');
                    m.className = 'projection-metric';
                    const s = document.createElement('span');
                    s.textContent = label;
                    const strong = document.createElement('strong');
                    strong.textContent = valor;
                    m.appendChild(s);
                    m.appendChild(strong);
                    grid.appendChild(m);
                });
                box.appendChild(grid);

                const progress = document.createElement('progress');
                progress.className = 'projection-progress';
                progress.max = p.diasDelMes;
                progress.value = p.diaActual;
                progress.setAttribute('aria-label', `Avance del mes: día ${p.diaActual} de ${p.diasDelMes}`);
                box.appendChild(progress);

                const detalle = document.createElement('div');
                detalle.className = 'projection-sub';
                detalle.textContent = `Escenario por promedio diario: ${formatoMoneda(p.proyeccionPromedio)} · Escenario por tendencia lineal: ${formatoMoneda(Math.max(0, p.proyeccionTendencia))} · Pendiente diaria estimada: ${p.pendiente >= 0 ? '+' : ''}${formatoMoneda(p.pendiente)}. La proyección usa todo el mes en curso, sin importar el filtro de rango.`;
                box.appendChild(detalle);
            }
        }

        const conMermas = ctx.productos.filter(x => x.mermas > 0);
        const totalMermas = conMermas.reduce((s, x) => s + x.mermas, 0);
        App.texto('resumenMermasProductos', totalMermas > 0
            ? `Total: ${formatoMoneda(totalMermas)} en ${conMermas.length} producto(s); se muestran los 8 con mayor pérdida.`
            : 'Sin mermas registradas en el periodo.');
        App.dibujarGraficaMermas(ctx);
    };

    App.dibujarTodasLasGraficas = function () {
        const ctx = App.ultimoAnalisis;
        if (!ctx) return;
        App.dibujarGraficaTemporal(ctx);
        App.dibujarGraficaTop(ctx);
        App.dibujarGraficaSemanal(ctx);
        App.dibujarGraficaMermas(ctx);
        if (App.productoModalActual) App.dibujarGraficaDetalle();
    };
})();

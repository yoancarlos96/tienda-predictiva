(function () {
    'use strict';
    const colorTema = (nombre, respaldo) => window.TemaApp ? window.TemaApp.token(nombre, respaldo) : respaldo;

    function limpiarEventos(canvas) {
        if (canvas && Array.isArray(canvas._graficoCleanup)) {
            canvas._graficoCleanup.forEach(fn => { try { fn(); } catch (e) { } });
        }
        if (canvas) canvas._graficoCleanup = [];
    }

    function agregarEvento(canvas, tipo, fn, opciones) {
        canvas.addEventListener(tipo, fn, opciones);
        if (!canvas._graficoCleanup) canvas._graficoCleanup = [];
        canvas._graficoCleanup.push(() => canvas.removeEventListener(tipo, fn, opciones));
    }

    function prepararCanvas(canvas, alturaMinima) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.parentElement.getBoundingClientRect();
        const ancho = Math.max(300, Math.floor(rect.width || 600));
        const alto = Math.max(alturaMinima || 220, Math.floor(rect.height || 250));
        canvas.style.width = ancho + 'px';
        canvas.style.height = alto + 'px';
        canvas.width = Math.round(ancho * dpr);
        canvas.height = Math.round(alto * dpr);
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, ancho, alto);
        return { ctx, W: ancho, H: alto };
    }

    function obtenerTooltip(canvas) {
        const contenedor = canvas.parentElement;
        let tooltip = contenedor.querySelector('.chart-tooltip');
        if (!tooltip) {
            tooltip = document.createElement('div');
            tooltip.className = 'chart-tooltip';
            tooltip.setAttribute('role', 'status');
            contenedor.appendChild(tooltip);
        }
        return tooltip;
    }

    function pintarTooltip(tooltip, titulo, lineas) {
        tooltip.replaceChildren();
        const cab = document.createElement('div');
        cab.className = 'tooltip-title';
        cab.textContent = titulo;
        tooltip.appendChild(cab);
        (lineas || []).forEach(linea => {
            const d = document.createElement('div');
            d.textContent = linea;
            tooltip.appendChild(d);
        });
    }

    function posicionarTooltip(tooltip, W, H, x, y) {
        const ancho = tooltip.offsetWidth || 190;
        const alto = tooltip.offsetHeight || 90;
        let left = x - ancho / 2;
        let top = y - alto - 12;
        if (left < 4) left = 4;
        if (left + ancho > W - 4) left = W - ancho - 4;
        if (top < 4) top = y + 18;
        if (top + alto > H - 4) top = Math.max(4, H - alto - 4);
        tooltip.style.left = left + 'px';
        tooltip.style.top = top + 'px';
        tooltip.style.display = 'block';
    }

    function formatoEje(v) {
        const abs = Math.abs(v);
        if (abs >= 1000000) return (v / 1000000).toFixed(1) + 'M';
        if (abs >= 1000) return (v / 1000).toFixed(abs >= 10000 ? 0 : 1) + 'k';
        if (abs > 0 && abs < 1) return v.toFixed(2);
        return Number(v.toFixed(0)).toString();
    }

    function formatoCompacto(v, esPorcentaje) {
        if (esPorcentaje) return v.toFixed(1) + '%';
        return '$' + formatoEje(v);
    }

    function dibujarLeyenda(el, series) {
        if (!el) return;
        el.replaceChildren();
        if (!series || series.length <= 1) { el.hidden = true; return; }
        el.hidden = false;
        series.forEach(s => {
            const item = document.createElement('span');
            item.className = 'legend-item';
            const sw = document.createElement('i');
            let clase = 'legend-swatch';
            if (s.type === 'bar') clase += ' bar';
            else if (s.dashed) clase += ' dashed';
            else clase += ' line';
            sw.className = clase;
            sw.style.backgroundColor = s.color;
            item.appendChild(sw);
            const txt = document.createElement('span');
            txt.textContent = s.name;
            item.appendChild(txt);
            el.appendChild(item);
        });
    }

    function dibujarTemporal(canvas, opciones) {
        if (!canvas) return;
        const opt = opciones || {};
        const labels = opt.labels || [];
        const series = (opt.series || []).filter(s => s && Array.isArray(s.values));
        const detalles = typeof opt.detalles === 'function' ? opt.detalles : (i => (opt.detalles && opt.detalles[i]) || []);
        const formato = opt.formato || (v => '$' + Number(v || 0).toFixed(2));
        const porc = !!opt.porcentaje;
        limpiarEventos(canvas);
        const { ctx, W, H } = prepararCanvas(canvas, opt.alturaMinima || 240);
        const tooltip = obtenerTooltip(canvas);
        tooltip.style.display = 'none';
        dibujarLeyenda(opt.legendEl, series);

        const tieneDatos = labels.length > 0 && series.some(s => s.values.some(v => v !== null && v !== undefined));
        if (!tieneDatos) {
            ctx.fillStyle = colorTema('--chart-empty', '#95a5a6');
            ctx.font = '14px Segoe UI, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(opt.mensajeVacio || 'Sin datos para graficar', W / 2, H / 2);
            if (opt.ariaLabel !== undefined) canvas.setAttribute('aria-label', opt.ariaLabel || (opt.mensajeVacio || 'Sin datos para graficar'));
            return;
        }

        const pad = { top: 24, right: 18, bottom: 54, left: 66 };
        const chartW = Math.max(40, W - pad.left - pad.right);
        const chartH = Math.max(40, H - pad.top - pad.bottom);
        let maxVal = 0;
        let minVal = 0;
        series.forEach(s => s.values.forEach(v => {
            if (v === null || v === undefined || !Number.isFinite(v)) return;
            if (v > maxVal) maxVal = v;
            if (v < minVal) minVal = v;
        }));
        if (maxVal === 0 && minVal === 0) maxVal = 1;
        if (maxVal > 0) maxVal *= 1.08;
        if (minVal < 0) minVal *= 1.08;
        const rango = maxVal - minVal || 1;
        const yDe = v => pad.top + ((maxVal - v) / rango) * chartH;
        const yCero = yDe(0);

        ctx.strokeStyle = colorTema('--chart-grid', '#e1e8ed');
        ctx.lineWidth = 1;
        ctx.fillStyle = colorTema('--chart-label', '#7f8c8d');
        ctx.font = '11px Segoe UI, Arial, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const pasos = 4;
        for (let i = 0; i <= pasos; i++) {
            const val = minVal + (rango / pasos) * i;
            const y = yDe(val);
            ctx.beginPath();
            ctx.moveTo(pad.left, y);
            ctx.lineTo(W - pad.right, y);
            ctx.stroke();
            ctx.fillText(opt.formatoEje ? opt.formatoEje(val) : formatoEje(val), pad.left - 8, y);
        }
        if (minVal < 0 && maxVal > 0) {
            ctx.strokeStyle = colorTema('--chart-axis', '#b0bec5');
            ctx.beginPath();
            ctx.moveTo(pad.left, yCero);
            ctx.lineTo(W - pad.right, yCero);
            ctx.stroke();
        }

        const n = labels.length;
        const slot = chartW / n;
        const barSeries = series.filter(s => s.type === 'bar');
        const lineSeries = series.filter(s => s.type !== 'bar');
        const gap = n > 25 ? 2 : n > 15 ? 4 : 8;
        const anchoGrupo = Math.max(4, slot - gap);
        const anchoBarra = Math.max(2, anchoGrupo / Math.max(1, barSeries.length));

        const coloresPorIndice = opt.coloresPorIndice || null;
        barSeries.forEach((s, sIdx) => {
            s.values.forEach((v, i) => {
                if (v === null || v === undefined || !Number.isFinite(v)) return;
                const x = pad.left + i * slot + (slot - anchoGrupo) / 2 + sIdx * anchoBarra;
                const yVal = yDe(v);
                const y = v >= 0 ? yVal : yCero;
                const h = Math.max(0, Math.abs(yCero - yVal));
                if (h < 0.5) return;
                let color = s.color;
                if (sIdx === 0 && coloresPorIndice && coloresPorIndice[i]) color = coloresPorIndice[i];
                ctx.globalAlpha = s.opacity !== undefined ? s.opacity : 1;
                ctx.fillStyle = color;
                ctx.fillRect(x, y, Math.max(1, anchoBarra - 0.5), h);
                ctx.globalAlpha = 1;
                if (barSeries.length === 1 && anchoBarra >= 42 && h > 20) {
                    ctx.fillStyle = colorTema('--chart-text', '#ffffff');
                    ctx.font = 'bold 10px Segoe UI, Arial, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.textBaseline = v >= 0 ? 'top' : 'bottom';
                    ctx.fillText(formatoCompacto(v, porc), x + anchoBarra / 2, v >= 0 ? y + 4 : y + h - 4);
                }
            });
        });

        lineSeries.forEach(s => {
            ctx.save();
            ctx.strokeStyle = s.color;
            ctx.lineWidth = s.width || 2;
            ctx.setLineDash(s.dashed ? [6, 4] : []);
            let abierto = false;
            ctx.beginPath();
            s.values.forEach((v, i) => {
                if (v === null || v === undefined || !Number.isFinite(v)) { abierto = false; return; }
                const x = pad.left + i * slot + slot / 2;
                const y = yDe(v);
                if (!abierto) { ctx.moveTo(x, y); abierto = true; }
                else ctx.lineTo(x, y);
            });
            ctx.stroke();
            ctx.setLineDash([]);
            if (n <= 40) {
                s.values.forEach((v, i) => {
                    if (v === null || v === undefined || !Number.isFinite(v)) return;
                    const x = pad.left + i * slot + slot / 2;
                    const y = yDe(v);
                    ctx.fillStyle = s.color;
                    ctx.beginPath();
                    ctx.arc(x, y, sIdxRadius(s) || 2.5, 0, Math.PI * 2);
                    ctx.fill();
                });
            }
            ctx.restore();
        });

        if (opt.destacar && series.length) {
            const principal = barSeries[0] || lineSeries[0];
            [opt.destacar.mejor, opt.destacar.peor].forEach((idx, k) => {
                if (idx === undefined || idx === null || idx < 0 || idx >= n) return;
                const v = principal.values[idx];
                if (v === null || v === undefined) return;
                const x = pad.left + idx * slot + slot / 2;
                const y = yDe(v);
                ctx.beginPath();
                ctx.arc(x, y, k === 0 ? 5 : 4, 0, Math.PI * 2);
                ctx.fillStyle = k === 0 ? colorTema('--chart-green', '#27ae60') : colorTema('--chart-red', '#e74c3c');
                ctx.fill();
                ctx.strokeStyle = colorTema('--chart-text', '#ffffff');
                ctx.lineWidth = 1.5;
                ctx.stroke();
            });
        }

        const maxEtiquetas = Math.max(2, Math.floor(chartW / 62));
        const pasoEtiqueta = n <= maxEtiquetas ? 1 : Math.ceil(n / maxEtiquetas);
        ctx.fillStyle = colorTema('--chart-label', '#7f8c8d');
        ctx.font = '11px Segoe UI, Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        labels.forEach((label, i) => {
            if (i % pasoEtiqueta !== 0 && i !== n - 1) return;
            const x = pad.left + i * slot + slot / 2;
            ctx.save();
            ctx.translate(x, pad.top + chartH + 7);
            if (n > 10) {
                ctx.rotate(-Math.PI / 4);
                ctx.textAlign = 'right';
                ctx.textBaseline = 'middle';
            } else {
                ctx.textAlign = 'center';
                ctx.textBaseline = 'top';
            }
            ctx.fillText(String(label), 0, 0);
            ctx.restore();
        });

        let indiceActivo = -1;
        function mostrar(i, x, y) {
            if (i < 0 || i >= n) { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            indiceActivo = i;
            pintarTooltip(tooltip, labels[i], detalles(i));
            posicionarTooltip(tooltip, W, H, x, y);
        }
        function mostrarPorIndice(i) {
            const x = pad.left + i * slot + slot / 2;
            const principal = barSeries[0] || lineSeries[0];
            const v = principal ? principal.values[i] : null;
            const y = (v === null || v === undefined) ? pad.top + chartH / 2 : yDe(v);
            mostrar(i, x, Math.max(pad.top + 20, y));
        }
        function indiceDesdeEvento(event) {
            const r = canvas.getBoundingClientRect();
            const x = event.clientX - r.left;
            const y = event.clientY - r.top;
            if (x < pad.left || x > W - pad.right || y < pad.top - 6 || y > pad.top + chartH + 10) return -1;
            return Math.max(0, Math.min(n - 1, Math.floor((x - pad.left) / slot)));
        }

        agregarEvento(canvas, 'mousemove', event => {
            const i = indiceDesdeEvento(event);
            if (i < 0) { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            const r = canvas.getBoundingClientRect();
            mostrar(i, event.clientX - r.left, event.clientY - r.top);
        });
        agregarEvento(canvas, 'mouseleave', () => { tooltip.style.display = 'none'; indiceActivo = -1; });
        agregarEvento(canvas, 'keydown', event => {
            if (!['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Escape'].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'Escape') { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            if (event.key === 'Home') indiceActivo = 0;
            else if (event.key === 'End') indiceActivo = n - 1;
            else if (event.key === 'ArrowRight') indiceActivo = indiceActivo < 0 ? 0 : Math.min(n - 1, indiceActivo + 1);
            else if (event.key === 'ArrowLeft') indiceActivo = indiceActivo < 0 ? n - 1 : Math.max(0, indiceActivo - 1);
            mostrarPorIndice(indiceActivo);
        });
        agregarEvento(canvas, 'blur', () => { tooltip.style.display = 'none'; });

        const etiqueta = opt.ariaLabel || `Gráfico con ${n} punto(s) de datos`;
        canvas.setAttribute('aria-label', etiqueta);
        canvas._graficoEstado = { tipo: 'temporal', labels, series, total: n };
    }

    function sIdxRadius(s) {
        return s.radius || 2.5;
    }

    function dibujarBarrasHorizontales(canvas, opciones) {
        if (!canvas) return;
        const opt = opciones || {};
        const items = (opt.items || []).filter(it => it && Number.isFinite(Number(it.value)));
        const formato = opt.formato || (v => Number(v || 0).toFixed(2));
        limpiarEventos(canvas);
        const { ctx, W, H } = prepararCanvas(canvas, opt.alturaMinima || 220);
        const tooltip = obtenerTooltip(canvas);
        tooltip.style.display = 'none';

        if (!items.length) {
            ctx.fillStyle = colorTema('--chart-empty', '#95a5a6');
            ctx.font = '14px Segoe UI, Arial, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(opt.mensajeVacio || 'Sin datos para graficar', W / 2, H / 2);
            canvas.setAttribute('aria-label', opt.mensajeVacio || 'Sin datos para graficar');
            return;
        }

        let maxEtiqueta = 8;
        items.forEach(it => { maxEtiqueta = Math.max(maxEtiqueta, String(it.label || '').length); });
        const padLeft = Math.min(210, Math.max(90, maxEtiqueta * 7 + 12));
        const pad = { top: 14, right: 74, bottom: 14, left: padLeft };
        const chartW = Math.max(40, W - pad.left - pad.right);
        const chartH = Math.max(30, H - pad.top - pad.bottom);
        const maxVal = Math.max(1, ...items.map(it => Math.max(0, Number(it.value) || 0)));
        const n = items.length;
        const rowH = chartH / n;
        const barH = Math.max(8, Math.min(24, rowH * 0.62));
        const filas = [];

        items.forEach((it, i) => {
            const yCentro = pad.top + rowH * i + rowH / 2;
            const y = yCentro - barH / 2;
            const valor = Math.max(0, Number(it.value) || 0);
            const ancho = maxVal > 0 ? (valor / maxVal) * chartW : 0;
            const color = it.color || opt.color || colorTema('--chart-blue', '#3498db');
            ctx.fillStyle = colorTema('--chart-track', '#f1f5f9');
            ctx.fillRect(pad.left, y, chartW, barH);
            ctx.fillStyle = color;
            ctx.fillRect(pad.left, y, Math.max(1, ancho), barH);
            ctx.fillStyle = colorTema('--chart-strong', '#334155');
            ctx.font = '12px Segoe UI, Arial, sans-serif';
            ctx.textAlign = 'right';
            ctx.textBaseline = 'middle';
            let etiqueta = String(it.label || '');
            if (etiqueta.length > 24) etiqueta = etiqueta.slice(0, 22) + '…';
            ctx.fillText(etiqueta, pad.left - 8, yCentro);
            ctx.fillStyle = colorTema('--chart-strong-2', '#2c3e50');
            ctx.font = 'bold 12px Segoe UI, Arial, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(formato(valor), pad.left + ancho + 6, yCentro);
            filas.push({ x: pad.left, y: pad.top + rowH * i, width: chartW, height: rowH, item: it, indice: i });
        });

        let indiceActivo = -1;
        function mostrar(i, x, y) {
            if (i < 0 || i >= items.length) { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            indiceActivo = i;
            const it = items[i];
            const lineas = [formato(Number(it.value) || 0)];
            if (Array.isArray(it.extra)) it.extra.forEach(l => lineas.push(String(l)));
            else if (it.extra) lineas.push(String(it.extra));
            pintarTooltip(tooltip, String(it.label || ''), lineas);
            posicionarTooltip(tooltip, W, H, x, y);
        }
        function mostrarPorIndice(i) {
            const f = filas[i];
            mostrar(i, f.x + Math.min(f.width * 0.7, Math.max(20, f.width)), f.y + f.height / 2);
        }

        agregarEvento(canvas, 'mousemove', event => {
            const r = canvas.getBoundingClientRect();
            const x = event.clientX - r.left;
            const y = event.clientY - r.top;
            const fila = filas.find(f => x >= pad.left - padLeft && x <= W - 4 && y >= f.y && y <= f.y + f.height);
            if (!fila) { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            mostrar(fila.indice, x, y);
        });
        agregarEvento(canvas, 'mouseleave', () => { tooltip.style.display = 'none'; indiceActivo = -1; });
        agregarEvento(canvas, 'keydown', event => {
            if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'Escape'].includes(event.key)) return;
            event.preventDefault();
            if (event.key === 'Escape') { tooltip.style.display = 'none'; indiceActivo = -1; return; }
            if (event.key === 'Home') indiceActivo = 0;
            else if (event.key === 'End') indiceActivo = items.length - 1;
            else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') indiceActivo = indiceActivo < 0 ? 0 : Math.min(items.length - 1, indiceActivo + 1);
            else indiceActivo = indiceActivo < 0 ? items.length - 1 : Math.max(0, indiceActivo - 1);
            mostrarPorIndice(indiceActivo);
        });
        agregarEvento(canvas, 'blur', () => { tooltip.style.display = 'none'; });

        canvas.setAttribute('aria-label', opt.ariaLabel || `Gráfico de barras horizontales: ${items.map(it => it.label + ' ' + formato(it.value)).join('; ')}`);
        canvas._graficoEstado = { tipo: 'horizontal', items };
    }

    function exportarPNG(canvas, nombreArchivo) {
        if (!canvas) return false;
        const origen = document.createElement('canvas');
        origen.width = canvas.width;
        origen.height = canvas.height;
        const ctx = origen.getContext('2d');
        ctx.fillStyle = colorTema('--chart-export-bg', '#ffffff');
        ctx.fillRect(0, 0, origen.width, origen.height);
        ctx.drawImage(canvas, 0, 0);
        const descargar = url => {
            const a = document.createElement('a');
            a.href = url;
            a.download = nombreArchivo || 'grafico.png';
            document.body.appendChild(a);
            a.click();
            a.remove();
        };
        if (origen.toBlob) {
            origen.toBlob(blob => {
                if (!blob) return;
                const url = URL.createObjectURL(blob);
                descargar(url);
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            }, 'image/png');
        } else {
            descargar(origen.toDataURL('image/png'));
        }
        return true;
    }

    window.GraficosEstadisticas = {
        dibujarTemporal, dibujarBarrasHorizontales, exportarPNG, formatoEje
    };
})();

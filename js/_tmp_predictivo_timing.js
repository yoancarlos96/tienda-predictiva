(() => {
    'use strict';
    const Core = window.AlmacenCore;
    const el = id => document.getElementById(id);
    const avg = a => a.reduce((s, v) => s + v, 0) / Math.max(a.length, 1);
    const colorTema = (nombre, respaldo) => window.TemaApp ? window.TemaApp.token(nombre, respaldo) : respaldo;
    const HISTORY_KEY = 'tienda_predictivo_modelos_v1';
    const HISTORY_MAX = 20;
    let ultimaRecomendacion = [];
    let ultimoAnalisis = null;
    let ultimoGrafico = null;
    const ANALISIS_DB = 'tiendaPredictivaDB';
    const ANALISIS_STORE = 'analisis';
    const ANALISIS_KEY = 'ultimo';

    function abrirAnalisisDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(ANALISIS_DB, 1);
            req.onupgradeneeded = e => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(ANALISIS_STORE)) db.createObjectStore(ANALISIS_STORE, { keyPath: 'id' });
            };
            req.onsuccess = e => resolve(e.target.result);
            req.onerror = e => reject(e.target.error);
        });
    }

    function fmtPct(v) { return (Number(v) || 0).toFixed(2) + '%'; }

    function generarResumen(a) {
        const box = el('resumenClaro');
        if (!box) return;
        box.replaceChildren();
        if (!a) {
            box.textContent = 'Entrena o carga un análisis para ver sugerencias claras sobre ventas, errores, anomalías y compras.';
            return;
        }
        const cards = [];

        const pred = a.prediccion || {};
        const resumen = a.resumen || {};
        const compra = Array.isArray(a.recomendaciones) ? a.recomendaciones : [];
        const anom = Array.isArray(a.anomalias) ? a.anomalias : [];
        const pron = Array.isArray(a.pronostico) ? a.pronostico : [];
        const urgentes = compra.filter(r => r.accion === 'Comprar urgente');
        const comprar = compra.filter(r => r.accion === 'Comprar');
        const vigilar = compra.filter(r => r.accion === 'Vigilar');
        const noComprar = compra.filter(r => r.accion === 'No comprar');
        const anomMalas = anom.filter(r => String(r.estado).includes('Caída') || String(r.estado).includes('Pico'));
        const ultimos7 = (a.series || []).slice(-7);
        const total7 = ultimos7.reduce((s, x) => s + (Number(x.amount) || 0), 0);
        const totalPrev7 = (a.series || []).slice(-14, -7).reduce((s, x) => s + (Number(x.amount) || 0), 0);
        const delta7 = totalPrev7 > 0 ? ((total7 - totalPrev7) / totalPrev7) * 100 : null;

        const c1 = document.createElement('div'); c1.className = 'summary-card';
        c1.innerHTML = '<h3>Resumen rápido</h3>';
        const p1 = document.createElement('p');
        p1.textContent = 'Modelo ganador: ' + (pred.ganador || 'N/D') + '. Venta estimada del próximo registro: ' + Core.formatoMoneda(pred.next || 0) + '.';
        c1.appendChild(p1);
        const p2 = document.createElement('p');
        p2.textContent = 'Error medido en prueba: RMSE ' + (pred.rmseTest || 'N/D') + ', MAE ' + (pred.maeTest || 'N/D') + ', MAPE ' + (pred.mapeTest || 'N/D') + '.';
        c1.appendChild(p2);
        const p3 = document.createElement('p');
        if (delta7 === null) p3.textContent = 'Últimos 7 registros: ventas totales ' + Core.formatoMoneda(total7) + ' (no hay 7 registros previos para comparar).';
        else p3.textContent = 'Últimos 7 registros: ' + Core.formatoMoneda(total7) + ' vs 7 anteriores: ' + Core.formatoMoneda(totalPrev7) + ' (' + (delta7 > 0 ? '+' : '') + delta7.toFixed(1) + '%).';
        c1.appendChild(p3);
        box.appendChild(c1);

        const c2 = document.createElement('div'); c2.className = 'summary-card';
        c2.innerHTML = '<h3>Qué hacer ahora (compras)</h3>';
        const ul2 = document.createElement('ul');
        const addLi = (ul, text) => { const li = document.createElement('li'); li.textContent = text; ul.appendChild(li); };
        if (urgentes.length) addLi(ul2, 'Urgente: reponer ' + urgentes.slice(0, 5).map(r => r.name + ' (' + r.compraSugerida + ' uds)').join(', ') + '.');
        if (comprar.length) addLi(ul2, 'Comprar pronto: ' + comprar.slice(0, 5).map(r => r.name + ' (' + r.compraSugerida + ' uds)').join(', ') + '.');
        if (vigilar.length) addLi(ul2, 'Vigilar: ' + vigilar.slice(0, 5).map(r => r.name).join(', ') + ' (cobertura justa o sin movimiento claro).');
        if (noComprar.length) addLi(ul2, 'No comprar por margen: ' + noComprar.slice(0, 5).map(r => r.name).join(', ') + '. Revisa costo/precio antes de reponer.');
        if (!urgentes.length && !comprar.length && !vigilar.length && !noComprar.length) addLi(ul2, 'No hay recomendaciones de compra disponibles.');
        c2.appendChild(ul2);
        box.appendChild(c2);

        const c3 = document.createElement('div'); c3.className = 'summary-card';
        c3.innerHTML = '<h3>Errores y anomalías</h3>';
        const ul3 = document.createElement('ul');
        addLi(ul3, 'Alertas de datos/productos: ' + (resumen.alertas || 0) + '.');
        addLi(ul3, 'Anomalías detectadas en ventas (residual alto): ' + (resumen.anomalias || 0) + ' de ' + (resumen.comparaciones || 0) + ' comparaciones.');
        if (anomMalas.length) addLi(ul3, 'Revisar fechas: ' + anomMalas.slice(0, 6).map(r => r.fecha + ' (' + r.estado + ', real ' + Core.formatoMoneda(r.real) + ')').join('; ') + '.');
        else addLi(ul3, 'No se detectaron picos/caídas fuertes en las últimas comparaciones.');
        c3.appendChild(ul3);
        box.appendChild(c3);

        const c4 = document.createElement('div'); c4.className = 'summary-card';
        c4.innerHTML = '<h3>Predicción y conducta recomendada</h3>';
        const ul4 = document.createElement('ul');
        if (pron.length) addLi(ul4, 'Próximos 7 registros estimados: ' + pron.map(r => Core.formatoMoneda(r.valor)).join(' · ') + '.');
        addLi(ul4, 'Si la predicción sube y hay cobertura baja: prepara reposición. Si baja y hay sobrestock: evita comprar y prioriza rotación.');
        addLi(ul4, 'Usa la simulación para probar cambios de precio/costo/stock antes de decidir.');
        addLi(ul4, 'Las métricas muestran error histórico, no garantizan el futuro: revisa también alertas y stock real.');
        c4.appendChild(ul4);
        box.appendChild(c4);
    }

    function aplicarAnalisis(data, desdeCarga) {
        ultimoAnalisis = data;
        if (Array.isArray(data.evaluacion)) {
            const body = el('evaluation'); body.replaceChildren();
            data.evaluacion.forEach(o => cellRow(body, [o.name, o.rmseVal, o.rmseTest, o.maeTest, o.mapeTest]));
        }
        if (Array.isArray(data.recomendaciones)) {
            ultimaRecomendacion = data.recomendaciones.slice();
            const compra = el('tablaCompra').querySelector('tbody'); compra.replaceChildren();
            ultimaRecomendacion.forEach(r => {
                const stockTxt = String(r.stock) + (Number(r.stockAlmacen) > 0 ? ' + ' + Number(r.stockAlmacen) + ' alm.' : '');
                cellRow(compra, [r.name, stockTxt, String(r.forecast), r.forecast > 0 ? (Number(r.cobertura) || 0).toFixed(2) + 'x' : 'Sin demanda', r.margin === null ? 'N/D' : Core.formatoMoneda(r.margin), String(r.compraSugerida || 0), r.accion, r.motivo]);
            });
            if (!ultimaRecomendacion.length) resetTable('tablaCompra', 'Sin productos activos.', 8);
            cargarSimulacion();
        }
        if (Array.isArray(data.pronostico)) {
            const tbody = el('tablaPronostico').querySelector('tbody'); tbody.replaceChildren();
            data.pronostico.forEach(r => cellRow(tbody, [r.label, Core.formatoMoneda(r.valor), r.tipo]));
        }
        if (Array.isArray(data.anomalias)) {
            const tbody = el('tablaAnomalias').querySelector('tbody'); tbody.replaceChildren();
            data.anomalias.forEach(r => cellRow(tbody, [r.fecha, Core.formatoMoneda(r.real), Core.formatoMoneda(r.pred), (r.residual > 0 ? '+' : '') + Core.formatoMoneda(r.residual), r.estado]));
            if (!data.anomalias.length) resetTable('tablaAnomalias', 'Sin datos comparables.', 5);
        }
        if (Array.isArray(data.riesgo)) {
            const tbody = el('tablaRiesgo').querySelector('tbody'); tbody.replaceChildren();
            data.riesgo.forEach(r => cellRow(tbody, [r.product, r.date, r.message, r.action]));
            if (!data.riesgo.length) resetTable('tablaRiesgo', 'Sin alertas', '4');
        }
        if (data.prediccion) {
            setText('predictionValue', Core.formatoMoneda(data.prediccion.next || 0));
            setText('mseValue', data.prediccion.rmseTest || '—');
            setText('maeValue', data.prediccion.maeTest || '—');
            setText('mapeValue', data.prediccion.mapeTest || '—');
            setText('valInfo', data.prediccion.valInfo || '—');
            setText('nnVisual', 'Modelo ganador: ' + (data.prediccion.ganador || 'N/D'));
            setText('modelStatus', desdeCarga ? 'Análisis cargado' : 'Evaluado');
            el('modelStatus').className = 'badge ok';
            el('metricsContainer').style.display = 'block';
            setText('report', 'Análisis ' + (desdeCarga ? 'cargado desde IndexedDB' : 'listo') + '. Modelo: ' + (data.prediccion.ganador || 'N/D') + '.');
        }
        generarResumen(data);
    }

    async function guardarAnalisisActual() {
        if (!ultimoAnalisis) {
            logStep('No hay análisis para guardar. Entrena primero.');
            setText('report', 'No hay análisis para guardar. Entrena primero.');
            return;
        }
        const db = await abrirAnalisisDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(ANALISIS_STORE, 'readwrite');
            tx.objectStore(ANALISIS_STORE).put({ id: ANALISIS_KEY, guardadoEn: new Date().toISOString(), ...ultimoAnalisis });
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
        db.close();
        logStep('Análisis guardado en IndexedDB (' + ANALISIS_DB + ').');
        setText('report', 'Análisis guardado en IndexedDB. Puedes cargarlo luego con "Cargar guardado".');
    }

    async function cargarAnalisisGuardado() {
        const db = await abrirAnalisisDB();
        const data = await new Promise((resolve, reject) => {
            const tx = db.transaction(ANALISIS_STORE, 'readonly');
            const req = tx.objectStore(ANALISIS_STORE).get(ANALISIS_KEY);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error);
        });
        db.close();
        if (!data) {
            setText('report', 'No hay análisis guardado en IndexedDB.');
            logStep('No se encontró análisis guardado.');
            return;
        }
        aplicarAnalisis(data, true);
        logStep('Análisis guardado cargado desde IndexedDB (' + (data.guardadoEn || 'sin fecha') + ').');
    }

    function cellRow(parent, values) {
        const r = document.createElement('tr');
        values.forEach(v => {
            const c = document.createElement('td');
            c.textContent = v;
            r.appendChild(c);
        });
        parent.appendChild(r);
    }

    function setText(id, value) {
        const node = el(id);
        if (node) node.textContent = value;
    }

    function logStep(message) {
        const list = el('processLog');
        const li = document.createElement('li');
        li.textContent = message;
        list.appendChild(li);
        if (list.children.length > 160) list.removeChild(list.firstChild);
        list.scrollTop = list.scrollHeight;
    }

    function resetTable(id, message, colspan) {
        const table = el(id);
        if (!table) return;
        const tbody = table.querySelector('tbody');
        if (!tbody) return;
        tbody.replaceChildren();
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = colspan;
        td.className = 'empty-cell';
        td.textContent = message;
        tr.appendChild(td);
        tbody.appendChild(tr);
    }

    function coloredLegend(items) {
        const root = el('legend');
        root.replaceChildren();
        for (const [label, color] of items) {
            const item = document.createElement('span');
            const box = document.createElement('span');
            const title = document.createElement('span');
            item.className = 'legend-item';
            box.className = 'swatch';
            box.style.backgroundColor = color;
            title.textContent = label;
            item.append(box, title);
            root.appendChild(item);
        }
    }

    function chart(actual, lines, train, val) {
        const svg = el('chart');
        svg.replaceChildren();
        const NS = 'http://www.w3.org/2000/svg';
        const w = 850;
        const h = 280;
        const b = 40;
        const all = [...actual, ...lines.flatMap(v => v.values)].filter(Number.isFinite);
        if (!all.length) return;
        const lo = Math.min(...all);
        const hi = Math.max(...all);
        const span = hi - lo || 1;
        const xx = i => b + i * (w - 2 * b) / Math.max(1, actual.length - 1);
        const yy = v => h - b - (v - lo) * (h - 2 * b) / span;
        const path = (d, color, dash = false) => {
            const p = document.createElementNS(NS, 'polyline');
            p.setAttribute('points', d.map(([x, y]) => `${x},${y}`).join(' '));
            p.setAttribute('stroke', color);
            p.setAttribute('fill', 'none');
            p.setAttribute('stroke-width', '2.5');
            if (dash) p.setAttribute('stroke-dasharray', '5 4');
            svg.appendChild(p);
        };
        for (let i = 0; i < 5; i++) {
            const y = b + (h - 2 * b) * i / 4;
            path([[b, y], [w - b, y]], colorTema('--chart-grid-strong', '#475569'));
            const t = document.createElementNS(NS, 'text');
            t.setAttribute('x', '1');
            t.setAttribute('y', y + 4);
            t.setAttribute('fill', colorTema('--chart-strong', 'white'));
            t.setAttribute('font-size', '10');
            t.textContent = Math.round(hi - span * i / 4).toLocaleString('es-ES');
            svg.appendChild(t);
        }
        for (const s of [train, val]) path([[xx(s - .5), b], [xx(s - .5), h - b]], colorTema('--warning', '#f59e0b'), true);
        path(actual.map((v, i) => [xx(i), yy(v)]), colorTema('--chart-line', '#ffffff'));
        lines.forEach(line => path(line.values.map((v, i) => [xx(i), Number.isFinite(v) ? yy(v) : null]).filter(p => p[1] !== null), line.color));
    }

    function paletaGrafico() {
        return [
            colorTema('--chart-green', '#22c55e'),
            colorTema('--chart-purple', '#a78bfa'),
            colorTema('--chart-blue', '#38bdf8'),
            colorTema('--chart-red', '#f472b6'),
            colorTema('--chart-amber', '#f97316')
        ];
    }

    function dibujarGrafico() {
        if (!ultimoGrafico) return;
        const g = ultimoGrafico;
        const paleta = paletaGrafico();
        const colorSerie = i => paleta[i % paleta.length];
        const lineas = g.scores.map((o, i) => ({ values: o.pred, color: colorSerie(i) }));
        chart(g.amounts, lineas, g.train, g.val);
        coloredLegend([
            ['Ventas reales', colorTema('--chart-line', '#ffffff')],
            ...g.scores.map((o, i) => [o.name, colorSerie(i)]),
            ['Cortes temporales', colorTema('--warning', '#f59e0b')]
        ]);
    }

    function limpiarSalida(mensajeTablas) {
        ultimoGrafico = null;
        el('evaluation').replaceChildren();
        el('chart').replaceChildren();
        el('legend').replaceChildren();
        el('metricsContainer').style.display = 'none';
        setText('predictionValue', '—');
        setText('mseValue', '—');
        setText('maeValue', '—');
        setText('mapeValue', '—');
        setText('valInfo', '—');
        setText('nnVisual', '');
        if (mensajeTablas) {
            resetTable('tablaTop', mensajeTablas, 4);
            resetTable('tablaRiesgo', mensajeTablas, 4);
            resetTable('tablaCompra', mensajeTablas, 8);
            resetTable('tablaPronostico', mensajeTablas, 3);
            resetTable('tablaAnomalias', mensajeTablas, 5);
        }
    }

    function cargarHistorial() {
        try {
            const raw = localStorage.getItem(HISTORY_KEY);
            const arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (_) {
            return [];
        }
    }

    function guardarHistorial(item) {
        const arr = cargarHistorial();
        arr.unshift(item);
        if (arr.length > HISTORY_MAX) arr.length = HISTORY_MAX;
        try {
            localStorage.setItem(HISTORY_KEY, JSON.stringify(arr));
        } catch (_) { }
        renderHistorial(arr);
    }

    function renderHistorial(arr) {
        const tbody = el('tablaHistorial').querySelector('tbody');
        tbody.replaceChildren();
        const items = arr || cargarHistorial();
        if (!items.length) {
            resetTable('tablaHistorial', 'Sin entrenamientos guardados.', 7);
            return;
        }
        items.slice(0, 12).forEach(item => {
            cellRow(tbody, [
                item.fecha || '',
                item.modo || '',
                item.ganador || '',
                item.rmseVal ?? '',
                item.rmseTest ?? '',
                item.maeTest ?? '',
                item.mapeTest ?? ''
            ]);
        });
    }

    function audit(days) {
        const issues = [];
        const seen = new Set();
        let gaps = 0;
        for (let i = 1; i < days.length; i++) {
            const a = Date.parse(days[i - 1].fecha + 'T12:00:00Z');
            const b = Date.parse(days[i].fecha + 'T12:00:00Z');
            if (Number.isFinite(a) && Number.isFinite(b) && b - a > 86400000) gaps += Math.round((b - a) / 86400000) - 1;
        }
        function addIssue(product, date, message, action, priority = 0, id = null, clave = '') {
            const key = `${date}|${clave || product}|${message}`;
            if (seen.has(key)) return;
            seen.add(key);
            issues.push({ product, date, message, action, priority, id, clave });
        }
        days.forEach(day => {
            const vistos = new Set();
            day.items.forEach(p => {
                const k = Core.claveProducto(p);
                const pid = Core.idProducto(p);
                const name = String(p.nombre == null ? '' : p.nombre).trim();
                if (!k) {
                    addIssue('Sin nombre', day.fecha, 'Registro incompleto', 'Revisar', 1);
                    return;
                }
                if (vistos.has(k)) {
                    addIssue(name || 'Sin nombre', day.fecha, 'Duplicado en el mismo día', 'Revisar', 1, pid, k);
                    return;
                }
                vistos.add(k);
                const available = Core.num(p.inicio) + Core.num(p.entradas) - Core.num(p.mermas);
                const sold = Core.calcularVendido(p);
                const end = Core.num(p.final);
                const price = Core.num(p.precio);
                const cost = p.costo == null ? null : Core.num(p.costo);
                if (sold < 0 || end > available) addIssue(name, day.fecha, 'Inventario incoherente', 'Comprobar movimientos', 2, pid, k);
                if (price <= 0) addIssue(name, day.fecha, 'Precio no positivo', 'Corregir', 2, pid, k);
                if (cost !== null && cost >= price) addIssue(name, day.fecha, 'Margen no positivo', 'Revisar coste/precio', 2, pid, k);
                if (cost === null) addIssue(name, day.fecha, 'Costo no informado', 'Revisar coste/precio', 1, pid, k);
                if (end === 0 && available > 0) addIssue(name, day.fecha, 'Stock final agotado', 'Revisar reposición', 1, pid, k);
            });
        });
        if (gaps) {
            const etiquetaGaps = gaps === 1 ? '1 fecha sin registro' : `${gaps} fechas sin registro`;
            addIssue('Calendario', days.at(-1)?.fecha || '', etiquetaGaps, 'Revisar días faltantes', 0);
        }
        return { issues, gaps };
    }
    function crearWorker() {
        const source = `
const avg = a => a.reduce((s, v) => s + v, 0) / Math.max(a.length, 1);
function random(seed) { return () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; }; }
function rmse(real, pred) { return Math.sqrt(avg(real.map((v, i) => (v - pred[i]) ** 2))); }
function mae(real, pred) {
    return avg(real.map((v, i) => Math.abs(v - pred[i])));
}
function mape(real, pred) {
    const p = real.map((v,i)=>[v,pred[i]]).filter(([v])=>Math.abs(v)>1e-9);
    return p.length ? avg(p.map(([v,x])=>Math.abs((v-x)/v))) * 100 : 0;
}
function metricas(real, pred) { return { rmse: rmse(real,pred), mae: mae(real,pred), mape: mape(real,pred) }; }
function clipGradients(g, maxNorm) {
    let sq = 0;
    for (const k of Object.keys(g)) {
        const v = g[k];
        if (Array.isArray(v)) {
            if (Array.isArray(v[0])) { for (const row of v) for (let i = 0; i < row.length; i++) sq += row[i] * row[i]; }
            else { for (let i = 0; i < v.length; i++) sq += v[i] * v[i]; }
        } else sq += v * v;
    }
    const norm = Math.sqrt(sq);
    const scale = Math.min(1, maxNorm / (norm + 1e-9));
    if (scale === 1) return g;
    for (const k of Object.keys(g)) {
        const v = g[k];
        if (Array.isArray(v)) {
            if (Array.isArray(v[0])) { for (const row of v) for (let i = 0; i < row.length; i++) row[i] *= scale; }
            else { for (let i = 0; i < v.length; i++) v[i] *= scale; }
        } else g[k] = v * scale;
    }
    return g;
}
function sigmoid(x){ if(x<-30) return 0; if(x>30) return 1; return 1/(1+Math.exp(-x)); }
function dsigmoidFromY(y){ return y*(1-y); }
function dtanhFromY(y){ return 1-y*y; }
function makeAdam(lr, getParams, setParams) {
    // Adam en sitio: actualiza los pesos y los momentos sin crear arrays nuevos en cada paso.
    let step = 0; const m = {}; const v = {};
    const zeros = a => Array.isArray(a) ? a.map(zeros) : 0;
    return function apply(g) {
        step++;
        const bc1 = 1 - Math.pow(.9, step);
        const bc2 = 1 - Math.pow(.999, step);
        const params = getParams();
        const updateArr = (a, d, M, V) => {
            for (let i = 0; i < a.length; i++) {
                if (Array.isArray(a[i])) { updateArr(a[i], d[i], M[i], V[i]); continue; }
                const dv = d[i];
                const m2 = .9 * M[i] + .1 * dv;
                const v2 = .999 * V[i] + .001 * dv * dv;
                M[i] = m2; V[i] = v2;
                a[i] -= lr * (m2 / bc1) / (Math.sqrt(v2 / bc2) + 1e-8);
            }
        };
        for (const name of Object.keys(g)) {
            const pv = params[name]; const gv = g[name];
            if (Array.isArray(pv)) {
                if (!m[name]) m[name] = zeros(pv);
                if (!v[name]) v[name] = zeros(pv);
                updateArr(pv, gv, m[name], v[name]);
            } else {
                if (m[name] === undefined) { m[name] = 0; v[name] = 0; }
                const m2 = .9 * m[name] + .1 * gv;
                const v2 = .999 * v[name] + .001 * gv * gv;
                m[name] = m2; v[name] = v2;
                params[name] = pv - lr * (m2 / bc1) / (Math.sqrt(v2 / bc2) + 1e-8);
            }
        }
        setParams(params);
    };
}
class RNN {
    constructor(cfg){ const r=random(cfg.seed||1); this.lr=cfg.lr; this.hidden=cfg.hidden||12; this.inputSize=cfg.inputSize||1; this.dropout=cfg.dropout||0; this.layers=cfg.layers||1;
        const mkW=()=>Array.from({length:this.hidden},()=>Array.from({length:this.inputSize},()=>.3*(r()*2-1)));
        const mkU=()=>Array.from({length:this.hidden},()=>Array.from({length:this.hidden},()=>.15*(r()*2-1)));
        const mkB=()=>Array(this.hidden).fill(0);
        this.params={ Wx1:mkW(), Wh1:mkU(), b1:mkB(), Wy:Array.from({length:this.hidden},()=>.3*(r()*2-1)), by:0 };
        if(this.layers>1){ this.params.Wx2=Array.from({length:this.hidden},()=>Array.from({length:this.hidden},()=>.3*(r()*2-1))); this.params.Wh2=mkU(); this.params.b2=mkB(); }
        this.adam = makeAdam(this.lr, ()=>this.params, p=>{this.params=p;});
    }
    copy(){ const n=new RNN({seed:1,lr:this.lr,hidden:this.hidden,inputSize:this.inputSize,dropout:this.dropout,layers:this.layers}); n.params=JSON.parse(JSON.stringify(this.params)); return n; }
    stepLayer(x,h,Wx,Wh,b,training){
        const H=this.hidden; const out=Array(H); for(let j=0;j<H;j++){ let s=b[j]; for(let k=0;k<x.length;k++) s+=Wx[j][k]*x[k]; for(let k=0;k<H;k++) s+=Wh[j][k]*h[k]; let a=Math.tanh(s); if(training && this.dropout>0 && Math.random()<this.dropout) a=0; out[j]=a; } return out;
    }
    forwardSeq(X,start,count,training){
        const H=this.hidden; const h1=[Array(H).fill(0)]; const h2=this.layers>1?[Array(H).fill(0)]:null; const y=[];
        for(let t=0;t<count;t++){ const x=X[start+t]; const nh1=this.stepLayer(x,h1[t],this.params.Wx1,this.params.Wh1,this.params.b1,training); h1.push(nh1); let top=nh1; if(this.layers>1){ const nh2=this.stepLayer(nh1,h2[t],this.params.Wx2,this.params.Wh2,this.params.b2,training); h2.push(nh2); top=nh2; } y.push(this.params.by + top.reduce((s,v,j)=>s+v*this.params.Wy[j],0)); }
        return {h1,h2,y};
    }
    predict(X){ const H=this.hidden; let h1=Array(H).fill(0), h2=this.layers>1?Array(H).fill(0):null; const out=[null]; for(let t=0;t<X.length;t++){ h1=this.stepLayer(X[t],h1,this.params.Wx1,this.params.Wh1,this.params.b1,false); let top=h1; if(this.layers>1){ h2=this.stepLayer(h1,h2,this.params.Wx2,this.params.Wh2,this.params.b2,false); top=h2; } out.push(this.params.by + top.reduce((s,v,j)=>s+v*this.params.Wy[j],0)); } return out; }
    trainWindow(X,start,count,target){
        const H=this.hidden; const f=this.forwardSeq(X,start,count,false); const g={Wx1:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Wh1:Array.from({length:H},()=>Array(H).fill(0)),b1:Array(H).fill(0),Wy:Array(H).fill(0),by:0}; if(this.layers>1){ g.Wx2=Array.from({length:H},()=>Array(H).fill(0)); g.Wh2=Array.from({length:H},()=>Array(H).fill(0)); g.b2=Array(H).fill(0); }
        let dh1n=Array(H).fill(0), dh2n=this.layers>1?Array(H).fill(0):null;
        for(let t=count-1;t>=0;t--){ const pred=f.y[t]; const yt=target[start+t]; const d=2*(pred-yt)/count; g.by+=d; let dtop=Array(H).fill(0); const top=this.layers>1?f.h2[t+1]:f.h1[t+1]; for(let j=0;j<H;j++){ g.Wy[j]+=d*top[j]; dtop[j]=d*this.params.Wy[j]; }
            let dh1=Array(H).fill(0);
            if(this.layers>1){ const dh2=Array(H).fill(0); for(let j=0;j<H;j++) dh2[j]=(dtop[j]+dh2n[j]) * dtanhFromY(f.h2[t+1][j]); for(let j=0;j<H;j++){ g.b2[j]+=dh2[j]; for(let k=0;k<H;k++){ g.Wx2[j][k]+=dh2[j]*f.h1[t+1][k]; g.Wh2[j][k]+=dh2[j]*f.h2[t][k]; dh1[k]+=this.params.Wx2[j][k]*dh2[j]; } } dh2n=dh2; } else { for(let j=0;j<H;j++) dh1[j]=dtop[j]+dh1n[j]; }
            const raw1=Array(H).fill(0); for(let j=0;j<H;j++){ raw1[j]=dh1[j]*dtanhFromY(f.h1[t+1][j]); g.b1[j]+=raw1[j]; for(let k=0;k<this.inputSize;k++) g.Wx1[j][k]+=raw1[j]*X[start+t][k]; for(let k=0;k<H;k++){ g.Wh1[j][k]+=raw1[j]*f.h1[t][k]; } }
            dh1n=Array.from({length:H},(_,k)=>raw1.reduce((s,v,j)=>s+this.params.Wh1[j][k]*v,0));
        }
        this.adam(clipGradients(g,1));
    }
}
class GRU {
    constructor(cfg){ const r=random(cfg.seed||1); this.lr=cfg.lr; this.hidden=cfg.hidden||12; this.inputSize=cfg.inputSize||1; this.dropout=cfg.dropout||0;
        const mat=(rows,cols,scale)=>Array.from({length:rows},()=>Array.from({length:cols},()=>scale*(r()*2-1)));
        const vec=(n,fill=0)=>Array(n).fill(fill);
        this.params={ Wz:mat(this.hidden,this.inputSize,.3), Uz:mat(this.hidden,this.hidden,.15), bz:vec(this.hidden,0), Wr:mat(this.hidden,this.inputSize,.3), Ur:mat(this.hidden,this.hidden,.15), br:vec(this.hidden,0), Wh:mat(this.hidden,this.inputSize,.3), Uh:mat(this.hidden,this.hidden,.15), bh:vec(this.hidden,0), Wy:Array.from({length:this.hidden},()=>.3*(r()*2-1)), by:0 };
        this.adam = makeAdam(this.lr, ()=>this.params, p=>{this.params=p;});
    }
    copy(){ const n=new GRU({seed:1,lr:this.lr,hidden:this.hidden,inputSize:this.inputSize,dropout:this.dropout}); n.params=JSON.parse(JSON.stringify(this.params)); return n; }
    step(x,hPrev,training){ const H=this.hidden; const z=Array(H), r=Array(H), hh=Array(H), h=Array(H);
        for(let j=0;j<H;j++){ let sz=this.params.bz[j], sr=this.params.br[j], sh=this.params.bh[j]; for(let k=0;k<this.inputSize;k++){ sz+=this.params.Wz[j][k]*x[k]; sr+=this.params.Wr[j][k]*x[k]; sh+=this.params.Wh[j][k]*x[k]; } for(let k=0;k<H;k++){ sz+=this.params.Uz[j][k]*hPrev[k]; sr+=this.params.Ur[j][k]*hPrev[k]; } z[j]=sigmoid(sz); r[j]=sigmoid(sr); for(let k=0;k<H;k++) sh+=this.params.Uh[j][k]*(r[j]*hPrev[k]); hh[j]=Math.tanh(sh); let hv=(1-z[j])*hPrev[j]+z[j]*hh[j]; if(training && this.dropout>0 && Math.random()<this.dropout) hv=0; h[j]=hv; }
        const y=this.params.by + h.reduce((s,v,j)=>s+v*this.params.Wy[j],0); return {z,r,hh,h,y};
    }
    predict(X){ let h=Array(this.hidden).fill(0); const out=[null]; for(let t=0;t<X.length;t++){ const st=this.step(X[t],h,false); h=st.h; out.push(st.y); } return out; }
    trainWindow(X,start,count,target){ const H=this.hidden; const states=[Array(H).fill(0)]; const cache=[]; const ys=[]; for(let t=0;t<count;t++){ const st=this.step(X[start+t],states[t],false); cache.push(st); states.push(st.h); ys.push(st.y); }
        const g={Wz:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Uz:Array.from({length:H},()=>Array(H).fill(0)),bz:Array(H).fill(0),Wr:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Ur:Array.from({length:H},()=>Array(H).fill(0)),br:Array(H).fill(0),Wh:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Uh:Array.from({length:H},()=>Array(H).fill(0)),bh:Array(H).fill(0),Wy:Array(H).fill(0),by:0};
        let dhNext=Array(H).fill(0);
        for(let t=count-1;t>=0;t--){ const st=cache[t]; const hPrev=states[t]; const dy=2*(ys[t]-target[start+t])/count; g.by+=dy; const dh=Array(H).fill(0); for(let j=0;j<H;j++){ dh[j]=dy*this.params.Wy[j]+dhNext[j]; g.Wy[j]+=dy*st.h[j]; }
            const dz=Array(H), dr=Array(H), dhh=Array(H);
            for(let j=0;j<H;j++){ dhh[j]=dh[j]*st.z[j]*(1-st.hh[j]*st.hh[j]); dz[j]=dh[j]*(st.hh[j]-hPrev[j])*st.z[j]*(1-st.z[j]); }
            const drRaw=Array(H).fill(0);
            for(let j=0;j<H;j++){ for(let k=0;k<H;k++) drRaw[k]+=dhh[j]*this.params.Uh[j][k]*hPrev[k]; }
            for(let j=0;j<H;j++) dr[j]=drRaw[j]*st.r[j]*(1-st.r[j]);
            for(let j=0;j<H;j++){ g.bz[j]+=dz[j]; g.br[j]+=dr[j]; g.bh[j]+=dhh[j]; for(let k=0;k<this.inputSize;k++){ g.Wz[j][k]+=dz[j]*X[start+t][k]; g.Wr[j][k]+=dr[j]*X[start+t][k]; g.Wh[j][k]+=dhh[j]*X[start+t][k]; } for(let k=0;k<H;k++){ g.Uz[j][k]+=dz[j]*hPrev[k]; g.Ur[j][k]+=dr[j]*hPrev[k]; g.Uh[j][k]+=dhh[j]*(st.r[j]*hPrev[k]); } }
            const dhPrev=Array(H).fill(0);
            for(let k=0;k<H;k++){ let sum=dh[k]*(1-st.z[k]); for(let j=0;j<H;j++){ sum+=this.params.Uz[j][k]*dz[j] + this.params.Ur[j][k]*dr[j] + this.params.Uh[j][k]*dhh[j]*st.r[j]; } dhPrev[k]=sum; }
            dhNext=dhPrev;
        }
        this.adam(clipGradients(g,1));
    }
}
class LSTM {
    constructor(cfg){ const r=random(cfg.seed||1); this.lr=cfg.lr; this.hidden=cfg.hidden||12; this.inputSize=cfg.inputSize||1; this.dropout=cfg.dropout||0; this.stacked=!!cfg.stacked;
        const mat=(rows,cols,scale)=>Array.from({length:rows},()=>Array.from({length:cols},()=>scale*(r()*2-1)));
        const vec=(n,fill=0)=>Array(n).fill(fill);
        this.params={ Wf:mat(this.hidden,this.inputSize,.3), Wi:mat(this.hidden,this.inputSize,.3), Wo:mat(this.hidden,this.inputSize,.3), Wg:mat(this.hidden,this.inputSize,.3), Uf:mat(this.hidden,this.hidden,.15), Ui:mat(this.hidden,this.hidden,.15), Uo:mat(this.hidden,this.hidden,.15), Ug:mat(this.hidden,this.hidden,.15), bf:vec(this.hidden,1), bi:vec(this.hidden,0), bo:vec(this.hidden,0), bg:vec(this.hidden,0), Wy:Array.from({length:this.hidden},()=>.3*(r()*2-1)), by:0 };
        if(this.stacked){ this.params.Wf2=mat(this.hidden,this.hidden,.3); this.params.Wi2=mat(this.hidden,this.hidden,.3); this.params.Wo2=mat(this.hidden,this.hidden,.3); this.params.Wg2=mat(this.hidden,this.hidden,.3); this.params.Uf2=mat(this.hidden,this.hidden,.15); this.params.Ui2=mat(this.hidden,this.hidden,.15); this.params.Uo2=mat(this.hidden,this.hidden,.15); this.params.Ug2=mat(this.hidden,this.hidden,.15); this.params.bf2=vec(this.hidden,1); this.params.bi2=vec(this.hidden,0); this.params.bo2=vec(this.hidden,0); this.params.bg2=vec(this.hidden,0); }
        this.adam = makeAdam(this.lr, ()=>this.params, p=>{this.params=p;});
    }
    copy(){ const n=new LSTM({seed:1,lr:this.lr,hidden:this.hidden,inputSize:this.inputSize,dropout:this.dropout,stacked:this.stacked}); n.params=JSON.parse(JSON.stringify(this.params)); return n; }
    stepOne(x,hPrev,cPrev,pfx){ const H=this.hidden; const f=Array(H),i=Array(H),o=Array(H),g=Array(H),c=Array(H),h=Array(H); const P=this.params;
        for(let j=0;j<H;j++){ let sf=P['bf'+pfx][j], si=P['bi'+pfx][j], so=P['bo'+pfx][j], sg=P['bg'+pfx][j]; for(let k=0;k<x.length;k++){ sf+=P['Wf'+pfx][j][k]*x[k]; si+=P['Wi'+pfx][j][k]*x[k]; so+=P['Wo'+pfx][j][k]*x[k]; sg+=P['Wg'+pfx][j][k]*x[k]; } for(let k=0;k<H;k++){ sf+=P['Uf'+pfx][j][k]*hPrev[k]; si+=P['Ui'+pfx][j][k]*hPrev[k]; so+=P['Uo'+pfx][j][k]*hPrev[k]; sg+=P['Ug'+pfx][j][k]*hPrev[k]; } f[j]=sigmoid(sf); i[j]=sigmoid(si); o[j]=sigmoid(so); g[j]=Math.tanh(sg); c[j]=f[j]*cPrev[j]+i[j]*g[j]; h[j]=o[j]*Math.tanh(c[j]); }
        return {f,i,o,g,c,h};
    }
    predict(X){ const H=this.hidden; let h1=Array(H).fill(0), c1=Array(H).fill(0), h2=Array(H).fill(0), c2=Array(H).fill(0); const out=[null]; for(let t=0;t<X.length;t++){ const s1=this.stepOne(X[t],h1,c1,''); h1=s1.h; c1=s1.c; let top=h1; if(this.stacked){ const s2=this.stepOne(h1,h2,c2,'2'); h2=s2.h; c2=s2.c; top=h2; } out.push(this.params.by + top.reduce((s,v,j)=>s+v*this.params.Wy[j],0)); } return out; }
    trainWindow(X,start,count,target){ // simplified: train single-layer LSTM path when not stacked, else stacked approximation via two passes
        if(this.stacked) return this.trainWindowStacked(X,start,count,target);
        const H=this.hidden; const states=[{h:Array(H).fill(0), c:Array(H).fill(0)}]; const cache=[]; const ys=[]; for(let t=0;t<count;t++){ const st=this.stepOne(X[start+t],states[t].h,states[t].c,''); cache.push(st); states.push({h:st.h,c:st.c}); ys.push(this.params.by + st.h.reduce((s,v,j)=>s+v*this.params.Wy[j],0)); }
        const g={Wf:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Wi:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Wo:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Wg:Array.from({length:H},()=>Array(this.inputSize).fill(0)),Uf:Array.from({length:H},()=>Array(H).fill(0)),Ui:Array.from({length:H},()=>Array(H).fill(0)),Uo:Array.from({length:H},()=>Array(H).fill(0)),Ug:Array.from({length:H},()=>Array(H).fill(0)),bf:Array(H).fill(0),bi:Array(H).fill(0),bo:Array(H).fill(0),bg:Array(H).fill(0),Wy:Array(H).fill(0),by:0};
        let dhNext=Array(H).fill(0), dcNext=Array(H).fill(0);
        for(let t=count-1;t>=0;t--){ const st=cache[t]; const prev=states[t]; const dy=2*(ys[t]-target[start+t])/count; g.by+=dy; const dh=Array(H).fill(0); for(let j=0;j<H;j++) dh[j]=dy*this.params.Wy[j]+dhNext[j];
            const doo=Array(H), dc=Array(H), df=Array(H), di=Array(H), dg=Array(H);
            for(let j=0;j<H;j++){ g.Wy[j]+=dy*st.h[j]; const tc=Math.tanh(st.c[j]); doo[j]=dh[j]*tc*st.o[j]*(1-st.o[j]); dc[j]=dh[j]*st.o[j]*(1-tc*tc)+dcNext[j]; df[j]=dc[j]*prev.c[j]*st.f[j]*(1-st.f[j]); di[j]=dc[j]*st.g[j]*st.i[j]*(1-st.i[j]); dg[j]=dc[j]*st.i[j]*(1-st.g[j]*st.g[j]); }
            for(let j=0;j<H;j++){ g.Wf[j]=g.Wf[j]; g.bf[j]+=df[j]; g.bi[j]+=di[j]; g.bo[j]+=doo[j]; g.bg[j]+=dg[j]; for(let k=0;k<this.inputSize;k++){ g.Wf[j][k]+=df[j]*X[start+t][k]; g.Wi[j][k]+=di[j]*X[start+t][k]; g.Wo[j][k]+=doo[j]*X[start+t][k]; g.Wg[j][k]+=dg[j]*X[start+t][k]; } for(let k=0;k<H;k++){ g.Uf[j][k]+=df[j]*prev.h[k]; g.Ui[j][k]+=di[j]*prev.h[k]; g.Uo[j][k]+=doo[j]*prev.h[k]; g.Ug[j][k]+=dg[j]*prev.h[k]; } }
            const dhPrev=Array(H).fill(0), dcPrev=Array(H).fill(0); for(let k=0;k<H;k++){ let sum=0; for(let j=0;j<H;j++) sum+=this.params.Uf[j][k]*df[j]+this.params.Ui[j][k]*di[j]+this.params.Uo[j][k]*doo[j]+this.params.Ug[j][k]*dg[j]; dhPrev[k]=sum; dcPrev[k]=dc[k]*st.f[k]; } dhNext=dhPrev; dcNext=dcPrev;
        }
        this.adam(clipGradients(g,1));
    }
    trainWindowStacked(X,start,count,target){
        const H=this.hidden; const s1p=[{h:Array(H).fill(0),c:Array(H).fill(0)}]; const s2p=[{h:Array(H).fill(0),c:Array(H).fill(0)}]; const c1=[], c2=[], ys=[];
        for(let t=0;t<count;t++){ const a=this.stepOne(X[start+t],s1p[t].h,s1p[t].c,''); c1.push(a); s1p.push({h:a.h,c:a.c}); const b=this.stepOne(a.h,s2p[t].h,s2p[t].c,'2'); c2.push(b); s2p.push({h:b.h,c:b.c}); ys.push(this.params.by + b.h.reduce((s,v,j)=>s+v*this.params.Wy[j],0)); }
        const zeroMat=(r,c)=>Array.from({length:r},()=>Array(c).fill(0)); const g={Wf:zeroMat(H,this.inputSize),Wi:zeroMat(H,this.inputSize),Wo:zeroMat(H,this.inputSize),Wg:zeroMat(H,this.inputSize),Uf:zeroMat(H,H),Ui:zeroMat(H,H),Uo:zeroMat(H,H),Ug:zeroMat(H,H),bf:Array(H).fill(0),bi:Array(H).fill(0),bo:Array(H).fill(0),bg:Array(H).fill(0),Wy:Array(H).fill(0),by:0,Wf2:zeroMat(H,H),Wi2:zeroMat(H,H),Wo2:zeroMat(H,H),Wg2:zeroMat(H,H),Uf2:zeroMat(H,H),Ui2:zeroMat(H,H),Uo2:zeroMat(H,H),Ug2:zeroMat(H,H),bf2:Array(H).fill(0),bi2:Array(H).fill(0),bo2:Array(H).fill(0),bg2:Array(H).fill(0)};
        let dhNext2=Array(H).fill(0), dcNext2=Array(H).fill(0), dhNext1=Array(H).fill(0), dcNext1=Array(H).fill(0);
        for(let t=count-1;t>=0;t--){ const dy=2*(ys[t]-target[start+t])/count; g.by+=dy; const st2=c2[t], prev2=s2p[t], st1=c1[t], prev1=s1p[t];
            const dh2=Array(H).fill(0); for(let j=0;j<H;j++){ dh2[j]=dy*this.params.Wy[j]+dhNext2[j]; g.Wy[j]+=dy*st2.h[j]; }
            const do2=Array(H), dc2v=Array(H), df2=Array(H), di2=Array(H), dg2=Array(H); for(let j=0;j<H;j++){ const tc=Math.tanh(st2.c[j]); do2[j]=dh2[j]*tc*st2.o[j]*(1-st2.o[j]); dc2v[j]=dh2[j]*st2.o[j]*(1-tc*tc)+dcNext2[j]; df2[j]=dc2v[j]*prev2.c[j]*st2.f[j]*(1-st2.f[j]); di2[j]=dc2v[j]*st2.g[j]*st2.i[j]*(1-st2.i[j]); dg2[j]=dc2v[j]*st2.i[j]*(1-st2.g[j]*st2.g[j]); }
            for(let j=0;j<H;j++){ g.bf2[j]+=df2[j]; g.bi2[j]+=di2[j]; g.bo2[j]+=do2[j]; g.bg2[j]+=dg2[j]; for(let k=0;k<H;k++){ g.Wf2[j][k]+=df2[j]*st1.h[k]; g.Wi2[j][k]+=di2[j]*st1.h[k]; g.Wo2[j][k]+=do2[j]*st1.h[k]; g.Wg2[j][k]+=dg2[j]*st1.h[k]; g.Uf2[j][k]+=df2[j]*prev2.h[k]; g.Ui2[j][k]+=di2[j]*prev2.h[k]; g.Uo2[j][k]+=do2[j]*prev2.h[k]; g.Ug2[j][k]+=dg2[j]*prev2.h[k]; } }
            const dh1FromTop=Array(H).fill(0); for(let k=0;k<H;k++){ let sum=0; for(let j=0;j<H;j++) sum+=this.params.Wf2[j][k]*df2[j]+this.params.Wi2[j][k]*di2[j]+this.params.Wo2[j][k]*do2[j]+this.params.Wg2[j][k]*dg2[j]; dh1FromTop[k]=sum; }
            const dh1=Array(H).fill(0); for(let j=0;j<H;j++) dh1[j]=dh1FromTop[j]+dhNext1[j];
            const do1=Array(H), dc1v=Array(H), df1=Array(H), di1=Array(H), dg1=Array(H); for(let j=0;j<H;j++){ const tc=Math.tanh(st1.c[j]); do1[j]=dh1[j]*tc*st1.o[j]*(1-st1.o[j]); dc1v[j]=dh1[j]*st1.o[j]*(1-tc*tc)+dcNext1[j]; df1[j]=dc1v[j]*prev1.c[j]*st1.f[j]*(1-st1.f[j]); di1[j]=dc1v[j]*st1.g[j]*st1.i[j]*(1-st1.i[j]); dg1[j]=dc1v[j]*st1.i[j]*(1-st1.g[j]*st1.g[j]); }
            for(let j=0;j<H;j++){ g.bf[j]+=df1[j]; g.bi[j]+=di1[j]; g.bo[j]+=do1[j]; g.bg[j]+=dg1[j]; for(let k=0;k<this.inputSize;k++){ g.Wf[j][k]+=df1[j]*X[start+t][k]; g.Wi[j][k]+=di1[j]*X[start+t][k]; g.Wo[j][k]+=do1[j]*X[start+t][k]; g.Wg[j][k]+=dg1[j]*X[start+t][k]; } for(let k=0;k<H;k++){ g.Uf[j][k]+=df1[j]*prev1.h[k]; g.Ui[j][k]+=di1[j]*prev1.h[k]; g.Uo[j][k]+=do1[j]*prev1.h[k]; g.Ug[j][k]+=dg1[j]*prev1.h[k]; } }
            const dhPrev2=Array(H).fill(0), dcPrev2=Array(H).fill(0); for(let k=0;k<H;k++){ let sum=0; for(let j=0;j<H;j++) sum+=this.params.Uf2[j][k]*df2[j]+this.params.Ui2[j][k]*di2[j]+this.params.Uo2[j][k]*do2[j]+this.params.Ug2[j][k]*dg2[j]; dhPrev2[k]=sum; dcPrev2[k]=dc2v[k]*st2.f[k]; }
            const dhPrev1=Array(H).fill(0), dcPrev1=Array(H).fill(0); for(let k=0;k<H;k++){ let sum=0; for(let j=0;j<H;j++) sum+=this.params.Uf[j][k]*df1[j]+this.params.Ui[j][k]*di1[j]+this.params.Uo[j][k]*do1[j]+this.params.Ug[j][k]*dg1[j]; dhPrev1[k]=sum; dcPrev1[k]=dc1v[k]*st1.f[k]; }
            dhNext2=dhPrev2; dcNext2=dcPrev2; dhNext1=dhPrev1; dcNext1=dcPrev1;
        }
        this.adam(clipGradients(g,1));
    }
}
function makeModel(type, cfg){ if(type==='gru') return new GRU(cfg); if(type==='lstm' || type==='lstm2') return new LSTM(Object.assign({},cfg,{stacked:type==='lstm2'})); return new RNN(cfg); }
function predictWith(model, X){ return model.predict(X); }
function trainWindow(model, X, start, count, target){ model.trainWindow(X,start,count,target); }
`;
        const blob = new Blob([source + `
function buildFeatures(series){
    const n=series.length; const amounts=series.map(s=>s.amount); const logs=amounts.map(v=>Math.log1p(Math.max(0,v))); const maxLog=Math.max(...logs,1);
    const feats=series.map((s,i)=>{ const prev=i>0?amounts[i-1]:amounts[i]; const delta=(amounts[i]-prev)/(Math.max(prev,1)); const dow=s.dow; return [logs[i]/maxLog, Math.sin(2*Math.PI*dow/7), Math.cos(2*Math.PI*dow/7), Math.max(-1,Math.min(1,delta))]; });
    return {amounts, feats, target: logs.map(v=>v/maxLog), maxLog};
}
function denorm(v,maxLog){ const lv=v*maxLog; return Math.max(0, Math.expm1(Math.max(0, Math.min(lv, maxLog+2)))); }
function walkForwardFolds(n, tr0, va){
    const folds=[]; const pre=va; const minTrain=Math.max(10, tr0 - Math.floor((pre-tr0)*0.5));
    if(pre-tr0 >= 8){ const foldSize=Math.max(3, Math.floor((pre-tr0)/3)); let start=tr0; while(start+2 < pre){ const valEnd=Math.min(pre, start+foldSize); folds.push({trainEnd:start, valEnd}); start=valEnd; if(folds.length>=3) break; } }
    if(!folds.length) folds.push({trainEnd:tr0, valEnd:va});
    return folds;
}
function evalCandidate(type, cfg, prep, folds){
    let totalRmse=0, totalMae=0, totalCount=0;
    for(const fold of folds){ const model=makeModel(type, Object.assign({},cfg,{inputSize:prep.feats[0].length})); let bestLocal=Infinity, bestState=null, patience=0; const trainEnd=fold.trainEnd;
        for(let epoch=0; epoch<cfg.epochs; epoch++){ for(let t=0;t<trainEnd-1;t+=6) trainWindow(model, prep.feats, t, Math.min(6, trainEnd-1-t), prep.target); if(epoch%5===0){ const pred=predictWith(model, prep.feats).slice(trainEnd, fold.valEnd).map(v=>denorm(v, prep.maxLog)); const real=prep.amounts.slice(trainEnd, fold.valEnd); const e=rmse(real,pred); if(Number.isFinite(e) && e < bestLocal-1e-5){ bestLocal=e; bestState=model.copy(); patience=0; } else patience+=5; if(patience>=cfg.patience) break; } }
        if(bestState){ const pred=bestState.predict(prep.feats).slice(trainEnd, fold.valEnd).map(v=>denorm(v, prep.maxLog)); const real=prep.amounts.slice(trainEnd, fold.valEnd); totalRmse += rmse(real,pred); totalMae += mae(real,pred); totalCount++; }
        else { totalCount++; totalRmse += 1e12; totalMae += 1e12; }
    }
    return { rmse: totalRmse/Math.max(totalCount,1), mae: totalMae/Math.max(totalCount,1) };
}
function trainFinal(type, cfg, prep, trainEnd){
    const model=makeModel(type, Object.assign({},cfg,{inputSize:prep.feats[0].length}));
    for(let epoch=0; epoch<Math.max(1,cfg.finalEpochs||cfg.epochs); epoch++){ for(let t=0;t<trainEnd-1;t+=6) trainWindow(model, prep.feats, t, Math.min(6, trainEnd-1-t), prep.target); }
    return model;
}
function evaluateAll(prep, mode){
    const n=prep.amounts.length; const tr=Math.floor(n*.6); const va=Math.floor(n*.8); const folds=walkForwardFolds(n,tr,va);
    const baseModels=[
        {name:'Persistencia', pred: prep.amounts.map((_,i)=> i?prep.amounts[i-1]:null), next: prep.amounts.at(-1)},
        {name:'Media móvil 7', pred: prep.amounts.map((_,i)=> i?avg(prep.amounts.slice(Math.max(0,i-7),i)):null), next: avg(prep.amounts.slice(-7))}
    ];
    const configs = mode==='profunda' ? [
        ['rnn',{lr:.003,seed:13,epochs:260,patience:60,hidden:12,dropout:.05,finalEpochs:120}],
        ['rnn',{lr:.001,seed:41,epochs:320,patience:70,hidden:16,dropout:.05,layers:2,finalEpochs:140}],
        ['gru',{lr:.006,seed:17,epochs:300,patience:70,hidden:12,dropout:.05,finalEpochs:140}],
        ['lstm',{lr:.006,seed:29,epochs:320,patience:80,hidden:12,dropout:.05,finalEpochs:150}],
        ['lstm2',{lr:.004,seed:53,epochs:280,patience:80,hidden:10,dropout:.05,finalEpochs:130}]
    ] : [
        ['rnn',{lr:.003,seed:13,epochs:120,patience:35,hidden:12,dropout:.05,finalEpochs:60}],
        ['gru',{lr:.008,seed:17,epochs:140,patience:40,hidden:12,dropout:.05,finalEpochs:70}],
        ['lstm',{lr:.008,seed:29,epochs:150,patience:45,hidden:10,dropout:.05,finalEpochs:70}]
    ];
    let best=null;
    for(const [type,cfg] of configs){ postMessage({type:'log', text: type.toUpperCase() + ' lr ' + cfg.lr + ' seed ' + cfg.seed + ' evaluando (walk-forward ' + folds.length + ' folds)...'}); const score=evalCandidate(type,cfg,prep,folds); postMessage({type:'log', text: type.toUpperCase() + ' lr ' + cfg.lr + ' seed ' + cfg.seed + ': RMSE validación medio ' + score.rmse.toFixed(2) + ', MAE medio ' + score.mae.toFixed(2) + '.'}); if(!best || score.rmse < best.score.rmse){ best={type,cfg,score}; } }
    const results = baseModels.map(m=>{ const realVal=prep.amounts.slice(tr,va); const predVal=m.pred.slice(tr,va); const realTest=prep.amounts.slice(va); const predTest=m.pred.slice(va); return { name:m.name, pred:m.pred, next:m.next, val:metricas(realVal,predVal), test:metricas(realTest,predTest) }; });
    let chosenExtra=null;
    if(best && Number.isFinite(best.score.rmse) && best.score.rmse < 1e11){
        const model=makeModel(best.type, Object.assign({},best.cfg,{inputSize:prep.feats[0].length}));
        for(let epoch=0; epoch<Math.max(1,best.cfg.finalEpochs||best.cfg.epochs); epoch++){ for(let t=0;t<va-1;t+=6) trainWindow(model, prep.feats, t, Math.min(6, va-1-t), prep.target); }
        const predAll=model.predict(prep.feats).slice(0,n).map(v=>v==null?null:denorm(v,prep.maxLog));
        const finalModel=trainFinal(best.type,best.cfg,prep,n); const next=denorm(finalModel.predict(prep.feats).at(-1), prep.maxLog);
        const name = (best.type==='lstm2'?'LSTM apilada 2x10':best.type.toUpperCase()+' 1-'+(best.cfg.hidden||12)+'-1');
        chosenExtra={ name, pred:predAll, next, val:metricas(prep.amounts.slice(tr,va), predAll.slice(tr,va)), test:metricas(prep.amounts.slice(va), predAll.slice(va)), config:{type:best.type, ...best.cfg, folds:folds.length, features:prep.feats[0].length} };
        results.push(chosenExtra);
    }
    results.sort((a,b)=>a.val.rmse-b.val.rmse);
    return {results, folds:folds.length, tr, va, n, best: best?{type:best.type,cfg:best.cfg,score:best.score}:null};
}
self.onmessage = (e)=>{
    const msg=e.data||{};
    if(msg.kind==='train'){
        try{
            const series=msg.series||[]; const mode=msg.mode||'rapida'; const prep=buildFeatures(series); const out=evaluateAll(prep, mode);
            postMessage({type:'done', out, maxLog: prep.maxLog});
        }catch(err){ postMessage({type:'error', message: err && err.message ? err.message : String(err)}); }
    }
};
`], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const w = new Worker(url);
        w._url = url;
        return w;
    }
    function buildSeries(days) {
        return days.map(d => {
            const amount = d.items.reduce((sum, p) => sum + Math.max(0, Core.calcularVendido(p)) * Core.num(p.precio), 0);
            const dt = new Date(d.fecha + 'T12:00:00Z');
            const dow = Number.isFinite(dt.getTime()) ? dt.getUTCDay() : 0;
            return { fecha: d.fecha, amount, dow };
        });
    }

    function renderIssues(days) {
        const inspection = audit(days);
        const sortedIssues = [...inspection.issues].sort((a, b) => {
            const byDate = String(b.date).localeCompare(String(a.date));
            return byDate !== 0 ? byDate : b.priority - a.priority;
        });
        const risk = el('tablaRiesgo').querySelector('tbody');
        risk.replaceChildren();
        sortedIssues.slice(0, 15).forEach(r => cellRow(risk, [r.product, r.date, r.message, r.action]));
        if (!inspection.issues.length) cellRow(risk, ['Sin alertas', '', '', '']);
        return { inspection, shown: Math.min(inspection.issues.length, 15), sortedIssues };
    }

    function buildProductRows(days, latest) {
        const products = new Map();
        days.forEach(day => {
            const vistos = new Set();
            day.items.forEach(p => {
                const k = Core.claveProducto(p);
                const pid = Core.idProducto(p);
                const name = String(p.nombre == null ? '' : p.nombre).trim();
                if (!k || vistos.has(k)) return;
                vistos.add(k);
                if (!products.has(k)) products.set(k, { id: pid, clave: k, name: name || 'Sin nombre', rows: [] });
                const prod = products.get(k);
                if (pid !== null) prod.id = pid;
                if (name) prod.name = name;
                prod.rows.push({
                    date: day.fecha,
                    sold: Math.max(0, Core.calcularVendido(p)),
                    price: Core.num(p.precio),
                    cost: p.costo == null ? null : Core.num(p.costo),
                    end: Core.num(p.final),
                    available: Core.num(p.inicio) + Core.num(p.entradas) - Core.num(p.mermas)
                });
            });
        });
        return [...products.values()].filter(p => p.rows.at(-1).date === latest);
    }

    async function productForecastLocal(rows, mode) {
        const clean = rows.map(r => Math.max(0, r.sold));
        const baseline = avg(clean.slice(-7));
        if (clean.length < 20) return { value: baseline, method: 'Media (historial corto)', rmse: null };
        const n = clean.length;
        const cut = Math.max(12, Math.floor(n * .8));
        const logs = clean.map(v => Math.log1p(v));
        const maxLog = Math.max(...logs, 1);
        const y = logs.map(v => v / maxLog);
        const feats = rows.map((r, i) => {
            const prev = i > 0 ? clean[i - 1] : clean[i];
            const delta = (clean[i] - prev) / Math.max(prev, 1);
            const dt = new Date(r.date + 'T12:00:00Z');
            const dow = Number.isFinite(dt.getTime()) ? dt.getUTCDay() : 0;
            return [y[i], Math.sin(2 * Math.PI * dow / 7), Math.cos(2 * Math.PI * dow / 7), Math.max(-1, Math.min(1, delta))];
        });
        const denorm = v => { const lv = v * maxLog; return Math.max(0, Math.expm1(Math.max(0, Math.min(lv, maxLog + 2)))); };
        const truth = clean.slice(cut);
        const basePred = clean.slice(cut).map((_, i) => avg(clean.slice(Math.max(0, cut + i - 7), cut + i)));
        let bestRmse = Math.sqrt(avg(truth.map((v, i) => (v - basePred[i]) ** 2)));
        let bestMethod = 'Media (mejor validación)';
        let bestNext = baseline;
        const configs = mode === 'profunda'
            ? [{ name: 'RNN', type: 'rnn', lr: .003, seed: 17, hidden: 8, epochs: 120 }, { name: 'GRU', type: 'gru', lr: .01, seed: 29, hidden: 8, epochs: 120 }]
            : [{ name: 'GRU', type: 'gru', lr: .01, seed: 29, hidden: 8, epochs: 70 }];
        for (const cfg of configs) {
            const model = makeLocalModel(cfg.type, { seed: cfg.seed, lr: cfg.lr, hidden: cfg.hidden, inputSize: 4 });
            let patience = 0; let lowest = Infinity; let state = null;
            for (let ep = 0; ep < cfg.epochs; ep++) {
                for (let t = 0; t < cut - 1; t += 6) model.trainWindow(feats, t, Math.min(6, cut - 1 - t), y);
                if (ep % 5 === 0) {
                    const pred = model.predict(feats).slice(cut, n).map(denorm);
                    const e = Math.sqrt(avg(truth.map((v, i) => (v - pred[i]) ** 2)));
                    if (Number.isFinite(e) && e < lowest - 1e-6) { lowest = e; state = model.copy(); patience = 0; } else patience += 5;
                    if (patience >= 25) break;
                }
                if (ep % 20 === 19) await new Promise(r => setTimeout(r, 0));
            }
            if (state && lowest < bestRmse) {
                bestRmse = lowest;
                const finalModel = makeLocalModel(cfg.type, { seed: cfg.seed, lr: cfg.lr, hidden: cfg.hidden, inputSize: 4 });
                for (let ep = 0; ep < Math.max(20, Math.floor(cfg.epochs * 0.5)); ep++) {
                    for (let t = 0; t < n - 1; t += 6) finalModel.trainWindow(feats, t, Math.min(6, n - 1 - t), y);
                    if (ep % 20 === 19) await new Promise(r => setTimeout(r, 0));
                }
                bestNext = denorm(finalModel.predict(feats).at(-1));
                bestMethod = cfg.name + ' 1-' + cfg.hidden + '-1 (reentrenada)';
            }
        }
        return { value: Math.max(0, bestNext), method: bestMethod, rmse: bestRmse };
    }

    function makeLocalModel(type, cfg) {
        if (type === 'gru') return new LocalGRU(cfg);
        return new LocalRNN(cfg);
    }

    class LocalRNN {
        constructor(cfg) { this.lr = cfg.lr; this.hidden = cfg.hidden; this.inputSize = cfg.inputSize; this.rng = seeded(cfg.seed || 1); this.Wx = mat(this.hidden, this.inputSize, () => (this.rng() * 2 - 1) * .3); this.Wh = mat(this.hidden, this.hidden, () => (this.rng() * 2 - 1) * .15); this.b = Array(this.hidden).fill(0); this.Wy = Array.from({ length: this.hidden }, () => (this.rng() * 2 - 1) * .3); this.by = 0; this.step = 0; this.m = {}; this.v = {}; }
        copy() { const n = new LocalRNN({ lr: this.lr, hidden: this.hidden, inputSize: this.inputSize, seed: 1 }); n.Wx = clone(this.Wx); n.Wh = clone(this.Wh); n.b = clone(this.b); n.Wy = clone(this.Wy); n.by = this.by; n.step = this.step; n.m = clone(this.m); n.v = clone(this.v); return n; }
        predict(X) { let h = Array(this.hidden).fill(0); const out = [null]; for (let t = 0; t < X.length; t++) { h = this.forward(X[t], h); out.push(this.by + dot(this.Wy, h)); } return out; }
        forward(x, hPrev) { const h = Array(this.hidden).fill(0); for (let j = 0; j < this.hidden; j++) { let s = this.b[j] + dot(this.Wx[j], x) + dot(this.Wh[j], hPrev); h[j] = Math.tanh(s); } return h; }
        trainWindow(X, start, count, target) { const hs = [Array(this.hidden).fill(0)]; const ys = []; for (let t = 0; t < count; t++) { const h = this.forward(X[start + t], hs[t]); hs.push(h); ys.push(this.by + dot(this.Wy, h)); } const g = { Wx: zero(this.hidden, this.inputSize), Wh: zero(this.hidden, this.hidden), b: Array(this.hidden).fill(0), Wy: Array(this.hidden).fill(0), by: 0 }; let dhNext = Array(this.hidden).fill(0); for (let t = count - 1; t >= 0; t--) { const dy = 2 * (ys[t] - target[start + t]) / count; g.by += dy; for (let j = 0; j < this.hidden; j++) g.Wy[j] += dy * hs[t + 1][j]; const dh = Array(this.hidden).fill(0); for (let j = 0; j < this.hidden; j++) dh[j] = (dy * this.Wy[j] + dhNext[j]) * (1 - hs[t + 1][j] * hs[t + 1][j]); for (let j = 0; j < this.hidden; j++) { g.b[j] += dh[j]; for (let k = 0; k < this.inputSize; k++) g.Wx[j][k] += dh[j] * X[start + t][k]; for (let k = 0; k < this.hidden; k++) g.Wh[j][k] += dh[j] * hs[t][k]; } dhNext = Array(this.hidden).fill(0); for (let k = 0; k < this.hidden; k++) for (let j = 0; j < this.hidden; j++) dhNext[k] += this.Wh[j][k] * dh[j]; } adam(this, g, ['Wx', 'Wh', 'b', 'Wy', 'by']); }
    }
    class LocalGRU {
        constructor(cfg) { this.lr = cfg.lr; this.hidden = cfg.hidden; this.inputSize = cfg.inputSize; this.rng = seeded(cfg.seed || 1); const H = this.hidden, I = this.inputSize; this.Wz = mat(H, I, () => (this.rng() * 2 - 1) * .3); this.Uz = mat(H, H, () => (this.rng() * 2 - 1) * .15); this.bz = Array(H).fill(0); this.Wr = mat(H, I, () => (this.rng() * 2 - 1) * .3); this.Ur = mat(H, H, () => (this.rng() * 2 - 1) * .15); this.br = Array(H).fill(0); this.Whh = mat(H, I, () => (this.rng() * 2 - 1) * .3); this.Uh = mat(H, H, () => (this.rng() * 2 - 1) * .15); this.bh = Array(H).fill(0); this.Wy = Array.from({ length: H }, () => (this.rng() * 2 - 1) * .3); this.by = 0; this.stepN = 0; this.m = {}; this.v = {}; }
        copy() { const n = new LocalGRU({ lr: this.lr, hidden: this.hidden, inputSize: this.inputSize, seed: 1 });['Wz', 'Uz', 'bz', 'Wr', 'Ur', 'br', 'Whh', 'Uh', 'bh', 'Wy'].forEach(k => n[k] = clone(this[k])); n.by = this.by; n.stepN = this.stepN; n.m = clone(this.m); n.v = clone(this.v); return n; }
        predict(X) { let h = Array(this.hidden).fill(0); const out = [null]; for (let t = 0; t < X.length; t++) { const s = this.step(X[t], h); h = s.h; out.push(this.by + dot(this.Wy, h)); } return out; }
        step(x, hPrev) { const H = this.hidden; const z = Array(H), r = Array(H), hh = Array(H), h = Array(H); for (let j = 0; j < H; j++) { let sz = this.bz[j] + dot(this.Wz[j], x) + dot(this.Uz[j], hPrev); let sr = this.br[j] + dot(this.Wr[j], x) + dot(this.Ur[j], hPrev); z[j] = sig(sz); r[j] = sig(sr); let sh = this.bh[j] + dot(this.Whh[j], x); for (let k = 0; k < H; k++) sh += this.Uh[j][k] * (r[j] * hPrev[k]); hh[j] = Math.tanh(sh); h[j] = (1 - z[j]) * hPrev[j] + z[j] * hh[j]; } return { z, r, hh, h }; }
        trainWindow(X, start, count, target) { const H = this.hidden; const states = [Array(H).fill(0)]; const cache = []; const ys = []; for (let t = 0; t < count; t++) { const st = this.step(X[start + t], states[t]); cache.push(st); states.push(st.h); ys.push(this.by + dot(this.Wy, st.h)); } const g = { Wz: zero(H, this.inputSize), Uz: zero(H, H), bz: Array(H).fill(0), Wr: zero(H, this.inputSize), Ur: zero(H, H), br: Array(H).fill(0), Whh: zero(H, this.inputSize), Uh: zero(H, H), bh: Array(H).fill(0), Wy: Array(H).fill(0), by: 0 }; let dhNext = Array(H).fill(0); for (let t = count - 1; t >= 0; t--) { const st = cache[t], hPrev = states[t]; const dy = 2 * (ys[t] - target[start + t]) / count; g.by += dy; for (let j = 0; j < H; j++) g.Wy[j] += dy * st.h[j]; const dh = Array(H).fill(0); for (let j = 0; j < H; j++) dh[j] = dy * this.Wy[j] + dhNext[j]; const dz = Array(H), dr = Array(H), dhh = Array(H); for (let j = 0; j < H; j++) { dhh[j] = dh[j] * st.z[j] * (1 - st.hh[j] * st.hh[j]); dz[j] = dh[j] * (st.hh[j] - hPrev[j]) * st.z[j] * (1 - st.z[j]); } const dhr = Array(H).fill(0); for (let j = 0; j < H; j++) for (let k = 0; k < H; k++) dhr[k] += dhh[j] * this.Uh[j][k] * hPrev[k]; for (let j = 0; j < H; j++) dr[j] = dhr[j] * st.r[j] * (1 - st.r[j]); for (let j = 0; j < H; j++) { g.bz[j] += dz[j]; g.br[j] += dr[j]; g.bh[j] += dhh[j]; for (let k = 0; k < this.inputSize; k++) { g.Wz[j][k] += dz[j] * X[start + t][k]; g.Wr[j][k] += dr[j] * X[start + t][k]; g.Whh[j][k] += dhh[j] * X[start + t][k]; } for (let k = 0; k < H; k++) { g.Uz[j][k] += dz[j] * hPrev[k]; g.Ur[j][k] += dr[j] * hPrev[k]; g.Uh[j][k] += dhh[j] * (st.r[j] * hPrev[k]); } } dhNext = Array(H).fill(0); for (let k = 0; k < H; k++) { let sum = dh[k] * (1 - st.z[k]); for (let j = 0; j < H; j++) sum += this.Uz[j][k] * dz[j] + this.Ur[j][k] * dr[j] + this.Uh[j][k] * dhh[j] * st.r[j]; dhNext[k] = sum; } } adam(this, g, ['Wz', 'Uz', 'bz', 'Wr', 'Ur', 'br', 'Whh', 'Uh', 'bh', 'Wy', 'by'], 'stepN'); }
    }
    function seeded(seed) { return function () { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; }; }
    function mat(r, c, fn) { return Array.from({ length: r }, () => Array.from({ length: c }, fn)); }
    function zero(r, c) { return Array.from({ length: r }, () => Array(c).fill(0)); }
    function clone(v) { return JSON.parse(JSON.stringify(v)); }
    function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
    function sig(x) { if (x < -30) return 0; if (x > 30) return 1; return 1 / (1 + Math.exp(-x)); }
    function adam(model, g, keys, stepName) {
        // Adam en sitio: sin clonar ni recorrer los pesos con map/JSON en cada ventana.
        const sn = stepName || 'step';
        model[sn] = (model[sn] || 0) + 1;
        const t = model[sn];
        const bc1 = 1 - Math.pow(.9, t);
        const bc2 = 1 - Math.pow(.999, t);
        const zeros = a => Array.isArray(a) ? a.map(zeros) : 0;
        function updateArr(a, d, M, V) {
            for (let i = 0; i < a.length; i++) {
                if (Array.isArray(a[i])) { updateArr(a[i], d[i], M[i], V[i]); continue; }
                const dv = d[i];
                const m2 = .9 * M[i] + .1 * dv;
                const v2 = .999 * V[i] + .001 * dv * dv;
                M[i] = m2; V[i] = v2;
                a[i] -= model.lr * (m2 / bc1) / (Math.sqrt(v2 / bc2) + 1e-8);
            }
        }
        for (const k of keys) {
            const pv = model[k]; const gv = g[k];
            if (Array.isArray(pv)) {
                if (!model.m[k]) model.m[k] = zeros(pv);
                if (!model.v[k]) model.v[k] = zeros(pv);
                updateArr(pv, gv, model.m[k], model.v[k]);
            } else {
                if (model.m[k] === undefined) { model.m[k] = 0; model.v[k] = 0; }
                const m2 = .9 * model.m[k] + .1 * gv;
                const v2 = .999 * model.v[k] + .001 * gv * gv;
                model.m[k] = m2; model.v[k] = v2;
                model[k] = pv - model.lr * (m2 / bc1) / (Math.sqrt(v2 / bc2) + 1e-8);
            }
        }
    }

    async function renderProducts(days, latest, mode, almacenPorClave) {
        const active = buildProductRows(days, latest);
        const mapaAlmacen = almacenPorClave instanceof Map ? almacenPorClave : null;
        let nnCount = 0;
        let baseCount = 0;
        let rmseSum = 0;
        let rmseN = 0;
        const out = [];
        const recomendaciones = [];
        for (let k = 0; k < active.length; k++) {
            const p = active[k];
            const last = p.rows.at(-1);
            const rows = p.rows.slice(-7);
            const sold = rows.map(r => Math.max(0, r.sold));
            const mean = avg(sold);
            const std = Math.sqrt(avg(sold.map(v => (v - mean) ** 2)));
            el('loaderText').textContent = `Predicción individual: ${k + 1}/${active.length} productos`;
            const _tp0 = performance.now();
            const f = await productForecastLocal(p.rows, mode);
            window.__prodTimings = window.__prodTimings || []; window.__prodTimings.push({ name: p.name, n: p.rows.length, ms: performance.now() - _tp0, method: f.method });
            const forecast = Math.max(0, Math.round(f.value));
            const margin = last.cost === null ? null : last.price - last.cost;
            if (/RNN|GRU|LSTM/.test(f.method)) nnCount++; else baseCount++;
            if (Number.isFinite(f.rmse)) { rmseSum += f.rmse; rmseN++; }
            out.push({
                id: p.id !== undefined ? p.id : null,
                clave: p.clave,
                name: p.name,
                forecast,
                quality: (std / (mean || 1) < .3 ? 'Estable' : 'Variable') + ' · ' + f.method,
                profit: margin === null ? null : forecast * margin
            });
            const stock = Math.max(0, Number(last.end) || 0);
            const alm = mapaAlmacen ? mapaAlmacen.get(p.clave) : null;
            const stockAlmacen = alm ? Math.max(0, Number(alm.cantidad) || 0) : 0;
            const stockTotal = stock + stockAlmacen;
            const cobertura = forecast > 0 ? (stockTotal / forecast) : (stockTotal > 0 ? 99 : 0);
            const coberturaObjetivo = 1.2;
            let accion = 'No comprar ahora';
            let motivo = 'Stock suficiente para la demanda estimada.';
            if (margin !== null && margin <= 0) {
                accion = 'No comprar';
                motivo = 'Margen no positivo; revisar coste/precio.';
            } else if (forecast <= 0 && stockTotal <= 0) {
                accion = 'Vigilar';
                motivo = 'Sin demanda prevista y sin stock; confirmar si el producto sigue activo.';
            } else if (stockTotal <= 0 && forecast > 0) {
                accion = 'Comprar urgente';
                motivo = 'Quiebre de stock con demanda prevista.';
            } else if (cobertura < 1) {
                accion = 'Comprar';
                motivo = stockAlmacen > 0
                    ? 'El stock disponible (tienda + almacén) no cubre la demanda prevista del próximo registro.'
                    : 'El stock no cubre la demanda prevista del próximo registro.';
            } else if (cobertura < 1.5) {
                accion = 'Vigilar';
                motivo = 'Cobertura justa; riesgo de quiebre si sube la demanda.';
            } else if (forecast === 0) {
                accion = 'No comprar ahora';
                motivo = 'Sin demanda prevista reciente.';
            }
            let compraSugerida = 0;
            if (margin !== null && margin <= 0) compraSugerida = 0;
            else if (forecast > 0) compraSugerida = Math.max(0, Math.ceil(forecast * coberturaObjetivo - stockTotal));
            else compraSugerida = 0;
            recomendaciones.push({
                id: p.id !== undefined ? p.id : null,
                clave: p.clave,
                name: p.name,
                stock,
                stockAlmacen,
                stockTotal,
                forecast,
                cobertura,
                margin,
                accion,
                motivo,
                compraSugerida,
                price: Number(last.price) || 0,
                cost: last.cost === null ? 0 : Number(last.cost) || 0
            });
            if (k % 2 === 0) await new Promise(r => setTimeout(r, 0));
        }
        const ranked = out.filter(v => v.profit !== null && v.profit > 0).sort((a, b) => b.profit - a.profit);
        const top = el('tablaTop').querySelector('tbody');
        top.replaceChildren();
        ranked.slice(0, 15).forEach(v => cellRow(top, [v.name, v.forecast, v.quality, Core.formatoMoneda(v.profit)]));
        if (!out.length) cellRow(top, ['Sin productos activos', '', '', '']);
        else if (!ranked.length) cellRow(top, ['Sin productos con margen positivo', '', '', '']);

        const compra = el('tablaCompra').querySelector('tbody');
        compra.replaceChildren();
        const prioridad = { 'Comprar urgente': 0, 'Comprar': 1, 'Vigilar': 2, 'No comprar ahora': 3, 'No comprar': 4 };
        recomendaciones.sort((a, b) => (prioridad[a.accion] ?? 9) - (prioridad[b.accion] ?? 9) || a.cobertura - b.cobertura);
        recomendaciones.slice(0, 20).forEach(r => cellRow(compra, [
            r.name,
            String(r.stock) + (Number(r.stockAlmacen) > 0 ? ' + ' + Number(r.stockAlmacen) + ' alm.' : ''),
            String(r.forecast),
            r.forecast > 0 ? r.cobertura.toFixed(2) + 'x' : 'Sin demanda',
            r.margin === null ? 'N/D' : Core.formatoMoneda(r.margin),
            String(r.compraSugerida),
            r.accion,
            r.motivo
        ]));
        if (!recomendaciones.length) resetTable('tablaCompra', 'Sin productos activos.', 8);
        ultimaRecomendacion = recomendaciones.slice();
        cargarSimulacion();

        const rmseProm = rmseN ? (rmseSum / rmseN).toFixed(2) : 'N/D';
        logStep(`Productos activos: ${active.length}; predichos con red neuronal (RNN/GRU/LSTM): ${nnCount}; con media por histórico corto o mejor validación: ${baseCount}. RMSE medio validación por producto (modelos con historial): ${rmseProm}.`);
        window.__prodTimings = window.__prodTimings || [];
        return { nnCount, baseCount, rmseProm };
    }

    function tfDisponible() {
        return typeof window.tf !== 'undefined' && window.tf && typeof window.tf.sequential === 'function';
    }

    function construirVentanas(series, windowSize) {
        const amounts = series.map(s => s.amount);
        const logs = amounts.map(v => Math.log1p(Math.max(0, v)));
        const maxLog = Math.max(...logs, 1);
        const feats = series.map((s, i) => {
            const prev = i > 0 ? amounts[i - 1] : amounts[i];
            const delta = (amounts[i] - prev) / Math.max(prev, 1);
            return [logs[i] / maxLog, Math.sin(2 * Math.PI * s.dow / 7), Math.cos(2 * Math.PI * s.dow / 7), Math.max(-1, Math.min(1, delta))];
        });
        const X = [];
        const Y = [];
        for (let i = 0; i + windowSize < feats.length; i++) {
            X.push(feats.slice(i, i + windowSize));
            Y.push([logs[i + windowSize] / maxLog]);
        }
        return { X, Y, amounts, maxLog, feats, windowSize };
    }

    // Deshace la normalización log1p/maxLog del objetivo: v * maxLog es el log1p de la venta.
    // El tope superior es relativo al máximo histórico (maxLog + 2 ≈ 7.4x) solo para evitar
    // desbordes. Antes se recortaba a ±5, lo que limitaba toda predicción a expm1(5) ≈ 147.41
    // y truncaba las ventas diarias superiores a esa cifra.
    function desnormalizarObjetivo(v, maxLog) {
        const logVal = v * maxLog;
        return Math.max(0, Math.expm1(Math.max(0, Math.min(logVal, maxLog + 2))));
    }

    async function entrenarModeloTF(nombre, buildModel, ds, trainEndIdx, valEndIdx, epochs, batchSize) {
        const windowSize = ds.windowSize;
        const xTrain = ds.X.slice(0, trainEndIdx);
        const yTrain = ds.Y.slice(0, trainEndIdx);
        const xVal = ds.X.slice(trainEndIdx, valEndIdx);
        const yVal = ds.Y.slice(trainEndIdx, valEndIdx);
        if (xTrain.length < 8 || xVal.length < 2) return null;
        const model = buildModel();
        const t = window.tf;
        const xs = t.tensor3d(xTrain);
        const ys = t.tensor2d(yTrain);
        const xv = t.tensor3d(xVal);
        const yv = t.tensor2d(yVal);
        let bestWeights = null;
        let bestVal = Infinity;
        let bestEpoch = -1;
        let patience = 0;
        await model.fit(xs, ys, {
            epochs,
            batchSize,
            shuffle: false,
            validationData: [xv, yv],
            verbose: 0,
            callbacks: {
                onEpochEnd: async (epoch, logs) => {
                    const v = logs && Number.isFinite(logs.val_loss) ? logs.val_loss : Infinity;
                    if (v < bestVal - 1e-7) {
                        bestVal = v;
                        bestEpoch = epoch;
                        if (bestWeights) bestWeights.forEach(w => w.dispose());
                        bestWeights = model.getWeights().map(w => w.clone());
                        patience = 0;
                    } else {
                        patience++;
                    }
                    if (epoch % 10 === 0) await t.nextFrame();
                    if (patience >= 20) model.stopTraining = true;
                }
            }
        });
        if (bestWeights) model.setWeights(bestWeights);
        const predValT = model.predict(xv);
        const predVal = Array.from(await predValT.data());
        predValT.dispose();
        xs.dispose(); ys.dispose(); xv.dispose(); yv.dispose();
        if (bestWeights) bestWeights.forEach(w => w.dispose());
        const realVal = predVal.map((_, i) => ds.amounts[trainEndIdx + windowSize + i]).filter(v => Number.isFinite(v));
        const predValAmt = predVal.map(v => desnormalizarObjetivo(v, ds.maxLog)).slice(0, realVal.length);
        const valMetrics = metricas(realVal, predValAmt);
        return { model, valMetrics, nombre, bestEpoch };
    }

    function metricas(real, pred) {
        const n = Math.max(real.length, 1);
        let se = 0, ae = 0, ape = 0, apeN = 0;
        for (let i = 0; i < real.length; i++) {
            const e = real[i] - pred[i];
            se += e * e;
            ae += Math.abs(e);
            if (Math.abs(real[i]) > 1e-9) { ape += Math.abs(e / real[i]); apeN++; }
        }
        return { rmse: Math.sqrt(se / n), mae: ae / n, mape: (apeN ? (ape / apeN) * 100 : 0) };
    }

    async function predecirSerieTF(model, ds) {
        const t = window.tf;
        const allX = t.tensor3d(ds.X);
        const predT = model.predict(allX);
        const pred = Array.from(await predT.data());
        predT.dispose();
        allX.dispose();
        return pred.map(v => desnormalizarObjetivo(v, ds.maxLog));
    }

    async function entrenarGlobalTF(series, mode) {
        const t = window.tf;
        const windowSize = Math.min(14, Math.max(7, Math.floor(series.length * 0.25)));
        const ds = construirVentanas(series, windowSize);
        const n = ds.amounts.length;
        const tr = Math.floor(n * 0.6);
        const va = Math.floor(n * 0.8);
        const trainEndIdx = Math.max(1, tr - windowSize);
        const valEndIdx = Math.max(trainEndIdx + 1, va - windowSize);
        const testStartIdx = valEndIdx;
        const testEndIdx = Math.max(testStartIdx + 1, n - windowSize);
        const inputShape = [windowSize, ds.feats[0].length];
        const configs = [
            ['TF Dense', () => { const m = t.sequential(); m.add(t.layers.flatten({ inputShape })); m.add(t.layers.dense({ units: 16, activation: 'relu' })); m.add(t.layers.dropout({ rate: 0.05 })); m.add(t.layers.dense({ units: 1 })); m.compile({ optimizer: t.train.adam(0.01), loss: 'meanSquaredError' }); return m; }, mode === 'profunda' ? 120 : 80, 16],
            ['TF LSTM', () => { const m = t.sequential(); m.add(t.layers.lstm({ units: 12, inputShape, returnSequences: false })); m.add(t.layers.dense({ units: 1 })); m.compile({ optimizer: t.train.adam(0.008), loss: 'meanSquaredError' }); return m; }, mode === 'profunda' ? 120 : 80, 16],
            ['TF GRU', () => { const m = t.sequential(); m.add(t.layers.gru({ units: 12, inputShape, returnSequences: false })); m.add(t.layers.dense({ units: 1 })); m.compile({ optimizer: t.train.adam(0.01), loss: 'meanSquaredError' }); return m; }, mode === 'profunda' ? 120 : 80, 16]
        ];
        const resultados = [];
        const baseModels = [
            { name: 'Persistencia', pred: ds.amounts.map((_, i) => i ? ds.amounts[i - 1] : null), next: ds.amounts.at(-1) },
            { name: 'Media móvil 7', pred: ds.amounts.map((_, i) => i ? avg(ds.amounts.slice(Math.max(0, i - 7), i)) : null), next: avg(ds.amounts.slice(-7)) }
        ];
        baseModels.forEach(m => {
            resultados.push({
                name: m.name,
                pred: m.pred,
                next: m.next,
                val: metricas(ds.amounts.slice(tr, va), m.pred.slice(tr, va)),
                test: metricas(ds.amounts.slice(va), m.pred.slice(va))
            });
        });
        let mejor = null;
        for (const [nombre, buildModel, epochs, batchSize] of configs) {
            logStep('TensorFlow.js: entrenando ' + nombre + '...');
            const _tm0 = performance.now();
            const entrenado = await entrenarModeloTF(nombre, buildModel, ds, trainEndIdx, valEndIdx, epochs, batchSize);
            const _tm1 = performance.now();
            logStep('[T] ' + nombre + ' fit ' + (_tm1 - _tm0).toFixed(0) + ' ms');
            if (!entrenado) continue;
            const predAll = await predecirSerieTF(entrenado.model, ds);
            logStep('[T] ' + nombre + ' predictAll ' + (performance.now() - _tm1).toFixed(0) + ' ms');
            const predSerie = Array(ds.amounts.length).fill(null);
            // X[i] usa las ventanas i..i+windowSize-1 y su objetivo es el día i+windowSize
            for (let i = 0; i < predAll.length; i++) predSerie[i + windowSize] = predAll[i];
            const lastWindow = ds.feats.slice(ds.feats.length - windowSize);
            let next = predAll.at(-1);
            if (lastWindow.length === windowSize) {
                const nx = t.tensor3d([lastWindow]);
                const ny = entrenado.model.predict(nx);
                const nv = Array.from(await ny.data());
                nx.dispose(); ny.dispose();
                if (nv.length) next = desnormalizarObjetivo(nv[0], ds.maxLog);
            }
            const testReal = ds.amounts.slice(va);
            const testPred = predSerie.slice(va).filter(v => Number.isFinite(v));
            const testRealOk = testReal.slice(0, testPred.length);
            const res = {
                name: nombre,
                pred: predSerie,
                next,
                val: entrenado.valMetrics,
                test: metricas(testRealOk, testPred),
                _model: entrenado.model,
                _buildModel: buildModel,
                _epochs: epochs,
                _batchSize: batchSize,
                _bestEpoch: entrenado.bestEpoch
            };
            logStep(nombre + ': RMSE validación ' + res.val.rmse.toFixed(2) + ' · RMSE test ' + res.test.rmse.toFixed(2) + ' · MAE test ' + res.test.mae.toFixed(2) + ' · MAPE test ' + res.test.mape.toFixed(2) + '%.');
            resultados.push(res);
            if (!mejor || res.val.rmse < mejor.val.rmse) mejor = res;
        }
        resultados.sort((a, b) => a.val.rmse - b.val.rmse);
        const chosen = resultados[0];
        resultados.forEach(r => { if (r !== chosen && r._model) { try { r._model.dispose(); } catch (_) { } delete r._model; } });
        let modelSaved = false;
        if (chosen && chosen._model) {
            // Reentrenar el modelo ganador con toda la serie (como indica el reporte) para predecir el siguiente registro.
            let finalModel = null;
            const _tf0 = performance.now();
            try {
                const epochsFinal = Math.max(10, chosen._bestEpoch >= 0 ? chosen._bestEpoch + 1 : chosen._epochs);
                finalModel = chosen._buildModel();
                const allX = t.tensor3d(ds.X);
                const allY = t.tensor2d(ds.Y);
                await finalModel.fit(allX, allY, {
                    epochs: epochsFinal,
                    batchSize: chosen._batchSize,
                    shuffle: false,
                    verbose: 0,
                    callbacks: {
                        onEpochEnd: async (epoch) => {
                            if (epoch % 10 === 0) await t.nextFrame();
                        }
                    }
                });
                allX.dispose(); allY.dispose();
                const lastWindow = ds.feats.slice(ds.feats.length - windowSize);
                if (lastWindow.length === windowSize) {
                    const nx = t.tensor3d([lastWindow]);
                    const ny = finalModel.predict(nx);
                    const nv = Array.from(await ny.data());
                    nx.dispose(); ny.dispose();
                    if (nv.length) chosen.next = desnormalizarObjetivo(nv[0], ds.maxLog);
                }
            } catch (e) {
                console.error('No se pudo reentrenar el modelo final con toda la serie:', e);
            }
            logStep('[T] final retrain ' + (performance.now() - _tf0).toFixed(0) + ' ms');
            const modeloSave = finalModel || chosen._model;
            try {
                await modeloSave.save('indexeddb://tienda-predictivo-modelo');
                modelSaved = true;
            } catch (_) { }
            try { if (finalModel) finalModel.dispose(); } catch (_) { }
            try { chosen._model.dispose(); } catch (_) { }
        }
        return {
            results: resultados.map(({ _model, _buildModel, _epochs, _batchSize, _bestEpoch, ...r }) => r),
            tr, va, n, folds: 1, tf: true, windowSize, modelSaved
        };
    }
    function renderPronostico(chosen, amounts) {
        const tbody = el('tablaPronostico').querySelector('tbody');
        tbody.replaceChildren();
        const base = amounts.slice(-14);
        const media = avg(base.length ? base : [0]);
        const ultimos = amounts.slice(-7);
        const tendencia = ultimos.length >= 2 ? (ultimos[ultimos.length - 1] - ultimos[0]) / Math.max(ultimos.length - 1, 1) : 0;
        const valores = [];
        let actual = Number.isFinite(chosen.next) ? chosen.next : media;
        for (let i = 0; i < 7; i++) {
            if (i === 0) valores.push(actual);
            else {
                actual = Math.max(0, actual * 0.7 + (media + tendencia * 0.3) * 0.3);
                valores.push(actual);
            }
        }
        const rows = [];
        valores.forEach((v, i) => {
            const label = i === 0 ? 'Próximo registro' : 'Registro +' + (i + 1);
            const tipo = i === 0 ? 'Modelo ganador' : 'Proyección iterada';
            cellRow(tbody, [label, Core.formatoMoneda(v), tipo]);
            rows.push({ label, valor: v, tipo });
        });
        return rows;
    }

    function renderAnomalias(series, predSerie) {
        const tbody = el('tablaAnomalias').querySelector('tbody');
        tbody.replaceChildren();
        const filas = [];
        for (let i = 0; i < series.length; i++) {
            const real = series[i].amount;
            const pred = predSerie ? predSerie[i] : null;
            if (!Number.isFinite(pred)) continue;
            filas.push({ fecha: series[i].fecha, real, pred, residual: real - pred });
        }
        if (!filas.length) {
            resetTable('tablaAnomalias', 'No hay suficientes datos para comparar predicción vs realidad.', 5);
            return { total: 0, anomalias: 0 };
        }
        const residuos = filas.map(f => f.residual);
        const media = avg(residuos);
        const std = Math.sqrt(avg(residuos.map(r => (r - media) ** 2))) || 1;
        const umbral = Math.max(std * 1.75, avg(filas.map(f => f.real)) * 0.25, 1);
        let anomalias = 0;
        const rows = [];
        filas.slice(-60).reverse().forEach(f => {
            const desviacion = Math.abs(f.residual);
            let estado = 'Normal';
            if (desviacion > umbral) {
                estado = f.residual > 0 ? 'Pico inusual' : 'Caída inusual';
                anomalias++;
            } else if (desviacion > umbral * 0.7) {
                estado = 'Atípico leve';
            }
            cellRow(tbody, [f.fecha, Core.formatoMoneda(f.real), Core.formatoMoneda(f.pred), (f.residual > 0 ? '+' : '') + Core.formatoMoneda(f.residual), estado]);
            rows.push({ ...f, estado });
        });
        if (!tbody.children.length) resetTable('tablaAnomalias', 'Sin datos comparables.', 5);
        return { total: filas.length, anomalias, umbral, rows };
    }

    function cargarSimulacion() {
        const sel = el('simProducto');
        if (!sel) return;
        sel.replaceChildren();
        if (!ultimaRecomendacion.length) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'Sin productos';
            sel.appendChild(opt);
            setText('simResultado', 'Entrena el modelo para cargar productos y simular escenarios.');
            return;
        }
        ultimaRecomendacion.forEach((r, idx) => {
            const opt = document.createElement('option');
            opt.value = String(idx);
            opt.textContent = r.name;
            sel.appendChild(opt);
        });
        sel.value = '0';
        aplicarProductoSimulacion();
    }

    function aplicarProductoSimulacion() {
        const sel = el('simProducto');
        const idx = Number(sel && sel.value);
        const r = ultimaRecomendacion[idx];
        if (!r) return;
        el('simStock').value = String((Number(r.stock) || 0) + (Number(r.stockAlmacen) || 0));
        el('simPrecio').value = String(r.price);
        el('simCosto').value = String(r.cost);
        el('simDemanda').value = String(r.forecast);
        el('simCobertura').value = '1.2';
        simular();
    }

    function simular() {
        const stock = Math.max(0, Number(el('simStock').value) || 0);
        const precio = Math.max(0, Number(el('simPrecio').value) || 0);
        const costo = Math.max(0, Number(el('simCosto').value) || 0);
        const demanda = Math.max(0, Number(el('simDemanda').value) || 0);
        const coberturaObj = Math.max(0.1, Number(el('simCobertura').value) || 1.2);
        const margen = precio - costo;
        const cobertura = demanda > 0 ? stock / demanda : (stock > 0 ? 99 : 0);
        const compraSugerida = margen <= 0 ? 0 : (demanda > 0 ? Math.max(0, Math.ceil(demanda * coberturaObj - stock)) : 0);
        const ingresoPotencial = Math.min(stock, demanda) * precio;
        const gananciaPotencial = Math.min(stock, demanda) * margen;
        let accion = 'No comprar ahora';
        let clase = 'sim-ok';
        let motivo = 'Stock suficiente para la demanda estimada.';
        if (margen <= 0) { accion = 'No comprar'; clase = 'sim-bad'; motivo = 'Margen no positivo; revisar coste/precio.'; }
        else if (stock <= 0 && demanda > 0) { accion = 'Comprar urgente'; clase = 'sim-bad'; motivo = 'Quiebre de stock con demanda prevista.'; }
        else if (cobertura < 1) { accion = 'Comprar'; clase = 'sim-warn'; motivo = 'El stock no cubre la demanda prevista.'; }
        else if (cobertura < coberturaObj) { accion = 'Vigilar'; clase = 'sim-warn'; motivo = 'Cobertura por debajo del objetivo.'; }
        const box = el('simResultado');
        box.innerHTML = '';
        const lines = [
            ['Acción', accion, clase],
            ['Compra sugerida', compraSugerida + ' uds', compraSugerida > 0 ? 'sim-warn' : 'sim-ok'],
            ['Cobertura actual', demanda > 0 ? cobertura.toFixed(2) + 'x' : 'Sin demanda', cobertura < 1 ? 'sim-bad' : (cobertura < coberturaObj ? 'sim-warn' : 'sim-ok')],
            ['Margen unitario', Core.formatoMoneda(margen), margen <= 0 ? 'sim-bad' : 'sim-ok'],
            ['Ganancia potencial (con stock actual)', Core.formatoMoneda(gananciaPotencial), gananciaPotencial <= 0 ? 'sim-bad' : 'sim-ok'],
            ['Ingreso potencial (con stock actual)', Core.formatoMoneda(ingresoPotencial), '']
        ];
        lines.forEach(([label, value, cls]) => {
            const div = document.createElement('div');
            const strong = document.createElement('strong');
            strong.textContent = label + ': ';
            div.appendChild(strong);
            const span = document.createElement('span');
            if (cls) span.className = cls;
            span.textContent = String(value);
            div.appendChild(span);
            box.appendChild(div);
        });
        const note = document.createElement('div');
        note.style.marginTop = '8px';
        note.style.color = 'var(--gray)';
        note.textContent = motivo;
        box.appendChild(note);
    }

    ['simProducto', 'simStock', 'simPrecio', 'simCosto', 'simDemanda', 'simCobertura'].forEach(id => {
        const node = el(id);
        if (!node) return;
        const evt = id === 'simProducto' ? 'change' : 'input';
        node.addEventListener(evt, () => { if (id === 'simProducto') aplicarProductoSimulacion(); else simular(); });
    });

    async function start() {
        const btn = el('btnTrain');
        const mode = el('mode').value;
        if (btn.disabled) return;
        btn.disabled = true;
        el('processLog').replaceChildren();
        setText('report', '');
        el('loader').classList.add('active');
        setText('loaderText', 'Leyendo datos locales...');
        setText('modelStatus', 'Entrenando...');
        el('modelStatus').className = 'badge warning';
        limpiarSalida('Procesando...');
        let productosReportados = false;
        let worker = null;
        try {
            logStep(`Modo seleccionado: ${mode}. Inicio de lectura local de IndexedDB.`);
            const db = await Core.abrirDB();
            let records;
            let almacenPorClave = null;
            try {
                records = await Core.dbGetAll(db);
                if (Core.almacenActivo && Core.almacenActivo()) {
                    try {
                        const listaAlmacen = await Core.almacenProductos(db);
                        almacenPorClave = new Map();
                        (listaAlmacen || []).forEach(p => {
                            const clave = Core.claveProducto(p);
                            if (!clave) return;
                            const cantidad = Core.num(p.cantidad);
                            const prev = almacenPorClave.get(clave);
                            if (prev) prev.cantidad += cantidad;
                            else almacenPorClave.set(clave, { id: Core.idProducto(p), nombre: String(p.nombre || '').trim(), cantidad });
                        });
                    } catch (eAlm) {
                        almacenPorClave = null;
                    }
                }
            } finally { db.close(); }
            const days = records
                .filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.fecha) && Array.isArray(r.items) && r.items.length)
                .sort((a, b) => a.fecha.localeCompare(b.fecha));
            const _ta0 = performance.now();
            const inspection = audit(days);
            logStep('[T] audit inicial ' + (performance.now() - _ta0).toFixed(0) + ' ms Â· ' + days.length + ' dÃ­as');
            if (days.length) logStep(`Registros diarios leídos: ${days.length}; huecos de calendario: ${inspection.gaps}.`);
            if (almacenPorClave) logStep(`Almacén activo: ${almacenPorClave.size} producto(s) considerados en las recomendaciones.`);

            if (days.length < 27) {
                const { inspection: insp2 } = renderIssues(days);
                if (days.length) {
                    await renderProducts(days, days.at(-1).fecha, mode, almacenPorClave);
                    productosReportados = true;
                }
                const error = new Error(days.length
                    ? `Faltan datos: ${days.length} registros válidos; mínimo 27. Se muestran las alertas y productos disponibles, pero no hay predicción.`
                    : 'Sin registros válidos: se necesitan al menos 27 días para entrenar el modelo.');
                error.insuficiente = true;
                throw error;
            }

            const _tbs0 = performance.now();
            const series = buildSeries(days);
            logStep('[T] buildSeries ' + (performance.now() - _tbs0).toFixed(0) + ' ms');
            let result;
            if (false && tfDisponible()) {
                logStep('TensorFlow.js detectado (local). Usando tfjs para entrenamiento.');
                setText('loaderText', 'Entrenando con TensorFlow.js...');
                const _tg0 = performance.now();
                result = await entrenarGlobalTF(series, mode);
                logStep('[T] entrenarGlobalTF total ' + (performance.now() - _tg0).toFixed(0) + ' ms');
            } else {
                setText('loaderText', 'Entrenando modelos en segundo plano...');
                result = await new Promise((resolve, reject) => {
                    worker = crearWorker();
                    worker.onmessage = (e) => {
                        const msg = e.data || {};
                        if (msg.type === 'log') logStep(msg.text);
                        else if (msg.type === 'done') resolve(msg.out);
                        else if (msg.type === 'error') reject(new Error(msg.message || 'Error en el worker'));
                    };
                    worker.onerror = (e) => reject(new Error(e.message || 'Error en el worker de entrenamiento'));
                    worker.postMessage({ kind: 'train', series, mode });
                });
            }
            console.log(result);
            const scores = result.results;
            const chosen = scores[0];
            const amounts = series.map(s => s.amount);

            logStep(`Modelo global seleccionado por RMSE validación (walk-forward ${result.folds} folds): ${chosen.name} (${chosen.val.rmse.toFixed(2)}). Test RMSE: ${chosen.test.rmse.toFixed(2)} · MAE: ${chosen.test.mae.toFixed(2)} · MAPE: ${chosen.test.mape.toFixed(2)}%.`);
            if (/RNN|LSTM|GRU/i.test(chosen.name)) {
                logStep(`Modelo ${chosen.name} reentrenado con ${result.n} registros para la predicción final (métricas medidas en test reservado).`);
            } else {
                logStep(`Línea base seleccionada: ${chosen.name}. No requiere reentrenamiento; métricas medidas en test reservado.`);
            }
            if (result.modelSaved) logStep('Modelo TF.js guardado en IndexedDB (indexeddb://tienda-predictivo-modelo).');

            const _tri0 = performance.now();
            renderIssues(days);
            logStep('[T] renderIssues ' + (performance.now() - _tri0).toFixed(0) + ' ms');
            const _tr0 = performance.now();
            const prodStatus = await renderProducts(days, days.at(-1).fecha, mode, almacenPorClave);
            logStep('[T] renderProducts ' + (performance.now() - _tr0).toFixed(0) + ' ms');
            productosReportados = true;

            const body = el('evaluation');
            body.replaceChildren();
            scores.forEach(o => cellRow(body, [
                o.name + (o === chosen ? ' ✓' : ''),
                o.val.rmse.toFixed(2),
                o.test.rmse.toFixed(2),
                o.test.mae.toFixed(2),
                o.test.mape.toFixed(2) + '%'
            ]));

            setText('predictionValue', Core.formatoMoneda(chosen.next));
            setText('mseValue', chosen.test.rmse.toFixed(2));
            setText('maeValue', chosen.test.mae.toFixed(2));
            setText('mapeValue', chosen.test.mape.toFixed(2) + '%');
            setText('valInfo', `Walk-forward · ${result.folds} folds`);
            setText('nnVisual', `Modelo ganador: ${chosen.name} · entradas multivariables (venta, día semana, variación) · validación walk-forward`);
            setText('report', `${result.tr} train, ${result.va - result.tr} validación, ${result.n - result.va} test. Ganador por validación walk-forward (${result.folds} folds): ${chosen.name}. Error medido en prueba: RMSE ${chosen.test.rmse.toFixed(2)}, MAE ${chosen.test.mae.toFixed(2)}, MAPE ${chosen.test.mape.toFixed(2)}%. ${inspection.gaps ? `${inspection.gaps} ${inspection.gaps === 1 ? 'día sin registro' : 'días sin registro'}: se predice el próximo registro, no necesariamente mañana.` : 'Predicción del siguiente registro.'} Alertas: ${inspection.issues.length}. Predicción individual: ${prodStatus.nnCount} con red neuronal y ${prodStatus.baseCount} con media. RMSE medio validación por producto: ${prodStatus.rmseProm}. El modelo final se reentrenó con toda la serie; las métricas corresponden al modelo validado.`);

            const pronostico = renderPronostico(chosen, amounts);
            const anomalias = renderAnomalias(series, chosen.pred);
            logStep(`Proyección generada: 7 registros. Anomalías detectadas: ${anomalias.anomalias} de ${anomalias.total} comparaciones (umbral ${Core.formatoMoneda(anomalias.umbral || 0)}).`);

            ultimoAnalisis = {
                version: 1,
                generadoEn: new Date().toISOString(),
                prediccion: {
                    ganador: chosen.name,
                    next: chosen.next,
                    rmseVal: chosen.val.rmse.toFixed(2),
                    rmseTest: chosen.test.rmse.toFixed(2),
                    maeTest: chosen.test.mae.toFixed(2),
                    mapeTest: chosen.test.mape.toFixed(2) + '%',
                    valInfo: `Walk-forward · ${result.folds} folds`,
                    tfModelSaved: !!result.modelSaved
                },
                resumen: { alertas: inspection.issues.length, anomalias: anomalias.anomalias, comparaciones: anomalias.total, dias: days.length },
                series: series.map(s => ({ fecha: s.fecha, amount: s.amount })),
                evaluacion: scores.map(o => ({ name: o.name + (o === chosen ? ' ✓' : ''), rmseVal: o.val.rmse.toFixed(2), rmseTest: o.test.rmse.toFixed(2), maeTest: o.test.mae.toFixed(2), mapeTest: o.test.mape.toFixed(2) + '%' })),
                pronostico,
                anomalias: anomalias.rows || [],
                recomendaciones: ultimaRecomendacion.slice(),
                riesgo: inspection.issues.slice(0, 30)
            };
            const _tgr0 = performance.now();
            generarResumen(ultimoAnalisis);
            logStep('[T] generarResumen ' + (performance.now() - _tgr0).toFixed(0) + ' ms');

            ultimoGrafico = { amounts, scores, train: result.tr, val: result.va };
            const _tdg0 = performance.now();
            dibujarGrafico();
            logStep('[T] dibujarGrafico ' + (performance.now() - _tdg0).toFixed(0) + ' ms');

            guardarHistorial({
                fecha: new Date().toLocaleString('es-ES'),
                modo: mode,
                ganador: chosen.name,
                rmseVal: chosen.val.rmse.toFixed(2),
                rmseTest: chosen.test.rmse.toFixed(2),
                maeTest: chosen.test.mae.toFixed(2),
                mapeTest: chosen.test.mape.toFixed(2) + '%'
            });

            el('metricsContainer').style.display = 'block';
            setText('modelStatus', 'Evaluado');
            el('modelStatus').className = 'badge ok';
        } catch (e) {
            const insuficiente = !!(e && e.insuficiente);
            const conservarProductos = insuficiente && productosReportados && ultimaRecomendacion.length > 0;
            if (!insuficiente || !productosReportados) {
                const mensaje = insuficiente ? 'Sin registros suficientes' : 'No disponible';
                resetTable('tablaTop', mensaje, 4);
                resetTable('tablaRiesgo', mensaje, 4);
            }
            limpiarSalida(null);
            if (!conservarProductos) {
                resetTable('tablaCompra', insuficiente ? 'Sin registros suficientes' : 'No disponible', 8);
                ultimaRecomendacion = [];
                cargarSimulacion();
            }
            resetTable('tablaPronostico', insuficiente ? 'Sin registros suficientes' : 'No disponible', 3);
            resetTable('tablaAnomalias', insuficiente ? 'Sin registros suficientes' : 'No disponible', 5);
            setText('modelStatus', insuficiente ? 'Datos insuficientes' : 'Error');
            el('modelStatus').className = 'badge ' + (insuficiente ? 'warning' : 'danger');
            setText('report', e && e.message ? e.message : 'Error inesperado durante el entrenamiento.');
            logStep((insuficiente ? 'Aviso: ' : 'Error: ') + (e && e.message ? e.message : 'desconocido'));
        } finally {
            if (worker) { try { worker.terminate(); if (worker._url) URL.revokeObjectURL(worker._url); } catch (_) { } }
            btn.disabled = false;
            el('loader').classList.remove('active');
        }
    }

    document.addEventListener('tema-cambiado', dibujarGrafico);
    el('btnInfo').addEventListener('click', () => {
        const p = el('infoPanel');
        const show = p.hasAttribute('hidden');
        if (show) p.removeAttribute('hidden'); else p.setAttribute('hidden', '');
        el('btnInfo').setAttribute('aria-expanded', String(show));
    });
    el('btnTrain').addEventListener('click', start);
    const btnSave = el('btnSave');
    const btnLoad = el('btnLoad');
    if (btnSave) btnSave.addEventListener('click', () => { guardarAnalisisActual().catch(err => { setText('report', err.message || String(err)); logStep('Error guardando análisis: ' + (err.message || err)); }); });
    if (btnLoad) btnLoad.addEventListener('click', () => { cargarAnalisisGuardado().catch(err => { setText('report', err.message || String(err)); logStep('Error cargando análisis: ' + (err.message || err)); }); });
    renderHistorial();
    setText('modelStatus', 'Listo para analizar');
})();

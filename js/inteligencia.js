(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { num, formatoMoneda, normalizarNombre, calcularVendido, calcularCosto, restarDias, formatearFechaEs, celdaCsvSegura, idProducto, claveProducto } = Core;
    let db = null;
    let todosLosDias = [];
    let historialProductos = {};
    let productosActivosSet = new Set();
    let motorLocal = null;
    let motorWorker = null;
    let analizando = false;
    let firmaDatosActual = '';
    let firmaDiasActual = '';
    let auditoriaActual = null;
    let mostrarTodosInvertir = false;
    let analisisInversiones = [];
    let almacenActivo = false;
    let almacenProductos = [];
    let almacenPorClave = {};

    function promedio(arr) {
        return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
    }

    function desviacionEstandar(arr) {
        if (arr.length < 2) return 0;
        const media = promedio(arr);
        const varianza = arr.reduce((a, b) => a + Math.pow(b - media, 2), 0) / arr.length;
        return Math.sqrt(varianza);
    }

    function firmaRegistros(raw) {
        return (raw || []).map(d => {
            const items = Array.isArray(d.items) ? d.items : [];
            let suma = 0;
            items.forEach(p => {
                suma += num(p.inicio) + num(p.entradas) + num(p.mermas) + num(p.final) + num(p.precio) + num(p.costo);
            });
            const identidades = items.map(p => {
                const pid = idProducto(p);
                return `${pid !== null ? '#' + pid : normalizarNombre(p.nombre)}:${normalizarNombre(p.nombre)}`;
            }).join(',');
            return `${d.fecha}:${items.length}:${suma}:${identidades}`;
        }).sort().join('|');
    }

    function escapeHtml(valor) {
        return String(valor == null ? '' : valor).replace(/[&<>"']/g, ch => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[ch]));
    }

    function calcularGanancia(p) {
        return calcularVendido(p) * (num(p.precio) - calcularCosto(p));
    }

    function formatearHora(fecha) {
        const h = String(fecha.getHours()).padStart(2, '0');
        const m = String(fecha.getMinutes()).padStart(2, '0');
        const s = String(fecha.getSeconds()).padStart(2, '0');
        return `${h}:${m}:${s}`;
    }

    function crearMotorPredictivo() {
        function promedioLocal(arr) {
            return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
        }

        function crearRng(semilla) {
            let estado = (semilla >>> 0) || 1;
            return function () {
                estado = (estado + 0x6D2B79F5) >>> 0;
                let t = estado;
                t = Math.imul(t ^ (t >>> 15), t | 1);
                t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
                return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
            };
        }

        function semillaDe(valores, base) {
            let h = (base >>> 0) || 1;
            for (let i = 0; i < valores.length; i++) {
                const v = Math.round((Number(valores[i]) || 0) * 100);
                h = Math.imul(h ^ (v + i * 2654435761), 16777619) >>> 0;
            }
            return h || 1;
        }

        function formatearISO(d) {
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        }

        function sumarUnDiaISO(iso) {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '';
            const partes = iso.split('-').map(Number);
            const d = new Date(partes[0], partes[1] - 1, partes[2]);
            d.setDate(d.getDate() + 1);
            return formatearISO(d);
        }

        class RedNeuronal {
            constructor(entradas, ocultas, salidas, semilla) {
                this.entradas = entradas;
                this.ocultas = ocultas;
                this.salidas = salidas;
                this.rng = crearRng(semilla || 1);
                this.pesos_ih = this.crearMatriz(this.ocultas, this.entradas);
                this.sesgo_h = this.crearMatriz(this.ocultas, 1);
                this.pesos_ho = this.crearMatriz(this.salidas, this.ocultas);
                this.sesgo_o = this.crearMatriz(this.salidas, 1);
                this.tasaAprendizaje = 0.1;
            }
            crearMatriz(f, c) {
                let m = [];
                for (let i = 0; i < f; i++) {
                    m[i] = [];
                    for (let j = 0; j < c; j++) m[i][j] = this.rng() * 2 - 1;
                }
                return m;
            }
            sigmoide(x) {
                return 1 / (1 + Math.exp(-x));
            }
            dsigmoide(y) {
                return y * (1 - y);
            }
            predecir(input) {
                let h = [];
                for (let i = 0; i < this.ocultas; i++) {
                    let sum = 0;
                    for (let j = 0; j < this.entradas; j++) sum += input[j] * this.pesos_ih[i][j];
                    h[i] = this.sigmoide(sum + this.sesgo_h[i][0]);
                }
                let o = [];
                for (let i = 0; i < this.salidas; i++) {
                    let sum = 0;
                    for (let j = 0; j < this.ocultas; j++) sum += h[j] * this.pesos_ho[i][j];
                    o[i] = this.sigmoide(sum + this.sesgo_o[i][0]);
                }
                return o[0];
            }
            entrenar(input, target) {
                let h = [];
                for (let i = 0; i < this.ocultas; i++) {
                    let sum = 0;
                    for (let j = 0; j < this.entradas; j++) sum += input[j] * this.pesos_ih[i][j];
                    h[i] = this.sigmoide(sum + this.sesgo_h[i][0]);
                }
                let o = [];
                for (let i = 0; i < this.salidas; i++) {
                    let sum = 0;
                    for (let j = 0; j < this.ocultas; j++) sum += h[j] * this.pesos_ho[i][j];
                    o[i] = this.sigmoide(sum + this.sesgo_o[i][0]);
                }
                let err_o = [target - o[0]];
                let err_h = [];
                for (let i = 0; i < this.ocultas; i++) err_h[i] = err_o[0] * this.pesos_ho[0][i];
                let grad_o = err_o[0] * this.dsigmoide(o[0]) * this.tasaAprendizaje;
                for (let i = 0; i < this.ocultas; i++) this.pesos_ho[0][i] += grad_o * h[i];
                this.sesgo_o[0][0] += grad_o;
                for (let i = 0; i < this.ocultas; i++) {
                    let grad_h = err_h[i] * this.dsigmoide(h[i]) * this.tasaAprendizaje;
                    for (let j = 0; j < this.entradas; j++) this.pesos_ih[i][j] += grad_h * input[j];
                    this.sesgo_h[i][0] += grad_h;
                }
            }
        }

        function predecirHolt(valores, alfa = 0.3, beta = 0.2) {
            if (valores.length === 0) return 0;
            if (valores.length === 1) return Math.max(0, valores[0]);
            let nivel = valores[0];
            let tendencia = valores[1] - valores[0];
            for (let i = 1; i < valores.length; i++) {
                let nivelAnt = nivel;
                let tendAnt = tendencia;
                nivel = (alfa * valores[i]) + ((1 - alfa) * (nivelAnt + tendAnt));
                tendencia = (beta * (nivel - nivelAnt)) + ((1 - beta) * tendAnt);
            }
            return Math.max(0, nivel + tendencia);
        }

        const predecirHoltWinters = (valores, alfa = 0.3, beta = 0.2, gamma = 0.5, periodo = 7) => {
            if (valores.length < periodo * 2) return 0;
            const m = periodo;
            const N = valores.length;
            const mediaTotal = valores.reduce((sum, val) => sum + val, 0) / N;
            let estacionalidad = Array(m).fill(0);
            for (let i = 0; i < m; i++) {
                let sumaEstacion = 0;
                let count = 0;
                for (let j = i; j < N; j += m) {
                    sumaEstacion += valores[j];
                    count++;
                }
                estacionalidad[i] = (sumaEstacion / count) - mediaTotal;
            }
            let L_anterior = valores.slice(0, m).reduce((a, b) => a + b, 0) / m;
            const mediaPrimerCiclo = L_anterior;
            const mediaSegundoCiclo = valores.slice(m, 2 * m).reduce((a, b) => a + b, 0) / m;
            let T_anterior = (mediaSegundoCiclo - mediaPrimerCiclo) / m;
            for (let t = m; t < N; t++) {
                const yt = valores[t];
                const i_estacional = t % m;
                const L_old = L_anterior;
                const T_old = T_anterior;
                const S_old = estacionalidad[i_estacional];
                L_anterior = alfa * (yt - S_old) + (1 - alfa) * (L_old + T_old);
                T_anterior = beta * (L_anterior - L_old) + (1 - beta) * T_old;
                estacionalidad[i_estacional] = gamma * (yt - L_anterior) + (1 - gamma) * S_old;
            }
            const nextSeasonalIndex = N % m;
            const nextSeasonal = estacionalidad[nextSeasonalIndex];
            const prediction = L_anterior + T_anterior + nextSeasonal;
            return Math.max(0, prediction);
        };

        const predecirMovingAverage = (valores, periodo = 7) => {
            if (!valores || valores.length === 0) return 0;
            if (valores.length < periodo) {
                return valores.reduce((a, b) => a + b, 0) / valores.length;
            }
            const ultimosValores = valores.slice(valores.length - periodo);
            return ultimosValores.reduce((a, b) => a + b, 0) / periodo;
        };

        function calcularPrediccionGlobal(dias) {
            const ventasDiarias = dias.map(d => Number(d.total) || 0);
            const n = ventasDiarias.length;
            const registrados = dias.filter(d => !d.sinRegistro).length || n;
            if (registrados < 8) {
                return { estado: 'faltan-dias', minimo: 8, registros: registrados, dias: n };
            }
            const fechasRegistradas = dias.filter(d => !d.sinRegistro && /^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || ''))).map(d => String(d.fecha));
            const fechasValidas = fechasRegistradas.length ? fechasRegistradas : dias.map(d => String(d.fecha || '')).filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f));
            const ultimaFechaReg = fechasValidas.sort().pop() || '';
            const fechaPrediccion = ultimaFechaReg ? (sumarUnDiaISO(ultimaFechaReg) || '') : sumarUnDiaISO(formatearISO(new Date()));
            const prom = promedioLocal(ventasDiarias);
            if (ventasDiarias.every(v => v <= 0)) {
                return {
                    estado: 'sin-ventas', promedio: 0, dias: n,
                    diasConRegistro: registrados, diasSinRegistro: Math.max(0, n - registrados),
                    ultimoRegistro: ultimaFechaReg, fechaPrediccion, rangoMin: 0, rangoMax: 0
                };
            }
            const maxVenta = Math.max(...ventasDiarias, 1);
            const datosNorm = ventasDiarias.map(v => v / maxVenta);
            const VENTANA = Math.min(30, Math.max(4, Math.floor(datosNorm.length * 0.6)));
            let predRed = prom;
            if (datosNorm.length > VENTANA) {
                let red = new RedNeuronal(VENTANA, 10, 1, semillaDe(datosNorm, 1337 + n * 31));
                for (let epoca = 0; epoca < 1200; epoca++) {
                    for (let i = 0; i < datosNorm.length - VENTANA; i++) {
                        red.entrenar(datosNorm.slice(i, i + VENTANA), datosNorm[i + VENTANA]);
                    }
                }
                predRed = red.predecir(datosNorm.slice(-VENTANA)) * maxVenta;
            }
            const predHolt = predecirHolt(ventasDiarias, 0.3, 0.2);
            const hwDisponible = n >= 14;
            const predHoltWinters = hwDisponible ? predecirHoltWinters(ventasDiarias) : 0;
            const predMovingAverage = predecirMovingAverage(ventasDiarias, 10);
            const componentes = [
                { nombre: 'Red Neuronal', valor: predRed, peso: 0.5, disponible: true },
                { nombre: 'Suavizado Holt', valor: predHolt, peso: 0.2, disponible: true },
                { nombre: 'Holt-Winters', valor: predHoltWinters, peso: 0.15, disponible: hwDisponible },
                { nombre: 'Media Móvil', valor: predMovingAverage, peso: 0.15, disponible: true }
            ];
            const activos = componentes.filter(c => c.disponible);
            const pesoTotal = activos.reduce((s, c) => s + c.peso, 0);
            const predBase = activos.reduce((s, c) => s + c.valor * (c.peso / pesoTotal), 0);
            const diaSemanaManana = fechaPrediccion ? new Date(fechaPrediccion + 'T00:00:00').getDay() : new Date().getDay();
            let factorEstacional = 1.0;
            if (dias.length >= 14) {
                let sumDia = 0;
                let countDia = 0;
                let sumTotal = 0;
                let countTotal = 0;
                dias.forEach(d => {
                    const total = Number(d.total) || 0;
                    if (total <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(d.fecha || ''))) return;
                    const diaSem = new Date(d.fecha + 'T00:00:00').getDay();
                    sumTotal += total;
                    countTotal++;
                    if (diaSem === diaSemanaManana) {
                        sumDia += total;
                        countDia++;
                    }
                });
                if (countDia > 0 && countTotal > 0 && sumTotal > 0) {
                    factorEstacional = (sumDia / countDia) / (sumTotal / countTotal);
                }
            }
            const predFinal = predBase * factorEstacional;
            const pct = prom > 0 ? ((predFinal - prom) / prom) * 100 : 0;
            const difModelos = Math.abs(predRed - predHolt);
            const acuerdo = Math.max(0, Math.min(100, 100 - ((difModelos / (predBase || 1)) * 100)));
            const valoresModelos = activos.map(c => Math.max(0, c.valor * factorEstacional));
            const rangoMin = valoresModelos.length ? Math.min(...valoresModelos) : 0;
            const rangoMax = valoresModelos.length ? Math.max(...valoresModelos) : 0;
            return {
                estado: 'ok',
                dias: n,
                diasConRegistro: registrados,
                diasSinRegistro: Math.max(0, n - registrados),
                ultimoRegistro: ultimaFechaReg,
                fechaPrediccion,
                promedio: prom,
                predFinal,
                pct,
                acuerdo,
                factorEstacional,
                rangoMin,
                rangoMax,
                componentes: componentes.map(c => ({
                    nombre: c.nombre,
                    valor: c.valor,
                    peso: c.disponible ? c.peso / pesoTotal : 0,
                    disponible: c.disponible
                }))
            };
        }

        function predecirProducto(hist) {
            let diasConStock = hist.filter(d => !d.sinStockTodoElDia);
            let ventasValidas = diasConStock
                .filter(d => !d.agotado || d.renovacionDiaria)
                .map(d => Math.max(0, d.vendido));
            if (ventasValidas.length === 0) {
                ventasValidas = diasConStock.map(d => Math.max(0, d.vendido));
            }
            if (ventasValidas.length === 0) {
                return { pred: 0, conf: 'Baja', sinHistorialOperativo: true };
            }
            if (ventasValidas.length < 4) {
                return {
                    pred: Math.max(0, Math.round(promedioLocal(ventasValidas))),
                    conf: 'Baja',
                    sinHistorialOperativo: false
                };
            }
            const maxV = Math.max(...ventasValidas, 1);
            const norm = ventasValidas.map(v => v / maxV);
            const VENT = Math.min(10, Math.max(3, Math.floor(norm.length * 0.5)));
            let predRed = promedioLocal(ventasValidas);
            if (norm.length > VENT) {
                let red = new RedNeuronal(VENT, 8, 1, semillaDe(norm, 7919 + norm.length * 17));
                for (let ep = 0; ep < 500; ep++) {
                    for (let i = 0; i < norm.length - VENT; i++) {
                        red.entrenar(norm.slice(i, i + VENT), norm[i + VENT]);
                    }
                }
                predRed = red.predecir(norm.slice(-VENT)) * maxV;
            }
            const predHolt = predecirHolt(ventasValidas, 0.3, 0.2);
            const predFinal = (predRed * 0.5) + (predHolt * 0.5);
            const dif = Math.abs(predRed - predHolt);
            const conf = dif < maxV * 0.2 ? 'Alta' : (dif < maxV * 0.4 ? 'Media' : 'Baja');
            return {
                pred: Math.max(0, Math.round(predFinal)),
                conf,
                sinHistorialOperativo: false
            };
        }

        return { calcularPrediccionGlobal, predecirProducto };
    }

    function obtenerMotorLocal() {
        if (!motorLocal) motorLocal = crearMotorPredictivo();
        return motorLocal;
    }

    function obtenerMotorWorker() {
        if (motorWorker) return motorWorker;
        if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
            return null;
        }
        try {
            const codigo = `const motor = (${crearMotorPredictivo.toString()})();
self.onmessage = function (evento) {
    const datos = evento.data || {};
    try {
        let resultado;
        if (datos.tipo === 'analizar') {
            resultado = {
                prediccion: motor.calcularPrediccionGlobal(datos.dias || []),
                productos: (datos.productos || []).reduce(function (mapa, item) {
                    mapa[item.clave] = motor.predecirProducto(item.dias || []);
                    return mapa;
                }, {})
            };
        } else {
            throw new Error('Tarea desconocida');
        }
        self.postMessage({ id: datos.id, ok: true, resultado: resultado });
    } catch (error) {
        self.postMessage({
            id: datos.id,
            ok: false,
            error: error && error.message ? error.message : String(error)
        });
    }
};`;
            const url = URL.createObjectURL(new Blob([codigo], { type: 'text/javascript' }));
            const worker = new Worker(url);
            let secuencia = 0;
            const pendientes = new Map();
            worker.onmessage = evento => {
                const msg = evento.data;
                if (!msg || !pendientes.has(msg.id)) return;
                const pendiente = pendientes.get(msg.id);
                pendientes.delete(msg.id);
                if (msg.ok) pendiente.resolve(msg.resultado);
                else pendiente.reject(new Error(msg.error || 'Error en el motor predictivo'));
            };
            worker.onerror = evento => {
                const error = new Error(evento.message || 'Fallo del motor en segundo plano');
                pendientes.forEach(p => p.reject(error));
                pendientes.clear();
                URL.revokeObjectURL(url);
                motorWorker = null;
            };
            motorWorker = {
                ejecutar(datos) {
                    return new Promise((resolve, reject) => {
                        const id = ++secuencia;
                        pendientes.set(id, { resolve, reject });
                        worker.postMessage(Object.assign({}, datos, { id }));
                    });
                }
            };
            return motorWorker;
        } catch (e) {
            return null;
        }
    }

    function ejecutarMotorLocal(payload) {
        const local = obtenerMotorLocal();
        const productos = {};
        payload.productos.forEach(item => {
            productos[item.clave] = local.predecirProducto(item.dias);
        });
        return {
            prediccion: local.calcularPrediccionGlobal(payload.dias),
            productos
        };
    }

    async function ejecutarAnalisisPredictivo(payload) {
        const worker = obtenerMotorWorker();
        if (worker) {
            try {
                return await worker.ejecutar(Object.assign({ tipo: 'analizar' }, payload));
            } catch (e) {
                motorWorker = null;
            }
        }
        return ejecutarMotorLocal(payload);
    }

    function cargarAlmacenActivo() {
        almacenActivo = !!(Core.almacenActivo && Core.almacenActivo());
        almacenProductos = [];
        almacenPorClave = {};
        if (!almacenActivo) return;
        return Core.almacenProductos(db).then(lista => {
            almacenProductos = Array.isArray(lista) ? lista : [];
            almacenProductos.forEach(p => {
                const clave = claveProducto(p);
                if (!clave) return;
                const cantidad = num(p.cantidad);
                const precio = num(p.precio);
                const costo = (p.costo !== undefined && p.costo !== null && p.costo !== '') ? num(p.costo) : precio;
                if (!almacenPorClave[clave]) {
                    almacenPorClave[clave] = { id: idProducto(p), nombre: String(p.nombre || '').trim(), cantidad, precio, costo };
                } else {
                    almacenPorClave[clave].cantidad += cantidad;
                    almacenPorClave[clave].nombre = String(p.nombre || '').trim();
                }
            });
        });
    }

    function firmaAlmacen() {
        return almacenActivo
            ? '|alm:' + Object.keys(almacenPorClave).sort().map(k => `${k}:${almacenPorClave[k].nombre}:${almacenPorClave[k].cantidad.toFixed(2)}`).join(',')
            : '';
    }

    async function cargarYProcesarDatos() {
        const raw = await Core.dbGetAll(db);
        todosLosDias = raw
            .filter(r => r.items && r.items.length > 0)
            .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        await cargarAlmacenActivo();
        firmaDiasActual = firmaRegistros(raw);
        firmaDatosActual = firmaDiasActual + firmaAlmacen();
        historialProductos = {};
        productosActivosSet = new Set();
        if (todosLosDias.length === 0) return;
        const ultimoDiaReg = todosLosDias[todosLosDias.length - 1];
        ultimoDiaReg.items.forEach(p => {
            const clave = claveProducto(p);
            if (clave) productosActivosSet.add(clave);
        });
        todosLosDias.forEach(dia => {
            dia.items.forEach(p => {
                const clave = claveProducto(p);
                if (!clave) return;
                if (!historialProductos[clave]) {
                    historialProductos[clave] = {
                        id: idProducto(p),
                        nombreReal: String(p.nombre || '').trim(),
                        dias: [],
                        activo: productosActivosSet.has(clave)
                    };
                }
                historialProductos[clave].id = idProducto(p);
                historialProductos[clave].nombreReal = String(p.nombre || '').trim();
                const inicio = num(p.inicio);
                const entradas = num(p.entradas);
                const mermas = num(p.mermas);
                const final = num(p.final);
                const vendido = calcularVendido(p);
                const stockDisponible = inicio + entradas - mermas;
                const sinStockTodoElDia = (stockDisponible <= 0 && final <= 0 && vendido <= 0);
                const agotado = (final === 0 && stockDisponible > 0);
                historialProductos[clave].dias.push({
                    fecha: dia.fecha,
                    inicio: inicio,
                    entradas: entradas,
                    final: final,
                    vendido: vendido,
                    ventas: vendido * num(p.precio),
                    ganancia: calcularGanancia(p),
                    mermas: mermas,
                    precio: num(p.precio),
                    costo: calcularCosto(p),
                    agotado: agotado,
                    sinStockTodoElDia: sinStockTodoElDia,
                    renovacionDiaria: false,
                    stockDisponible: stockDisponible
                });
            });
        });
        Object.keys(historialProductos).forEach(clave => {
            const prod = historialProductos[clave];
            const diasConOferta = prod.dias.filter(d => !d.sinStockTodoElDia);
            if (diasConOferta.length < 3) return;
            const diasAgotados = diasConOferta.filter(d => d.agotado && d.vendido > 0).length;
            const diasSinStockInicial = diasConOferta.filter(d => d.inicio === 0 && d.entradas > 0 && d.vendido > 0).length;
            if (diasAgotados / diasConOferta.length >= 0.7 || diasSinStockInicial / diasConOferta.length >= 0.7) {
                prod.dias.forEach(d => {
                    d.renovacionDiaria = true;
                });
            }
        });
    }

    function textoDesdeHtml(html) {
        const div = document.createElement('div');
        div.innerHTML = String(html == null ? '' : html);
        return (div.textContent || '').replace(/\s+/g, ' ').trim();
    }

    function csvCampo(v) {
        const s = celdaCsvSegura(v);
        return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    function buscarItemEnDia(fecha, producto) {
        if (!fecha || !producto) return null;
        const dia = todosLosDias.find(d => d.fecha === fecha);
        if (!dia) return null;
        const norm = normalizarNombre(producto);
        return (dia.items || []).find(p => normalizarNombre(p.nombre) === norm) || null;
    }

    function enlaceEdicion(fecha, producto, pid) {
        if (!fecha) return '';
        const params = new URLSearchParams();
        params.set('fecha', fecha);
        const idValido = idProducto(pid);
        if (idValido !== null) params.set('id', String(idValido));
        else if (producto) {
            const item = buscarItemEnDia(fecha, producto);
            const idItem = idProducto(item);
            if (idItem !== null) params.set('id', String(idItem));
            else params.set('producto', producto);
        }
        return ` <a class="audit-link" href="index.html?${params.toString()}">Editar</a>`;
    }

    function obtenerItemsAuditoriaFiltrados() {
        if (!auditoriaActual || !auditoriaActual.items) return [];
        const buscador = document.getElementById('auditSearch');
        const selector = document.getElementById('auditFilter');
        const consulta = normalizarNombre(buscador ? buscador.value : '');
        const tokens = consulta.split(/\s+/).filter(Boolean);
        const severidad = selector ? selector.value : 'todos';
        return auditoriaActual.items.filter(it => {
            if (severidad !== 'todos' && it.tipo !== severidad) return false;
            if (tokens.length && !tokens.every(t => it.buscar.includes(t))) return false;
            return true;
        });
    }

    function pintarAuditoria() {
        const ul = document.getElementById('auditList');
        const info = document.getElementById('auditFilterInfo');
        const btn = document.getElementById('btnExportAudit');
        if (!ul) return;
        const registro = auditoriaActual;
        if (!registro || !registro.items.length) {
            const esInicial = !!(registro && registro.mensajeInicial);
            const mensaje = esInicial
                ? registro.mensajeInicial
                : (registro && registro.rango
                    ? `✅ Todo en orden${registro.rango > 1 ? ` en los últimos ${registro.rango} días` : ''}. No hay errores lógicos, saltos de precios ni anomalías de stock.`
                    : 'Sin datos para auditar.');
            ul.innerHTML = `<li><span>${escapeHtml(mensaje)}</span> <span class="${esInicial ? 'text-yellow' : 'text-green'}">${esInicial ? 'Faltan datos' : 'Excelente'}</span></li>`;
            if (info) info.textContent = esInicial ? 'Sin datos suficientes' : '0 hallazgo(s)';
            if (btn) btn.disabled = true;
            return;
        }
        const filtrados = obtenerItemsAuditoriaFiltrados();
        if (!filtrados.length) {
            ul.innerHTML = '<li><span>Sin resultados con los filtros aplicados.</span> <span class="text-yellow">Filtros</span></li>';
            if (info) info.textContent = `0 de ${registro.items.length} hallazgo(s)`;
            if (btn) btn.disabled = true;
            return;
        }
        const maxItems = 150;
        const visibles = filtrados.slice(0, maxItems);
        let html = visibles.map(item => item.html).join('');
        if (filtrados.length > maxItems) {
            html += `<li><span>ℹ Se muestran ${maxItems} de ${filtrados.length} hallazgos. Reduce el periodo o usa los filtros para ver el detalle.</span> <span class="text-yellow">Resumen</span></li>`;
        }
        ul.innerHTML = html;
        if (info) info.textContent = filtrados.length > maxItems
            ? `Mostrando ${maxItems} de ${filtrados.length} hallazgo(s)`
            : `${filtrados.length} hallazgo(s)${filtrados.length !== registro.items.length ? ` de ${registro.items.length}` : ''}`;
        if (btn) btn.disabled = false;
    }

    function exportarAuditoriaCSV() {
        const filtrados = obtenerItemsAuditoriaFiltrados();
        if (!filtrados.length) return;
        const filas = [['Fecha', 'Severidad', 'Producto', 'Hallazgo', 'Etiqueta']];
        filtrados.forEach(it => {
            filas.push([it.fecha || '', it.tipo === 'critica' ? 'Crítico' : 'Alerta', it.producto || '', it.texto, it.etiqueta]);
        });
        const csv = '\uFEFF' + filas.map(fila => fila.map(csvCampo).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `auditoria_${Core.hoyISO()}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function renderAuditoria() {
        const badge = document.getElementById('auditStatus');
        const selector = document.getElementById('auditRange');
        const rango = Math.max(1, Number(selector && selector.value) || 7);
        if (badge) {
            badge.className = 'status-badge warning';
            badge.textContent = 'Analizando...';
        }
        if (todosLosDias.length < 2) {
            auditoriaActual = { items: [], criticas: 0, medias: 0, rango, mensajeInicial: 'No hay suficientes datos históricos para auditar de forma estadística.' };
            pintarAuditoria();
            if (badge) {
                badge.className = 'status-badge warning';
                badge.textContent = 'Faltan datos';
            }
            return;
        }
        const finISO = todosLosDias[todosLosDias.length - 1].fecha;
        const mapaDias = new Map(todosLosDias.map(d => [d.fecha, d]));
        const diasRango = [];
        const faltantes = [];
        for (let i = 0; i < rango; i++) {
            const fecha = restarDias(finISO, rango - 1 - i);
            const dia = mapaDias.get(fecha);
            if (dia) diasRango.push(dia); else faltantes.push(fecha);
        }
        const totalesDia = new Map();
        todosLosDias.forEach(d => {
            const items = d.items || [];
            totalesDia.set(d.fecha, items.reduce((sum, p) => sum + (Math.max(0, calcularVendido(p)) * num(p.precio)), 0));
        });
        let criticas = 0;
        let medias = 0;
        const itemsCriticos = [];
        const itemsMedios = [];
        const descuadres = new Map();
        function agregar(tipo, fecha, producto, categoria, contenido, etiqueta, clase, pid) {
            const productoTexto = producto || '';
            const itemDia = pid === undefined ? buscarItemEnDia(fecha, productoTexto) : null;
            const idFinal = pid !== undefined ? pid : (itemDia ? idProducto(itemDia) : null);
            const claveItem = itemDia ? claveProducto(itemDia) : '';
            const nombreActual = (claveItem && historialProductos[claveItem] && historialProductos[claveItem].nombreReal) || '';
            const html = `<li><span class="audit-content">${fecha ? `<span class="audit-date">${escapeHtml(fecha)}</span> ` : ''}${contenido}${enlaceEdicion(fecha, productoTexto, idFinal)}</span> <span class="audit-tag ${clase}">${escapeHtml(etiqueta)}</span></li>`;
            const texto = textoDesdeHtml(contenido);
            const item = {
                tipo, fecha: fecha || '', producto: productoTexto, categoria: categoria || '',
                id: idFinal === undefined ? null : idFinal,
                etiqueta, clase, texto, html,
                buscar: normalizarNombre([
                    productoTexto, nombreActual,
                    idFinal !== null && idFinal !== undefined ? '#' + idFinal : '',
                    etiqueta, texto
                ].join(' '))
            };
            if (tipo === 'critica') {
                criticas++;
                itemsCriticos.push(item);
            } else {
                medias++;
                itemsMedios.push(item);
            }
        }
        if (faltantes.length > 0) {
            const lista = faltantes.map(f => formatearFechaEs(f)).join(', ');
            agregar('media', '', '', 'calendario', `📅 <strong>Días sin registro</strong>: faltan ${faltantes.length} día(s) en el periodo (${lista}).`, 'Faltan días', 'text-yellow');
        }
        diasRango.forEach(diaHoy => {
            const totalHoy = totalesDia.get(diaHoy.fecha) || 0;
            const diaAyer = mapaDias.get(restarDias(diaHoy.fecha, 1)) || null;
            const totalAyer = diaAyer ? (totalesDia.get(diaAyer.fecha) || 0) : 0;
            const diaSinVentas = totalHoy === 0;
            const itemsHoy = diaHoy.items || [];
            if (diaSinVentas) {
                const cuadrado = itemsHoy.length > 0 && itemsHoy.every(p => num(p.inicio) + num(p.entradas) - num(p.mermas) === num(p.final));
                const mensaje = cuadrado
                    ? '<strong>Día sin ventas registradas</strong>: los conteos finales coinciden con el stock disponible.'
                    : '<strong>Día sin ventas registradas</strong>: además hay diferencias entre el stock disponible y el conteo final.';
                agregar('media', diaHoy.fecha, '', 'general', mensaje, 'Sin ventas', 'text-yellow');
            } else if (diaAyer && totalAyer > 50 && totalHoy < totalAyer * 0.5) {
                agregar('media', diaHoy.fecha, '', 'general', `<strong>Ventas globales muy bajas</strong>: hoy (${formatoMoneda(totalHoy)}) es mucho menor que el día anterior (${formatoMoneda(totalAyer)}, ${formatearFechaEs(diaAyer.fecha)}).`, 'Revisar', 'text-yellow');
            }
            itemsHoy.forEach(p => {
                const nombreRaw = String(p.nombre == null ? '' : p.nombre).trim() || 'Sin nombre';
                const nombre = escapeHtml(nombreRaw);
                const pidActual = idProducto(p);
                const clave = claveProducto(p);
                const hist = historialProductos[clave]?.dias || [];
                const histPasado = hist.filter(d => d.fecha < diaHoy.fecha);
                const inicioHoy = num(p.inicio);
                const entradasHoy = num(p.entradas);
                const mermasHoy = num(p.mermas);
                const finalHoy = num(p.final);
                const vendidoHoy = calcularVendido(p);
                const precioHoy = num(p.precio);
                const costoHoy = calcularCosto(p);
                const stockBaseHoy = inicioHoy + entradasHoy;
                const sinStockHoy = (inicioHoy === 0 && entradasHoy === 0 && finalHoy === 0);
                if (vendidoHoy < 0) {
                    agregar('critica', diaHoy.fecha, nombreRaw, 'datos', `🔴 <strong>${nombre}</strong>: Vendido negativo (${vendidoHoy}).`, 'Error Crítico', 'text-red');
                }
                if (costoHoy >= precioHoy && precioHoy > 0) {
                    agregar('critica', diaHoy.fecha, nombreRaw, 'margen', `🟡 <strong>${nombre}</strong>: Costo (${formatoMoneda(costoHoy)}) igual/mayor al precio (${formatoMoneda(precioHoy)}).`, 'Margen ≤ 0', 'text-red');
                } else if (precioHoy > 0 && costoHoy > 0 && costoHoy < precioHoy * 0.1) {
                    agregar('media', diaHoy.fecha, nombreRaw, 'costo', `🟢 <strong>${nombre}</strong>: Margen >90% (Costo ${formatoMoneda(costoHoy)} vs Precio ${formatoMoneda(precioHoy)}). ¿Faltó un dígito en el costo?`, 'Revisar Costo', 'text-yellow');
                }
                if (histPasado.length >= 1) {
                    const ultimoDiaHist = histPasado[histPasado.length - 1];
                    if (inicioHoy !== ultimoDiaHist.final) {
                        const diff = inicioHoy - ultimoDiaHist.final;
                        const signo = diff > 0 ? `+${diff}` : `${diff}`;
                        const reg = descuadres.get(clave) || { count: 0, id: pidActual, nombre: nombreRaw, nombreHtml: nombre, fecha: diaHoy.fecha, detalle: '' };
                        reg.count++;
                        reg.id = pidActual;
                        reg.fecha = diaHoy.fecha;
                        reg.nombre = nombreRaw;
                        reg.nombreHtml = nombre;
                        reg.detalle = `último: cerró con ${ultimoDiaHist.final} uds (${escapeHtml(ultimoDiaHist.fecha)}) e inicia con ${inicioHoy} uds (${signo})`;
                        descuadres.set(clave, reg);
                    }
                    if (ultimoDiaHist.precio > 0 && precioHoy > 0) {
                        const varPrecio = Math.abs(precioHoy - ultimoDiaHist.precio) / ultimoDiaHist.precio;
                        if (varPrecio >= 0.15) {
                            agregar('media', diaHoy.fecha, nombreRaw, 'precio', `🏷 <strong>${nombre}</strong>: Salto brusco en precio de ${formatoMoneda(ultimoDiaHist.precio)} a ${formatoMoneda(precioHoy)} (${(varPrecio * 100).toFixed(0)}%).`, 'Revisar Precio', 'text-yellow');
                        }
                    }
                    if (ultimoDiaHist.costo > 0 && costoHoy > 0) {
                        const varCosto = Math.abs(costoHoy - ultimoDiaHist.costo) / ultimoDiaHist.costo;
                        if (varCosto >= 0.15) {
                            agregar('media', diaHoy.fecha, nombreRaw, 'costo', `🧾 <strong>${nombre}</strong>: Salto brusco en costo de ${formatoMoneda(ultimoDiaHist.costo)} a ${formatoMoneda(costoHoy)} (${(varCosto * 100).toFixed(0)}%).`, 'Revisar Costo', 'text-yellow');
                        }
                    }
                    const tuvoVentasPrevias = histPasado.some(d => d.vendido > 0);
                    if (ultimoDiaHist.agotado && !ultimoDiaHist.renovacionDiaria && tuvoVentasPrevias && inicioHoy === 0 && entradasHoy === 0) {
                        agregar('critica', diaHoy.fecha, nombreRaw, 'stock', `🚨 <strong>${nombre}</strong>: Se agotó anteriormente y sigue sin entradas.`, 'Reabastecer', 'text-red');
                    }
                }
                if (mermasHoy > 0) {
                    const pctMerma = stockBaseHoy > 0 ? (mermasHoy / stockBaseHoy) * 100 : 100;
                    const mermasHist = histPasado.map(d => d.mermas).filter(m => m > 0);
                    const promMermas = promedio(mermasHist);
                    const sdMermas = desviacionEstandar(mermasHist);
                    if (stockBaseHoy > 0 && mermasHoy > stockBaseHoy) {
                        agregar('critica', diaHoy.fecha, nombreRaw, 'merma', `🗑 <strong>${nombre}</strong>: Mermas (${mermasHoy}) superan el stock disponible (${stockBaseHoy}).`, 'Error Mermas', 'text-red');
                    } else if ((stockBaseHoy >= 5 && pctMerma >= 20) || (sdMermas > 0 && mermasHoy > promMermas + 2 * sdMermas) || (promMermas > 0 && mermasHoy >= promMermas * 3 && mermasHoy >= 3)) {
                        agregar('media', diaHoy.fecha, nombreRaw, 'merma', `⚠ <strong>${nombre}</strong>: Merma anormal (${mermasHoy} uds · ${pctMerma.toFixed(0)}% del stock${promMermas > 0 ? `, prom: ${promMermas.toFixed(1)}` : ''}).`, 'Revisar Merma', 'text-yellow');
                    }
                }
                if (entradasHoy > 0 && histPasado.length >= 2) {
                    const entradasHist = histPasado.map(d => d.entradas).filter(e => e > 0);
                    if (entradasHist.length >= 2) {
                        const promEntradas = promedio(entradasHist);
                        const sdEntradas = desviacionEstandar(entradasHist);
                        if ((sdEntradas > 0 && entradasHoy > promEntradas + 2 * sdEntradas && entradasHoy >= 10) || (promEntradas > 0 && entradasHoy >= promEntradas * 2.5 && entradasHoy >= 10)) {
                            agregar('media', diaHoy.fecha, nombreRaw, 'entrada', `🚚 <strong>${nombre}</strong>: Entrada atípica (${entradasHoy} uds vs prom. habitual ${promEntradas.toFixed(1)} uds).`, 'Revisar Entrada', 'text-yellow');
                        }
                    }
                }
                if (vendidoHoy >= 0 && !diaSinVentas && !sinStockHoy) {
                    const ventasPasadas = histPasado.filter(d => !d.sinStockTodoElDia).map(d => d.vendido);
                    if (ventasPasadas.length >= 5) {
                        const promVentas = promedio(ventasPasadas);
                        const sdVentas = desviacionEstandar(ventasPasadas);
                        const difVenta = vendidoHoy - promVentas;
                        if (sdVentas > 0 && difVenta > 0 && vendidoHoy > promVentas + 2.5 * sdVentas && vendidoHoy >= promVentas * 1.8 && difVenta >= 4) {
                            agregar('media', diaHoy.fecha, nombreRaw, 'venta', `🤔 <strong>${nombre}</strong>: Venta inusualmente alta (${vendidoHoy} uds vs prom. ${promVentas.toFixed(1)}). Revisa si fue un error de tipeo.`, 'Revisar Venta', 'text-yellow');
                        } else if (sdVentas > 0 && difVenta < 0 && vendidoHoy < promVentas - 2.5 * sdVentas && vendidoHoy <= promVentas * 0.45 && Math.abs(difVenta) >= 4) {
                            agregar('media', diaHoy.fecha, nombreRaw, 'venta', `🤔 <strong>${nombre}</strong>: Venta inusualmente baja (${vendidoHoy} uds vs prom. ${promVentas.toFixed(1)}). Revisa si fue un error de tipeo.`, 'Revisar Venta', 'text-yellow');
                        }
                    }
                }
            });
        });
        descuadres.forEach(reg => {
            const etiqueta = reg.count > 1 ? `Descuadre Stock (${reg.count})` : 'Descuadre Stock';
            const detalle = reg.detalle.charAt(0).toUpperCase() + reg.detalle.slice(1);
            const texto = reg.count > 1
                ? `📦 <strong>${reg.nombreHtml}</strong>: Descuadre de arrastre en ${reg.count} día(s) del periodo. ${detalle}.`
                : `📦 <strong>${reg.nombreHtml}</strong>: Descuadre de arrastre. ${detalle}.`;
            agregar('critica', reg.fecha, reg.nombre, 'stock', texto, etiqueta, 'text-red', reg.id);
        });
        const items = [...itemsCriticos.reverse(), ...itemsMedios.reverse()];
        auditoriaActual = { items, criticas, medias, rango, mensajeInicial: '' };
        pintarAuditoria();
        const contenedor = document.querySelector('.audit-list-wrap');
        if (contenedor) contenedor.scrollTop = 0;
        if (criticas === 0 && medias === 0) {
            if (badge) { badge.className = 'status-badge ok'; badge.textContent = 'Sin Errores'; }
        } else if (badge) {
            badge.className = criticas > 0 ? 'status-badge danger' : 'status-badge warning';
            badge.textContent = criticas > 0
                ? `¡${criticas} Errores${medias ? ` · ${medias} Alertas` : ''}!`
                : `${medias} Alertas`;
        }
    }

    function pintarValor(id, principal, detalle) {
        const el = document.getElementById(id);
        if (!el) return;
        el.replaceChildren();
        el.appendChild(document.createTextNode(principal));
        if (detalle) {
            el.appendChild(document.createElement('br'));
            const span = document.createElement('span');
            span.className = 'metric-sub';
            span.textContent = detalle;
            el.appendChild(span);
        }
    }

    function formatearFechaCorta(iso) {
        return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? formatearFechaEs(iso) : '';
    }

    function renderPrediccion(resultado, productos) {
        const nota = document.getElementById('predDesglose');
        if (!resultado || resultado.estado === 'faltan-dias') {
            pintarValor('predPromedio', '—', '');
            document.getElementById('predTendencia').textContent = `Faltan datos (mín. ${resultado && resultado.minimo ? resultado.minimo : 8} días)`;
            pintarValor('predTotal', '—', '');
            pintarValor('predUnidades', '—', '');
            pintarValor('predRango', '—', '');
            if (nota) nota.innerHTML = '<p class="pred-status">Se necesitan al menos 8 días registrados para calcular la predicción.</p>';
            return;
        }
        const clavesProductos = productos && typeof productos === 'object' ? Object.keys(productos) : [];
        const unidades = clavesProductos.reduce((s, clave) => s + Math.max(0, Number(productos[clave] && productos[clave].pred) || 0), 0);
        const fechaPred = formatearFechaCorta(resultado.fechaPrediccion);
        const detalleFecha = fechaPred ? `Estimado para ${fechaPred}` : 'Estimado para el próximo día';
        if (resultado.estado === 'sin-ventas') {
            pintarValor('predPromedio', formatoMoneda(0), `Promedio diario (${resultado.dias} días del periodo)`);
            document.getElementById('predTendencia').textContent = 'Sin ventas registradas';
            pintarValor('predTotal', formatoMoneda(0), detalleFecha);
            pintarValor('predUnidades', '0 uds', 'Suma de productos activos');
            pintarValor('predRango', `${formatoMoneda(0)} – ${formatoMoneda(0)}`, 'Mín. y máx. de los modelos');
            if (nota) nota.innerHTML = '<p class="pred-status">No hay ventas registradas en el periodo; la predicción es cero.</p>';
            return;
        }
        const pct = resultado.pct;
        const tendenciaTxt = pct > 3 ? `Alza ▲ (+${pct.toFixed(1)}%)` : (pct < -3 ? `Caída ▼ (${pct.toFixed(1)}%)` : 'Estable ➡');
        const nivel = resultado.acuerdo > 85 ? 'alta' : (resultado.acuerdo > 60 ? 'media' : 'baja');
        pintarValor('predPromedio', formatoMoneda(resultado.promedio), `Promedio diario (${resultado.dias} días del periodo${resultado.diasSinRegistro ? `, ${resultado.diasSinRegistro} sin registro` : ''})`);
        pintarValor('predTendencia', tendenciaTxt, `Coincidencia entre modelos: ${resultado.acuerdo.toFixed(0)}% (${nivel})`);
        pintarValor('predTotal', formatoMoneda(resultado.predFinal), detalleFecha);
        pintarValor('predUnidades', `${unidades} uds`, `${clavesProductos.length} producto(s) activo(s)`);
        pintarValor('predRango', `${formatoMoneda(resultado.rangoMin)} – ${formatoMoneda(resultado.rangoMax)}`, 'Mín. y máx. de los modelos');
        if (nota) {
            const filas = (resultado.componentes || []).map(c => {
                if (!c.disponible) {
                    return `<div class="breakdown-row breakdown-off"><span>- ${escapeHtml(c.nombre)} (no disponible, mínimo 14 días):</span> <strong>—</strong></div>`;
                }
                return `<div class="breakdown-row"><span>- ${escapeHtml(c.nombre)} (${(c.peso * 100).toFixed(0)}%):</span> <strong>${formatoMoneda(c.valor)}</strong></div>`;
            }).join('');
            const extras = [];
            if (resultado.diasSinRegistro > 0) {
                extras.push(`<div class="breakdown-row breakdown-off"><span>- Días sin registro (cubiertos con 0):</span> <strong>${resultado.diasSinRegistro}</strong></div>`);
            }
            const fechaUlt = formatearFechaCorta(resultado.ultimoRegistro);
            if (fechaUlt) {
                extras.push(`<div class="breakdown-row breakdown-off"><span>- Datos hasta:</span> <strong>${fechaUlt}</strong></div>`);
            }
            nota.innerHTML = `<div class="breakdown">
                <strong>🤖 Desglose del ensemble:</strong>
                ${filas}
                <div class="breakdown-row"><span>- Factor estacional:</span> <strong>x${resultado.factorEstacional.toFixed(2)}</strong></div>
                ${extras.join('')}
                <div class="breakdown-row breakdown-total"><span>- Predicción final:</span> <strong>${formatoMoneda(resultado.predFinal)}</strong></div>
                <div class="breakdown-note">El peso se reparte solo entre los modelos disponibles y se ajusta por estacionalidad semanal. La coincidencia mide la proximidad entre la red y Holt; no es una probabilidad.</div>
            </div>`;
        }
    }

    function renderInversiones(prediccionesPorClave) {
        const tbodyInv = document.querySelector('#tablaInvertir tbody');
        const tbodyEvitar = document.querySelector('#tablaEvitar tbody');
        const btnVerTodos = document.getElementById('btnVerTodosInvertir');
        const hint = document.getElementById('investAlmacenHint');
        if (hint) {
            if (almacenActivo) {
                const totalU = Object.keys(almacenPorClave).reduce((s, k) => s + num(almacenPorClave[k].cantidad), 0);
                hint.textContent = almacenProductos.length
                    ? `Almacén activo: ${Object.keys(almacenPorClave).length} producto(s), ${totalU.toFixed(0)} u disponibles`
                    : 'Almacén activo sin productos';
                hint.hidden = false;
            } else {
                hint.hidden = true;
                hint.textContent = '';
            }
        }
        if (todosLosDias.length < 8) {
            analisisInversiones = [];
            tbodyInv.innerHTML = '<tr><td colspan="7" class="empty-cell">Faltan datos históricos (mín. 8 días).</td></tr>';
            tbodyEvitar.innerHTML = '<tr><td colspan="3" class="empty-cell">Faltan datos históricos (mín. 8 días).</td></tr>';
            if (btnVerTodos) btnVerTodos.hidden = true;
            return;
        }
        const analisis = [];
        Object.keys(historialProductos).forEach(clave => {
            const prod = historialProductos[clave];
            if (!prod.activo || prod.dias.length === 0) return;
            const ultimoDia = prod.dias[prod.dias.length - 1];
            const margen = ultimoDia.precio - ultimoDia.costo;
            const esRenovacion = prod.dias.some(d => d.renovacionDiaria);
            const sinStockActual = (ultimoDia.final === 0 && ultimoDia.stockDisponible <= 0);
            const agotadoHoy = (ultimoDia.agotado || sinStockActual);
            const diasOperativos = prod.dias.filter(d => !d.sinStockTodoElDia);
            const promUnidadesHist = diasOperativos.length > 0
                ? promedio(diasOperativos.map(d => Math.max(0, d.vendido)))
                : 0;
            const prediccion = (prediccionesPorClave && prediccionesPorClave[clave])
                || obtenerMotorLocal().predecirProducto(prod.dias.map(d => ({
                    vendido: d.vendido,
                    sinStockTodoElDia: d.sinStockTodoElDia,
                    agotado: d.agotado,
                    renovacionDiaria: d.renovacionDiaria
                })));
            const gananciaEsperada = prediccion.pred * margen;
            const penalizado = agotadoHoy && !esRenovacion;
            const gananciaAjustada = gananciaEsperada * (penalizado ? 0.5 : 1);
            const stockAlmacen = almacenActivo
                ? Math.max(0, num(almacenPorClave[clave] && almacenPorClave[clave].cantidad))
                : 0;
            const predUnidades = Math.max(0, Math.round(prediccion.pred));
            let sugerencia = 'Comprar cantidad normal';
            if (agotadoHoy && !esRenovacion) {
                sugerencia = 'Reabastecer stock';
            } else if (prediccion.pred > promUnidadesHist * 1.2) {
                sugerencia = '¡Comprar MÁS!';
            } else if (prediccion.pred < promUnidadesHist * 0.8) {
                sugerencia = 'Comprar MENOS';
            }
            let unidadesSugeridas = Math.max(1, predUnidades);
            if (almacenActivo && stockAlmacen > 0) {
                unidadesSugeridas = Math.max(0, predUnidades - stockAlmacen);
                if (unidadesSugeridas === 0) {
                    sugerencia = (predUnidades > 0 && stockAlmacen >= predUnidades) ? 'Cubierto por almacén' : 'No comprar';
                } else if (agotadoHoy && !esRenovacion) {
                    sugerencia = 'Reponer con almacén';
                }
            }
            analisis.push({
                id: prod.id,
                clave,
                nombre: prod.nombreReal,
                margen: margen,
                precioCosto: ultimoDia.costo,
                precioVenta: ultimoDia.precio,
                promUnidadesHist: promUnidadesHist,
                predUnidades: prediccion.pred,
                confianza: prediccion.conf,
                sinHistorialOperativo: prediccion.sinHistorialOperativo,
                gananciaEsperada: gananciaAjustada,
                score: (margen > 0 && prediccion.pred > 0) ? gananciaAjustada : -9999,
                esRenovacion: esRenovacion,
                agotado: agotadoHoy,
                penalizado: penalizado,
                sugerencia: sugerencia,
                unidadesSugeridas: unidadesSugeridas,
                inversionSugerida: unidadesSugeridas * ultimoDia.costo,
                stockAlmacen: stockAlmacen
            });
        });
        if (almacenActivo) {
            Object.keys(almacenPorClave).forEach(clave => {
                if (historialProductos[clave]) return;
                const a = almacenPorClave[clave];
                if (a.cantidad <= 0) return;
                analisis.push({
                    soloAlmacen: true,
                    id: a.id,
                    clave,
                    nombre: a.nombre,
                    margen: a.precio - a.costo,
                    precioCosto: a.costo,
                    precioVenta: a.precio,
                    promUnidadesHist: 0,
                    predUnidades: 0,
                    confianza: 'Baja',
                    sinHistorialOperativo: true,
                    gananciaEsperada: 0,
                    score: -9999,
                    esRenovacion: false,
                    agotado: false,
                    penalizado: false,
                    sugerencia: 'Sin historial de ventas',
                    unidadesSugeridas: 0,
                    inversionSugerida: 0,
                    stockAlmacen: a.cantidad
                });
            });
        }
        analisis.sort((a, b) => b.score - a.score);
        analisisInversiones = analisis;
        pintarInversiones();
        const riesgos = analisis
            .filter(p => p.soloAlmacen || p.margen <= 0 || p.sinHistorialOperativo || p.predUnidades === 0 || p.predUnidades < 2 || (p.agotado && !p.esRenovacion && !(p.stockAlmacen > 0)))
            .slice(0, 15);
        if (riesgos.length === 0) {
            tbodyEvitar.innerHTML = '<tr><td colspan="3" class="empty-cell">No se detectaron productos de riesgo.</td></tr>';
        } else {
            const filasRiesgo = riesgos.map(p => {
                const nombre = escapeHtml(p.nombre);
                let motivo = '';
                let accion = '';
                let clase = 'danger';
                if (p.soloAlmacen) {
                    motivo = `Solo en almacén (${num(p.stockAlmacen).toFixed(0)} u), sin historial de ventas`;
                    accion = 'Evaluar venta';
                    clase = 'warning';
                } else if (p.margen <= 0) {
                    motivo = 'Margen cero o negativo';
                    accion = 'Ajustar precio / No comprar';
                } else if (p.sinHistorialOperativo) {
                    if (almacenActivo && p.stockAlmacen > 0) {
                        motivo = `Sin historial de ventas · ${num(p.stockAlmacen).toFixed(0)} u en almacén`;
                        accion = 'Evaluar venta';
                    } else {
                        motivo = 'Sin stock ni ventas en todo su historial';
                        accion = 'Evaluar activación';
                    }
                    clase = 'warning';
                } else if (p.agotado && !p.esRenovacion && p.promUnidadesHist >= 2) {
                    motivo = `Agotado hoy (prom. ${p.promUnidadesHist.toFixed(1)} uds/día)`;
                    accion = 'Reabastecer urgente';
                    clase = 'warning';
                } else if (p.predUnidades === 0) {
                    motivo = 'Demanda prevista nula (0 uds)';
                    accion = 'No comprar';
                } else {
                    motivo = `Rotación muy baja (${p.predUnidades} uds)`;
                    accion = 'Comprar mínimo';
                    clase = 'warning';
                }
                const lineaAlmacen = (almacenActivo && p.stockAlmacen > 0)
                    ? `<br><span class="muted-small">Almacén: ${num(p.stockAlmacen).toFixed(0)} u</span>`
                    : '';
                return `<tr>
                    <td data-label="Producto"><strong>${nombre}</strong>${lineaAlmacen}<br><span class="muted-small">Pred: ${p.predUnidades} uds</span></td>
                    <td data-label="Motivo del Riesgo" class="risk-reason">${motivo}</td>
                    <td data-label="Acción" class="cell-center"><span class="status-badge ${clase} badge-xs">${accion}</span></td>
                </tr>`;
            });
            tbodyEvitar.innerHTML = filasRiesgo.join('');
        }
    }

    function pintarInversiones() {
        const tbodyInv = document.querySelector('#tablaInvertir tbody');
        const btnVerTodos = document.getElementById('btnVerTodosInvertir');
        if (!tbodyInv) return;
        const mejores = analisisInversiones.filter(p => p.score > 0);
        if (mejores.length === 0) {
            tbodyInv.innerHTML = '<tr><td colspan="7" class="empty-cell">Ningún producto activo tiene ventas esperadas positivas.</td></tr>';
            if (btnVerTodos) btnVerTodos.hidden = true;
            return;
        }
        if (btnVerTodos) {
            if (mejores.length > 10) {
                btnVerTodos.hidden = false;
                btnVerTodos.textContent = mostrarTodosInvertir ? 'Ver menos' : `Ver todos (${mejores.length})`;
            } else {
                btnVerTodos.hidden = true;
            }
        }
        const visibles = mostrarTodosInvertir ? mejores : mejores.slice(0, 10);
        const filas = visibles.map(p => {
            const nombre = escapeHtml(p.nombre);
            const claseConf = p.confianza === 'Alta' ? 'ok' : (p.confianza === 'Media' ? 'warning' : 'danger');
            const tagRenovacion = p.esRenovacion ? '<span class="status-badge warning badge-xs">Renovación</span>' : '';
            const tagAgotado = p.agotado && !p.esRenovacion ? '<span class="status-badge danger badge-xs">Agotado</span>' : '';
            const tagAlmacen = (almacenActivo && p.stockAlmacen > 0) ? `<span class="status-badge warning badge-xs" title="Unidades disponibles en el almacén">Almacén: ${num(p.stockAlmacen).toFixed(0)} u</span>` : '';
            return `<tr>
                <td data-label="Producto">
                    <strong>${nombre}</strong> ${tagRenovacion}${tagAgotado}${tagAlmacen}<br>
                    <span class="muted-small">Costo: ${formatoMoneda(p.precioCosto)} | Venta: ${formatoMoneda(p.precioVenta)}</span>
                </td>
                <td data-label="Margen Unitario" class="cell-center">
                    <span class="text-green">${formatoMoneda(p.margen)}</span>
                </td>
                <td data-label="Rotación / Confianza">
                    <span class="pred-units">${p.predUnidades} uds</span><br>
                    <span class="status-badge ${claseConf} badge-xs" title="Confianza según la cercanía entre la red neuronal y Holt">Conf. ${p.confianza}</span>
                </td>
                <td data-label="Ganancia Diaria" class="cell-right">
                    <span class="text-green profit-value">${formatoMoneda(p.gananciaEsperada)}</span>
                    ${p.penalizado ? '<br><span class="muted-small">Ajustada 50% por agotado</span>' : ''}
                </td>
                <td data-label="Compra sugerida" class="cell-center">
                    <strong>${p.unidadesSugeridas} uds</strong>
                </td>
                <td data-label="Inversión sugerida" class="cell-right">
                    <span class="muted-small">${formatoMoneda(p.inversionSugerida)}</span>
                </td>
                <td data-label="Estrategia" class="cell-center">
                    <span class="status-badge ok badge-xs">${p.sugerencia}</span>
                </td>
            </tr>`;
        });
        tbodyInv.innerHTML = filas.join('');
    }

    function construirPayload() {
        const dias = [];
        if (todosLosDias.length > 0) {
            const totales = new Map();
            todosLosDias.forEach(d => {
                totales.set(d.fecha, (d.items || []).reduce((sum, p) => sum + Math.max(0, calcularVendido(p)) * num(p.precio), 0));
            });
            let cursor = todosLosDias[0].fecha;
            const fin = todosLosDias[todosLosDias.length - 1].fecha;
            let guarda = 0;
            while (cursor <= fin && guarda < 5000) {
                dias.push({ fecha: cursor, total: totales.has(cursor) ? totales.get(cursor) : 0, sinRegistro: !totales.has(cursor) });
                cursor = restarDias(cursor, -1);
                guarda++;
            }
        }
        const productos = [];
        Object.keys(historialProductos).forEach(clave => {
            const prod = historialProductos[clave];
            if (!prod.activo || prod.dias.length === 0) return;
            productos.push({
                clave,
                dias: prod.dias.map(d => ({
                    vendido: d.vendido,
                    sinStockTodoElDia: d.sinStockTodoElDia,
                    agotado: d.agotado,
                    renovacionDiaria: d.renovacionDiaria
                }))
            });
        });
        return { dias, productos };
    }

    async function analizarTodo() {
        if (analizando) return;
        analizando = true;
        const boton = document.getElementById('btnAnalizar');
        const estado = document.getElementById('lastUpdate');
        if (boton) {
            boton.disabled = true;
            boton.textContent = '⏳ Analizando...';
        }
        if (estado) estado.textContent = 'Actualizando análisis…';
        try {
            await cargarYProcesarDatos();
            renderAuditoria();
            const resultado = await ejecutarAnalisisPredictivo(construirPayload());
            const productos = resultado.productos || {};
            renderPrediccion(resultado.prediccion, productos);
            renderInversiones(productos);
            if (estado) {
                const ultimo = resultado.prediccion && resultado.prediccion.ultimoRegistro;
                estado.textContent = `Última actualización: ${formatearHora(new Date())}${ultimo ? ` · Datos hasta ${formatearFechaEs(ultimo)}` : ''}`;
            }
        } catch (e) {
            const badge = document.getElementById('auditStatus');
            if (badge) {
                badge.className = 'status-badge danger';
                badge.textContent = 'Error';
            }
            const desglose = document.getElementById('predDesglose');
            if (desglose) desglose.innerHTML = '<p class="pred-status">No se pudo completar el análisis. Inténtalo de nuevo.</p>';
            if (estado) estado.textContent = `Error al actualizar: ${e && e.message ? e.message : 'desconocido'}`;
        } finally {
            analizando = false;
            if (boton) {
                boton.disabled = false;
                boton.textContent = '🔄 Recalcular Todo';
            }
        }
    }

    document.getElementById('btnAnalizar').addEventListener('click', analizarTodo);
    const selectorRango = document.getElementById('auditRange');
    if (selectorRango) {
        selectorRango.addEventListener('change', () => {
            if (todosLosDias.length) renderAuditoria();
        });
    }
    const buscadorAuditoria = document.getElementById('auditSearch');
    if (buscadorAuditoria) {
        buscadorAuditoria.addEventListener('input', () => {
            pintarAuditoria();
            const contenedor = document.querySelector('.audit-list-wrap');
            if (contenedor) contenedor.scrollTop = 0;
        });
    }
    const filtroAuditoria = document.getElementById('auditFilter');
    if (filtroAuditoria) {
        filtroAuditoria.addEventListener('change', () => {
            pintarAuditoria();
            const contenedor = document.querySelector('.audit-list-wrap');
            if (contenedor) contenedor.scrollTop = 0;
        });
    }
    const btnExportAudit = document.getElementById('btnExportAudit');
    if (btnExportAudit) btnExportAudit.addEventListener('click', exportarAuditoriaCSV);
    const btnVerTodos = document.getElementById('btnVerTodosInvertir');
    if (btnVerTodos) {
        btnVerTodos.addEventListener('click', () => {
            mostrarTodosInvertir = !mostrarTodosInvertir;
            pintarInversiones();
        });
    }
    document.addEventListener('visibilitychange', async () => {
        if (document.hidden || analizando || !db) return;
        try {
            const raw = await Core.dbGetAll(db);
            const diasCambiaron = firmaRegistros(raw) !== firmaDiasActual;
            let almacenCambio = false;
            if (!diasCambiaron) {
                const activoAntes = almacenActivo;
                const firmaAlmacenAntes = firmaAlmacen();
                await cargarAlmacenActivo();
                almacenCambio = activoAntes !== almacenActivo || firmaAlmacenAntes !== firmaAlmacen();
            }
            if (diasCambiaron || almacenCambio) await analizarTodo();
        } catch (e) {
            return;
        }
    });
    async function init() {
        try {
            db = await Core.abrirDB();
            await analizarTodo();
        } catch (e) {
            const badge = document.getElementById('auditStatus');
            if (badge) {
                badge.className = 'status-badge danger';
                badge.textContent = 'Error BD';
            }
            const estado = document.getElementById('lastUpdate');
            if (estado) estado.textContent = `Error al abrir la base de datos: ${e && e.message ? e.message : 'desconocido'}`;
        }
    }
    init();
})();

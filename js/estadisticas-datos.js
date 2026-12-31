(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const {
        num, formatoMoneda, normalizarNombre, formatearMesEs, formatearFechaEs,
        calcularVendido, calcularCosto, calcularVentas, calcularCostoVentas,
        calcularGanancia, calcularMermaValor, restarDias, hoyISO,
        idProducto, claveProducto
    } = Core;

    const DIAS_SEMANA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
    const ORDEN_NIVEL = { critico: 0, alto: 1, medio: 2, info: 3 };

    function parseISO(iso) {
        const partes = String(iso || '').split('-').map(Number);
        return new Date(partes[0], (partes[1] || 1) - 1, partes[2] || 1);
    }

    function isoDeFecha(d) {
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const d2 = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${d2}`;
    }

    function sumarDias(iso, dias) {
        const d = parseISO(iso);
        d.setDate(d.getDate() + dias);
        return isoDeFecha(d);
    }

    function diasCalendario(desde, hasta) {
        const lista = [];
        if (!desde || !hasta || desde > hasta) return lista;
        let cursor = desde;
        let guarda = 0;
        while (cursor <= hasta && guarda < 3700) {
            lista.push(cursor);
            cursor = sumarDias(cursor, 1);
            guarda++;
        }
        return lista;
    }

    function filtrarRango(todos, desde, hasta) {
        return (todos || []).filter(d => {
            if (desde && d.fecha < desde) return false;
            if (hasta && d.fecha > hasta) return false;
            return true;
        }).sort((a, b) => a.fecha.localeCompare(b.fecha));
    }

    function costoFaltante(p) {
        if (!p) return true;
        if (p.costo === undefined || p.costo === null || p.costo === '') return true;
        return !Number.isFinite(parseFloat(p.costo));
    }

    function rangoEsperado(rangoActual, fechaDesde, fechaHasta, todos, hoy) {
        const ref = hoy || hoyISO();
        const primero = todos && todos.length ? todos[0].fecha : null;
        const ultimo = todos && todos.length ? todos[todos.length - 1].fecha : null;
        let desde = null;
        let hasta = null;

        if (rangoActual === '7') { desde = restarDias(ref, 6); hasta = ref; }
        else if (rangoActual === '30') { desde = restarDias(ref, 29); hasta = ref; }
        else if (rangoActual === '90') { desde = restarDias(ref, 89); hasta = ref; }
        else if (rangoActual === 'mes') { desde = ref.slice(0, 7) + '-01'; hasta = ref; }
        else if (rangoActual === 'todo') { desde = primero; hasta = ultimo; }
        else if (rangoActual === 'personalizado') {
            desde = fechaDesde || primero || ref;
            hasta = fechaHasta || ultimo || ref;
            if (desde > hasta) { const t = desde; desde = hasta; hasta = t; }
        } else {
            desde = primero;
            hasta = ultimo;
        }

        return { desde, hasta, dias: diasCalendario(desde, hasta) };
    }

    function rangoAnterior(rangoInfo) {
        if (!rangoInfo || !rangoInfo.desde || !rangoInfo.dias || !rangoInfo.dias.length) return null;
        const n = rangoInfo.dias.length;
        const hasta = sumarDias(rangoInfo.desde, -1);
        const desde = restarDias(hasta, n - 1);
        return { desde, hasta, dias: diasCalendario(desde, hasta) };
    }

    function totalesRango(dias) {
        let ventas = 0, costo = 0, ganancia = 0, unidades = 0;
        let mermas = 0, mermasUnidades = 0, mermasCosto = 0;
        let registros = 0, diasConVentas = 0, costosFaltantes = 0;

        (dias || []).forEach(d => {
            let ventasDia = 0;
            (d.items || []).forEach(p => {
                const vendido = calcularVendido(p);
                ventasDia += calcularVentas(p);
                ventas += calcularVentas(p);
                costo += calcularCostoVentas(p);
                ganancia += calcularGanancia(p);
                unidades += vendido;
                mermas += calcularMermaValor(p);
                mermasUnidades += num(p.mermas);
                mermasCosto += num(p.mermas) * calcularCosto(p);
                registros++;
                if (costoFaltante(p)) costosFaltantes++;
            });
            if (ventasDia > 0) diasConVentas++;
        });

        const totalDias = (dias || []).length;
        return {
            ventas, costo, ganancia, unidades,
            mermas, mermasUnidades, mermasCosto,
            dias: totalDias, registros, diasConVentas, costosFaltantes,
            margen: ventas > 0 ? (ganancia / ventas) * 100 : 0,
            promedioDiario: totalDias > 0 ? ventas / totalDias : 0,
            ticketPromedio: diasConVentas > 0 ? ventas / diasConVentas : 0
        };
    }

    function ventasDia(d) {
        return (d.items || []).reduce((s, p) => s + calcularVentas(p), 0);
    }

    function valorInventarioDia(d) {
        if (!d) return 0;
        return (d.items || []).reduce((s, p) => s + num(p.final) * num(p.precio), 0);
    }

    function evolucionInventario(filtrados) {
        if (!filtrados || !filtrados.length) {
            return { inicio: 0, fin: 0, dif: 0, pct: null, fechaInicio: null, fechaFin: null };
        }
        const primero = filtrados[0];
        const ultimo = filtrados[filtrados.length - 1];
        const inicio = (primero.items || []).reduce((s, p) => s + num(p.inicio) * num(p.precio), 0);
        const fin = valorInventarioDia(ultimo);
        const dif = fin - inicio;
        return {
            inicio, fin, dif,
            pct: inicio > 0 ? (dif / inicio) * 100 : null,
            fechaInicio: primero.fecha,
            fechaFin: ultimo.fecha
        };
    }

    function analizarProductos(filtrados, tot) {
        const mapa = new Map();
        const totalVentas = tot && tot.ventas ? tot.ventas : 0;

        (filtrados || []).forEach(d => {
            (d.items || []).forEach(p => {
                const nombre = String(p.nombre || '').trim();
                const clave = claveProducto(p);
                if (!clave) return;
                if (!mapa.has(clave)) {
                    mapa.set(clave, {
                        clave, id: idProducto(p), nombre, unidades: 0, ventas: 0, ganancia: 0, costo: 0,
                        mermas: 0, mermasUnidades: 0, mermasCosto: 0,
                        stockFinal: 0, stockInicial: 0, ultimaFecha: '', primerFecha: '',
                        ultimoPrecio: 0, ultimoCosto: 0, registros: 0, costosFaltantes: 0
                    });
                }
                const e = mapa.get(clave);
                const vendido = calcularVendido(p);
                e.nombre = nombre || e.nombre;
                e.unidades += vendido;
                e.ventas += calcularVentas(p);
                e.costo += calcularCostoVentas(p);
                e.ganancia += calcularGanancia(p);
                e.mermas += calcularMermaValor(p);
                e.mermasUnidades += num(p.mermas);
                e.mermasCosto += num(p.mermas) * calcularCosto(p);
                e.registros++;
                if (costoFaltante(p)) e.costosFaltantes++;
                e.ultimoPrecio = num(p.precio);
                e.ultimoCosto = calcularCosto(p);
                if (!e.primerFecha || d.fecha < e.primerFecha) {
                    e.primerFecha = d.fecha;
                    e.stockInicial = num(p.inicio) + num(p.entradas);
                }
                if (!e.ultimaFecha || d.fecha >= e.ultimaFecha) {
                    e.ultimaFecha = d.fecha;
                    e.stockFinal = num(p.final);
                }
            });
        });

        const lista = Array.from(mapa.values());
        lista.forEach(e => {
            e.margen = e.ventas > 0 ? (e.ganancia / e.ventas) * 100 : 0;
            e.margenUnitario = e.unidades > 0 ? e.ganancia / e.unidades : 0;
            e.participacion = totalVentas > 0 ? (e.ventas / totalVentas) * 100 : 0;
            e.ratioMerma = e.ventas > 0 ? (e.mermas / e.ventas) * 100 : (e.mermas > 0 ? 100 : 0);
        });
        return lista;
    }

    function tendenciaVentas(filtrados) {
        const dias = (filtrados || []).slice().sort((a, b) => a.fecha.localeCompare(b.fecha));
        if (dias.length < 2) {
            return {
                disponible: false, pct: null, direccion: 'sin datos',
                mitad1: dias.length ? ventasDia(dias[0]) : 0, mitad2: 0,
                dias1: dias.length, dias2: 0,
                texto: 'Se necesitan al menos 2 días con datos para medir tendencia.'
            };
        }
        const corte = Math.floor(dias.length / 2);
        const primera = dias.slice(0, corte).reduce((s, d) => s + ventasDia(d), 0);
        const segunda = dias.slice(corte).reduce((s, d) => s + ventasDia(d), 0);
        const pct = primera > 0 ? ((segunda - primera) / primera) * 100 : (segunda > 0 ? 100 : 0);
        let direccion = 'estable';
        if (pct > 3) direccion = 'sube';
        else if (pct < -3) direccion = 'baja';
        return {
            disponible: true, pct, direccion, mitad1: primera, mitad2: segunda,
            dias1: corte, dias2: dias.length - corte,
            texto: `Primera mitad: ${formatoMoneda(primera)} (${corte} día(s)); segunda mitad: ${formatoMoneda(segunda)} (${dias.length - corte} día(s)); variación: ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%.`
        };
    }

    function analisisABC(productos) {
        const lista = (productos || []).slice().sort((a, b) => b.ventas - a.ventas || a.nombre.localeCompare(b.nombre));
        const totalVentas = lista.reduce((s, p) => s + p.ventas, 0);
        const n = lista.length;
        let acum = 0;
        const items = lista.map((p, i) => {
            const pctVentas = totalVentas > 0 ? (p.ventas / totalVentas) * 100 : 0;
            acum += pctVentas;
            const clase = totalVentas <= 0 ? 'C' : (acum <= 80.000001 ? 'A' : (acum <= 95.000001 ? 'B' : 'C'));
            return {
                clave: p.clave, id: p.id, nombre: p.nombre, ventas: p.ventas, ganancia: p.ganancia, unidades: p.unidades,
                pctVentas, acumVentasPct: acum, acumProductosPct: n > 0 ? ((i + 1) / n) * 100 : 0,
                posicion: i + 1, clase
            };
        });
        let hasta80 = 0;
        if (totalVentas > 0) {
            let suma = 0;
            for (const it of items) {
                suma += it.ventas;
                hasta80++;
                if (suma >= totalVentas * 0.8 - 0.000001) break;
            }
        }
        const conteo = { A: 0, B: 0, C: 0 };
        items.forEach(it => { conteo[it.clase]++; });
        return {
            items, totalVentas,
            productos80: hasta80,
            pctProductos80: n > 0 ? (hasta80 / n) * 100 : 0,
            pctVentas80: totalVentas > 0 && hasta80 > 0 ? items.slice(0, hasta80).reduce((s, x) => s + x.ventas, 0) / totalVentas * 100 : 0,
            conteo,
            resumen: n === 0
                ? 'No hay productos para clasificar.'
                : totalVentas > 0
                    ? `El ${((hasta80 / n) * 100).toFixed(1)}% de los productos (${hasta80} de ${n}) genera el 80% de las ventas. Clase A: ${conteo.A}, B: ${conteo.B}, C: ${conteo.C}.`
                    : `Ningún producto tuvo ventas en el periodo. Clase C: ${conteo.C}.`
        };
    }

    function estacionalidadSemanal(filtrados) {
        const acc = DIAS_SEMANA.map((nombre, indice) => ({ indice, nombre, dias: 0, unidades: 0, ventas: 0, ganancia: 0, costo: 0 }));
        (filtrados || []).forEach(d => {
            const dow = parseISO(d.fecha).getDay();
            const idx = (dow + 6) % 7;
            const e = acc[idx];
            e.dias++;
            (d.items || []).forEach(p => {
                e.unidades += calcularVendido(p);
                e.ventas += calcularVentas(p);
                e.ganancia += calcularGanancia(p);
                e.costo += calcularCostoVentas(p);
            });
        });
        const totalVentas = acc.reduce((s, x) => s + x.ventas, 0);
        acc.forEach(e => {
            e.promedio = e.dias > 0 ? e.ventas / e.dias : 0;
            e.participacion = totalVentas > 0 ? (e.ventas / totalVentas) * 100 : 0;
        });
        const conDatos = acc.filter(x => x.dias > 0);
        const mejor = conDatos.slice().sort((a, b) => b.promedio - a.promedio)[0] || null;
        const peor = conDatos.slice().sort((a, b) => a.promedio - b.promedio)[0] || null;
        return {
            dias: acc, totalVentas, mejor, peor,
            resumen: mejor && mejor.promedio > 0
                ? (peor && peor.indice !== mejor.indice
                    ? `Mejor día: ${mejor.nombre} (${formatoMoneda(mejor.promedio)} promedio diario, ${mejor.participacion.toFixed(1)}% de las ventas). Día más bajo: ${peor.nombre} (${formatoMoneda(peor.promedio)}).`
                    : `Mejor día: ${mejor.nombre} (${formatoMoneda(mejor.promedio)} promedio diario, ${mejor.participacion.toFixed(1)}% de las ventas). Solo hay datos de un día de la semana en el periodo.`)
                : 'No hay ventas suficientes para medir estacionalidad semanal.'
        };
    }

    function anomaliasVentas(filtrados, rangoInfo, umbral) {
        const limite = umbral || 1.8;
        const dias = rangoInfo && rangoInfo.dias && rangoInfo.dias.length
            ? rangoInfo.dias.slice()
            : (filtrados || []).map(d => d.fecha);
        if (!dias.length) {
            return { items: [], media: 0, desviacion: 0, evaluados: 0, umbral: limite, resumen: 'Sin días para evaluar.' };
        }
        const mapa = new Map();
        (filtrados || []).forEach(d => mapa.set(d.fecha, ventasDia(d)));
        const serie = dias.map(fecha => ({ fecha, ventas: mapa.get(fecha) || 0 }));
        const n = serie.length;
        const totalVentas = serie.reduce((s, x) => s + x.ventas, 0);
        if (totalVentas <= 0) {
            return { items: [], media: 0, desviacion: 0, evaluados: n, umbral: limite, resumen: 'Sin ventas registradas en el periodo; no hay anomalías por evaluar.' };
        }
        const media = totalVentas / n;
        const varianza = serie.reduce((s, x) => s + Math.pow(x.ventas - media, 2), 0) / n;
        const desviacion = Math.sqrt(varianza);
        if (desviacion <= 0.0001) {
            return { items: [], media, desviacion, evaluados: n, umbral: limite, resumen: 'Las ventas diarias son estables: no hay anomalías estadísticas.' };
        }
        const items = serie.map(x => {
            const z = (x.ventas - media) / desviacion;
            return {
                fecha: x.fecha, ventas: x.ventas, media, z,
                tipo: z >= 0 ? 'Pico inusual' : 'Caída inusual',
                nivel: Math.abs(z) >= 2.5 ? 'Fuerte' : 'Moderado',
                esAnomalia: Math.abs(z) >= limite
            };
        }).filter(x => x.esAnomalia).sort((a, b) => a.fecha.localeCompare(b.fecha));
        const picos = items.filter(x => x.z > 0).length;
        const caidas = items.filter(x => x.z < 0).length;
        return {
            items, media, desviacion, evaluados: n, umbral: limite,
            resumen: items.length
                ? `${items.length} día(s) atípico(s) de ${n} evaluados (umbral |z| ≥ ${limite}): ${picos} pico(s) y ${caidas} caída(s). Media diaria: ${formatoMoneda(media)}; desviación: ${formatoMoneda(desviacion)}.`
                : `Sin anomalías: ningún día supera |z| ≥ ${limite} (media ${formatoMoneda(media)}, desviación ${formatoMoneda(desviacion)}).`
        };
    }

    function proyeccionCierreMes(todos, hoy) {
        const ref = hoy || hoyISO();
        const partes = ref.split('-').map(Number);
        const y = partes[0], m = partes[1], diaActual = partes[2];
        const prefijo = `${y}-${String(m).padStart(2, '0')}`;
        const diasDelMes = new Date(y, m, 0).getDate();
        const mapa = new Map();
        (todos || []).forEach(d => { if (String(d.fecha).slice(0, 7) === prefijo) mapa.set(d.fecha, ventasDia(d)); });
        if (!mapa.size) {
            return {
                prefijo, mesNombre: formatearMesEs(prefijo), hoy: ref,
                diaActual, diasDelMes, diasRestantes: diasDelMes - diaActual,
                ventasActuales: 0, promedio: 0, pendiente: 0,
                proyeccionPromedio: 0, proyeccionTendencia: 0, recomendada: 0, metodo: 'Sin datos', serie: [],
                resumen: `Sin ventas registradas en ${formatearMesEs(prefijo)} al día ${diaActual}. Aún no hay datos del mes en curso para proyectar el cierre.`
            };
        }
        const serie = [];
        for (let dia = 1; dia <= diaActual; dia++) {
            const fecha = `${prefijo}-${String(dia).padStart(2, '0')}`;
            serie.push(mapa.get(fecha) || 0);
        }
        const ventasActuales = serie.reduce((s, v) => s + v, 0);
        const promedio = diaActual > 0 ? ventasActuales / diaActual : 0;
        const proyeccionPromedio = promedio * diasDelMes;
        let proyeccionTendencia = proyeccionPromedio;
        let pendiente = 0;
        let metodo = 'Promedio diario';
        if (diaActual >= 3) {
            const n = diaActual;
            const sumX = (n * (n + 1)) / 2;
            const sumY = ventasActuales;
            const sumXY = serie.reduce((s, v, i) => s + (i + 1) * v, 0);
            const sumXX = (n * (n + 1) * (2 * n + 1)) / 6;
            const denom = n * sumXX - sumX * sumX;
            if (denom !== 0) {
                pendiente = (n * sumXY - sumX * sumY) / denom;
                const intercepto = (sumY - pendiente * sumX) / n;
                let sumaProyectada = 0;
                for (let x = 1; x <= diasDelMes; x++) sumaProyectada += Math.max(0, intercepto + pendiente * x);
                proyeccionTendencia = sumaProyectada;
            }
        }
        const usarTendencia = diaActual >= 5;
        if (usarTendencia) metodo = 'Tendencia lineal';
        const recomendada = Math.max(0, usarTendencia ? proyeccionTendencia : proyeccionPromedio);
        return {
            prefijo, mesNombre: formatearMesEs(prefijo), hoy: ref,
            diaActual, diasDelMes, diasRestantes: diasDelMes - diaActual,
            ventasActuales, promedio, pendiente,
            proyeccionPromedio, proyeccionTendencia, recomendada, metodo, serie,
            resumen: `Al día ${diaActual} de ${diasDelMes} (${formatearMesEs(prefijo)}): ventas ${formatoMoneda(ventasActuales)}, promedio ${formatoMoneda(promedio)} por día. Cierre estimado por ${metodo.toLowerCase()}: ${formatoMoneda(recomendada)} (promedio: ${formatoMoneda(proyeccionPromedio)}; tendencia: ${formatoMoneda(Math.max(0, proyeccionTendencia))}). Quedan ${diasDelMes - diaActual} día(s).`
        };
    }

    function coberturaStock(productos, diasConDatos, almacen) {
        const dias = diasConDatos > 0 ? diasConDatos : 0;
        const mapaAlmacen = almacen && almacen.activo ? almacen.mapa : null;
        const vistos = new Set();
        const items = (productos || []).map(p => {
            const clave = p.clave || claveProducto(p);
            vistos.add(clave);
            const alm = mapaAlmacen ? mapaAlmacen.get(clave) : null;
            const stockAlmacen = alm ? Math.max(0, alm.cantidad) : 0;
            const stockTotal = p.stockFinal + stockAlmacen;
            const ventaDiaria = dias > 0 ? Math.max(0, p.unidades) / dias : 0;
            let cobertura = null;
            let riesgo = 'Normal';
            if (stockTotal <= 0) {
                cobertura = ventaDiaria > 0 ? 0 : null;
                riesgo = p.unidades > 0 ? 'Sin stock' : 'Sin stock ni ventas';
            } else if (ventaDiaria <= 0) {
                cobertura = null;
                riesgo = 'Sin ventas';
            } else {
                cobertura = stockTotal / ventaDiaria;
                if (cobertura < 3) riesgo = 'Quiebre pronto';
                else if (cobertura < 7) riesgo = 'Cobertura baja';
                else if (cobertura > 30) riesgo = 'Sobrestock';
            }
            return {
                clave, id: p.id !== undefined ? p.id : idProducto(p),
                nombre: p.nombre, stockFinal: p.stockFinal, stockAlmacen, stockTotal,
                ventaDiaria, cobertura, riesgo,
                unidades: p.unidades, ventas: p.ventas, mermas: p.mermas
            };
        });
        if (mapaAlmacen) {
            mapaAlmacen.forEach((alm, clave) => {
                if (vistos.has(clave)) return;
                const stockAlmacen = Math.max(0, alm.cantidad);
                if (stockAlmacen <= 0) return;
                items.push({
                    clave, id: alm.id !== undefined ? alm.id : null,
                    nombre: alm.nombre, stockFinal: 0, stockAlmacen, stockTotal: stockAlmacen,
                    ventaDiaria: 0, cobertura: null, riesgo: 'Sin ventas',
                    unidades: 0, ventas: 0, mermas: 0, soloAlmacen: true
                });
            });
        }
        const orden = { 'Sin stock': 0, 'Quiebre pronto': 1, 'Cobertura baja': 2, 'Normal': 3, 'Sobrestock': 4, 'Sin ventas': 5, 'Sin stock ni ventas': 6 };
        items.sort((a, b) => (orden[a.riesgo] - orden[b.riesgo]) || ((a.cobertura === null ? 99999 : a.cobertura) - (b.cobertura === null ? 99999 : b.cobertura)));
        const riesgo = items.filter(x => x.riesgo === 'Quiebre pronto' || x.riesgo === 'Cobertura baja' || x.riesgo === 'Sin stock' || x.riesgo === 'Sobrestock');
        const stockFinalTotal = items.reduce((s, x) => s + x.stockFinal, 0);
        const stockAlmacenTotal = items.reduce((s, x) => s + (x.stockAlmacen || 0), 0);
        const stockTotal = stockFinalTotal + stockAlmacenTotal;
        const ventaDiariaTotal = items.reduce((s, x) => s + x.ventaDiaria, 0);
        const coberturaGlobal = ventaDiariaTotal > 0 ? stockTotal / ventaDiariaTotal : null;
        const detalleStock = stockAlmacenTotal > 0
            ? `${stockTotal.toFixed(0)} u (${stockFinalTotal.toFixed(0)} en inventario + ${stockAlmacenTotal.toFixed(0)} en almacén)`
            : `${stockFinalTotal.toFixed(0)} u`;
        return {
            items, riesgo,
            stockFinalTotal, stockAlmacenTotal, stockTotal, ventaDiariaTotal, coberturaGlobal,
            resumen: items.length === 0
                ? 'Sin productos para evaluar cobertura.'
                : coberturaGlobal === null
                    ? `Stock final: ${detalleStock}; sin ventas en el periodo no se puede estimar cobertura global.`
                    : `Stock final: ${detalleStock}; venta diaria promedio: ${ventaDiariaTotal.toFixed(1)} u; cobertura global: ${coberturaGlobal.toFixed(1)} día(s). ${riesgo.length} producto(s) fuera de rango normal.`
        };
    }

    function calcularRotacion(productos, filtrados, tot, almacenUnidades) {
        const extraAlmacen = num(almacenUnidades || 0);
        const dias = filtrados || [];
        const ventaDiaria = dias.length > 0 ? Math.max(0, tot.unidades) / dias.length : 0;
        if (!productos || !productos.length) {
            return {
                rotacion: null, cobertura: null, stockPromedio: 0,
                stockFinal: extraAlmacen, stockAlmacen: extraAlmacen, ventaDiaria
            };
        }
        const stockPromedio = dias.length
            ? dias.reduce((s, d) => s + (d.items || []).reduce((a, p) => a + num(p.final), 0), 0) / dias.length
            : 0;
        const stockFinal = (dias[dias.length - 1]?.items || []).reduce((s, p) => s + num(p.final), 0) + extraAlmacen;
        return {
            rotacion: (stockPromedio + extraAlmacen) > 0 ? tot.unidades / (stockPromedio + extraAlmacen) : null,
            cobertura: ventaDiaria > 0 ? stockFinal / ventaDiaria : null,
            stockPromedio, stockFinal, stockAlmacen: extraAlmacen, ventaDiaria
        };
    }

    function drillProducto(filtrados, clave) {
        const buscada = String(clave == null ? '' : clave);
        const esClaveIdentidad = /^(id|nom):/.test(buscada);
        const buscadaNorm = esClaveIdentidad ? '' : normalizarNombre(buscada);
        const filas = [];
        let totales = null;
        (filtrados || []).forEach(d => {
            (d.items || []).forEach(p => {
                const coincide = esClaveIdentidad
                    ? claveProducto(p) === buscada
                    : normalizarNombre(p.nombre) === buscadaNorm;
                if (!coincide) return;
                const fila = {
                    fecha: d.fecha, id: idProducto(p), clave: claveProducto(p),
                    nombre: p.nombre, precio: num(p.precio), costo: calcularCosto(p),
                    inicio: num(p.inicio), entradas: num(p.entradas), mermas: num(p.mermas), final: num(p.final),
                    vendido: calcularVendido(p), ventas: calcularVentas(p), ganancia: calcularGanancia(p),
                    costoFaltante: costoFaltante(p)
                };
                filas.push(fila);
            });
        });
        filas.sort((a, b) => a.fecha.localeCompare(b.fecha));
        totales = {
            dias: filas.length,
            unidades: filas.reduce((s, f) => s + f.vendido, 0),
            ventas: filas.reduce((s, f) => s + f.ventas, 0),
            ganancia: filas.reduce((s, f) => s + f.ganancia, 0),
            mermasUnidades: filas.reduce((s, f) => s + f.mermas, 0),
            mermas: filas.reduce((s, f) => s + f.mermas * f.precio, 0),
            stockFinal: filas.length ? filas[filas.length - 1].final : 0
        };
        return { filas, totales };
    }

    function analizarAlertas(todos, filtrados, tot, rangoInfo, productos, cobertura, almacen) {
        const alertas = [];
        const sugerencias = [];
        const addSug = t => { if (t && !sugerencias.includes(t)) sugerencias.push(t); };
        const listaProductos = productos || analizarProductos(filtrados, tot);
        const cob = cobertura || coberturaStock(listaProductos, tot.dias);
        const trend = tendenciaVentas(filtrados);
        const pctMerma = tot.ventas > 0 ? (tot.mermas / tot.ventas) * 100 : 0;

        const negativos = new Map();
        let costoFaltantes = 0;
        const nombresFaltantes = new Set();
        const sinVenta = new Map();
        filtrados.forEach(d => {
            const vistos = new Map();
            (d.items || []).forEach(p => {
                const nombre = String(p.nombre || '').trim();
                const clave = claveProducto(p) || '(sin nombre)';
                if (costoFaltante(p)) { costoFaltantes++; if (nombre) nombresFaltantes.add(nombre); }
                const vendido = calcularVendido(p);
                const precio = num(p.precio);
                const costo = calcularCosto(p);
                if (vendido > 0 && costo > precio) {
                    const e = negativos.get(clave) || { nombre, casos: 0, perdida: 0 };
                    e.nombre = nombre || e.nombre;
                    e.casos++;
                    e.perdida += (costo - precio) * vendido;
                    negativos.set(clave, e);
                }
                if (vendido > 0 && num(p.final) === 0) {
                    const e = sinVenta.get(clave) || { nombre, casos: 0 };
                    e.nombre = nombre || e.nombre;
                    e.casos++;
                    sinVenta.set(clave, e);
                }
                const cuenta = (vistos.get(clave) || 0) + 1;
                vistos.set(clave, cuenta);
            });
        });

        const diasDuplicados = [];
        const productosDuplicados = new Map();
        filtrados.forEach(d => {
            const conteo = new Map();
            (d.items || []).forEach(p => {
                const clave = claveProducto(p);
                if (!clave) return;
                if (!conteo.has(clave)) conteo.set(clave, { nombre: String(p.nombre || '').trim(), veces: 0 });
                conteo.get(clave).veces++;
            });
            conteo.forEach((v, clave) => {
                if (v.veces > 1) {
                    diasDuplicados.push(`${formatearFechaEs(d.fecha)}: ${v.nombre} (${v.veces} veces)`);
                    const e = productosDuplicados.get(clave) || { nombre: v.nombre, dias: 0, registrosExtra: 0 };
                    e.dias++;
                    e.registrosExtra += v.veces - 1;
                    productosDuplicados.set(clave, e);
                }
            });
        });

        if (negativos.size) {
            const items = Array.from(negativos.values()).sort((a, b) => b.perdida - a.perdida);
            const casos = items.reduce((s, x) => s + x.casos, 0);
            const perdida = items.reduce((s, x) => s + x.perdida, 0);
            const nombres = items.slice(0, 3).map(x => x.nombre).join(', ');
            alertas.push({
                nivel: 'critico', tipo: 'margen', titulo: `Margen negativo en ${items.length} producto(s)`,
                detalle: `Se vendió por debajo del costo en ${casos} registro(s): ${nombres}${items.length > 3 ? ` y ${items.length - 3} más` : ''}. Pérdida estimada: ${formatoMoneda(perdida)}.`
            });
            addSug(`Revisa precio y costo de ${nombres}${items.length > 3 ? ' y otros productos con margen negativo' : ''}: se vendió por debajo del costo.`);
        }

        if (costoFaltantes > 0) {
            const nombres = Array.from(nombresFaltantes).slice(0, 4).join(', ');
            alertas.push({
                nivel: 'alto', tipo: 'costos', titulo: 'Costos faltantes',
                detalle: `${costoFaltantes} registro(s) no tienen costo registrado${nombres ? ` (${nombres}${nombresFaltantes.size > 4 ? ', …' : ''})` : ''}. El cálculo usa el precio como costo y muestra margen 0.`
            });
            addSug(`Completa ${costoFaltantes} costo(s) faltante(s) editando los productos que los tengan vacíos.`);
        }

        if (sinVenta.size) {
            const items = Array.from(sinVenta.values()).sort((a, b) => b.casos - a.casos);
            const casos = items.reduce((s, x) => s + x.casos, 0);
            const nombres = items.slice(0, 4).map(x => `${x.nombre} (${x.casos})`).join(', ');
            alertas.push({
                nivel: 'alto', tipo: 'quiebre', titulo: `Quiebres de stock en ${items.length} producto(s)`,
                detalle: `${casos} día(s) cerraron con stock 0 después de vender: ${nombres}${items.length > 4 ? ` y ${items.length - 4} más` : ''}.`
            });
            addSug(`Repón o programa compra para ${items.slice(0, 3).map(x => x.nombre).join(', ')}: se quedaron sin stock tras vender.`);
        }

        const mermasAltas = listaProductos.filter(p => p.mermas > 0 && p.ratioMerma > 5).sort((a, b) => b.mermas - a.mermas);
        if (tot.mermas > 0) {
            const top = mermasAltas.slice(0, 3).map(p => `${p.nombre} (${formatoMoneda(p.mermas)}, ${p.ratioMerma.toFixed(1)}% de sus ventas)`).join('; ');
            const nivel = pctMerma > 10 ? 'alto' : pctMerma > 5 ? 'medio' : 'info';
            alertas.push({
                nivel, tipo: 'mermas', titulo: `Mermas: ${pctMerma.toFixed(1)}% de las ventas`,
                detalle: `${formatoMoneda(tot.mermas)} en ${tot.mermasUnidades.toFixed(0)} unidad(es); costo estimado de la pérdida: ${formatoMoneda(tot.mermasCosto)}.${top ? ` Mayores pérdidas: ${top}.` : ''}`
            });
            if (pctMerma > 5 || mermasAltas.length) {
                const nombres = (mermasAltas.length ? mermasAltas : listaProductos.filter(p => p.mermas > 0).sort((a, b) => b.mermas - a.mermas)).slice(0, 3).map(p => p.nombre).join(', ');
                addSug(`Revisa compras, almacenamiento y manipulación de ${nombres}: las mermas representan ${pctMerma.toFixed(1)}% de las ventas (${formatoMoneda(tot.mermas)}).`);
            }
        }

        const cambiosPrecio = [];
        const ultimoPrecio = new Map();
        (todos || []).forEach(d => {
            (d.items || []).forEach(p => {
                const clave = claveProducto(p);
                const precio = num(p.precio);
                if (!clave || precio <= 0) return;
                const prev = ultimoPrecio.get(clave);
                if (prev && Math.abs(precio - prev.precio) / prev.precio > 0.2) {
                    const enRango = (!rangoInfo || !rangoInfo.desde || d.fecha >= rangoInfo.desde) && (!rangoInfo || !rangoInfo.hasta || d.fecha <= rangoInfo.hasta);
                    if (enRango) {
                        cambiosPrecio.push({
                            nombre: p.nombre, fecha: d.fecha, anterior: prev.precio, actual: precio,
                            pct: ((precio - prev.precio) / prev.precio) * 100
                        });
                    }
                }
                ultimoPrecio.set(clave, { precio, fecha: d.fecha });
            });
        });
        if (cambiosPrecio.length) {
            const recientes = cambiosPrecio.slice(-3).sort((a, b) => b.fecha.localeCompare(a.fecha));
            const detalle = recientes.map(c => `${c.nombre}: ${formatoMoneda(c.anterior)} → ${formatoMoneda(c.actual)} (${c.pct >= 0 ? '+' : ''}${c.pct.toFixed(1)}%) el ${formatearFechaEs(c.fecha)}`).join('; ');
            alertas.push({
                nivel: 'medio', tipo: 'precio', titulo: `Cambios bruscos de precio (${cambiosPrecio.length})`,
                detalle: `${detalle}${cambiosPrecio.length > recientes.length ? `; y ${cambiosPrecio.length - recientes.length} cambio(s) más` : ''}. Umbral: variación mayor al 20% frente al registro anterior.`
            });
            const nombresCambio = Array.from(new Set(recientes.map(c => c.nombre))).slice(0, 2).join(', ');
            addSug(`Confirma si los cambios de precio de ${nombresCambio} son correctos o si hubo un error de carga.`);
        }

        let diasFaltantes = [];
        let faltantesPct = 0;
        if (todos && todos.length && rangoInfo && rangoInfo.dias && rangoInfo.dias.length) {
            const conDatos = new Set(filtrados.map(d => d.fecha));
            diasFaltantes = rangoInfo.dias.filter(f => !conDatos.has(f));
            faltantesPct = (diasFaltantes.length / rangoInfo.dias.length) * 100;
            if (diasFaltantes.length) {
                const muestra = diasFaltantes.slice(0, 8).map(formatearFechaEs).join(', ');
                alertas.push({
                    nivel: faltantesPct > 30 ? 'alto' : 'medio', tipo: 'faltantes', titulo: `${diasFaltantes.length} día(s) sin registro`,
                    detalle: `${faltantesPct.toFixed(1)}% de los ${rangoInfo.dias.length} día(s) del rango no tienen cierre registrado: ${muestra}${diasFaltantes.length > 8 ? ', …' : ''}.`
                });
                addSug(`Verifica si faltó cerrar ${diasFaltantes.length} día(s) sin registro (${diasFaltantes.slice(0, 3).map(formatearFechaEs).join(', ')}${diasFaltantes.length > 3 ? ', …' : ''}); afectan promedios y tendencia.`);
            }
        }

        if (diasDuplicados.length) {
            alertas.push({
                nivel: 'medio', tipo: 'duplicados', titulo: `Productos duplicados en un mismo día (${diasDuplicados.length})`,
                detalle: `${diasDuplicados.slice(0, 4).join('; ')}${diasDuplicados.length > 4 ? `; y ${diasDuplicados.length - 4} caso(s) más` : ''}. Revisa el almacén para no contar stock dos veces.`
            });
            addSug(`Corrige ${diasDuplicados.length} caso(s) de productos repetidos en el mismo día: ${diasDuplicados.slice(0, 2).join('; ')}.`);
        }

        const sinVentas = listaProductos.filter(p => p.unidades <= 0 && p.stockFinal > 0).sort((a, b) => b.stockFinal - a.stockFinal);
        if (sinVentas.length) {
            const top = sinVentas.slice(0, 4).map(p => `${p.nombre} (${p.stockFinal.toFixed(0)} u en stock)`).join(', ');
            alertas.push({
                nivel: 'info', tipo: 'sin ventas', titulo: `${sinVentas.length} producto(s) con stock y sin ventas`,
                detalle: `${top}${sinVentas.length > 4 ? ` y ${sinVentas.length - 4} más` : ''} no vendieron nada en el periodo seleccionado.`
            });
            addSug(`Evalúa promoción, reubicación o menor compra para ${sinVentas.slice(0, 3).map(p => p.nombre).join(', ')}: tienen stock y no vendieron en el periodo.`);
        }

        const agotados = cob.items.filter(x => x.riesgo === 'Quiebre pronto' || x.riesgo === 'Cobertura baja');
        const sinStock = cob.items.filter(x => x.riesgo === 'Sin stock');
        if (agotados.length || sinStock.length) {
            const nivel = agotados.length || sinStock.length ? 'alto' : 'medio';
            const partes = [];
            if (agotados.length) partes.push(`por agotarse: ${agotados.slice(0, 4).map(x => `${x.nombre} (${x.cobertura.toFixed(1)} día(s))`).join(', ')}${agotados.length > 4 ? ` y ${agotados.length - 4} más` : ''}`);
            if (sinStock.length) partes.push(`sin stock tras vender: ${sinStock.slice(0, 4).map(x => x.nombre).join(', ')}${sinStock.length > 4 ? ` y ${sinStock.length - 4} más` : ''}`);
            alertas.push({
                nivel, tipo: 'cobertura', titulo: 'Riesgo de quiebre de stock',
                detalle: `${partes.join('; ')}. Los productos con menos de 7 días de cobertura requieren reposición.`
            });
            addSug(`Programa reposición para ${agotados.slice(0, 3).map(x => x.nombre).join(', ') || sinStock.slice(0, 3).map(x => x.nombre).join(', ')}: la cobertura es menor a 7 días o el stock ya llegó a 0.`);
        }

        if (almacen && almacen.activo && almacen.totalProductos > 0) {
            const top = almacen.productos.slice()
                .sort((a, b) => num(b.cantidad) - num(a.cantidad))
                .slice(0, 3)
                .map(p => `${String(p.nombre).trim()} (${num(p.cantidad).toFixed(0)} u)`)
                .join(', ');
            alertas.push({
                nivel: 'info', tipo: 'almacen',
                titulo: `Almacén con stock disponible: ${almacen.totalUnidades.toFixed(0)} u en ${almacen.totalProductos} producto(s)`,
                detalle: `Valor a precio de venta: ${formatoMoneda(almacen.valorVenta)} · valor a costo: ${formatoMoneda(almacen.valorCosto)}.${top ? ` Mayores existencias: ${top}.` : ''}`
            });
            addSug(`Traslada al inventario de ventas los productos del almacén con mayor rotación${top ? ` (${top})` : ''}: ese stock todavía no se refleja en las ventas del periodo.`);
            const conAlmacen = cob.items.filter(x => x.stockAlmacen > 0 && (x.riesgo === 'Quiebre pronto' || x.riesgo === 'Cobertura baja' || x.riesgo === 'Sin stock'));
            if (conAlmacen.length) {
                const nombres = conAlmacen.slice(0, 4).map(x => `${x.nombre} (${x.stockAlmacen.toFixed(0)} u en almacén)`).join(', ');
                alertas.push({
                    nivel: 'medio', tipo: 'almacen',
                    titulo: `Reposición disponible en almacén para ${conAlmacen.length} producto(s)`,
                    detalle: `${nombres}${conAlmacen.length > 4 ? ` y ${conAlmacen.length - 4} más` : ''}. La cobertura ya incluye el stock del almacén; pásalos al inventario de ventas para reponerlos.`
                });
                addSug(`Usa el stock del almacén para reponer ${conAlmacen.slice(0, 3).map(x => x.nombre).join(', ')}: ya cuentan con existencias reservadas.`);
            }
        }

        if (trend.disponible && trend.pct <= -10) {
            alertas.push({
                nivel: trend.pct <= -20 ? 'alto' : 'medio', tipo: 'tendencia', titulo: `Ventas a la baja: ${trend.pct.toFixed(1)}%`,
                detalle: `${trend.texto} La segunda mitad del periodo vendió menos que la primera.`
            });
            addSug(`Las ventas bajaron ${Math.abs(trend.pct).toFixed(1)}% en la segunda mitad del periodo: revisa demanda, precios y promociones.`);
        } else if (trend.disponible && trend.pct >= 10) {
            alertas.push({
                nivel: 'info', tipo: 'tendencia', titulo: `Ventas al alza: +${trend.pct.toFixed(1)}%`,
                detalle: `${trend.texto} Aprovecha el impulso asegurando stock de los productos más vendidos.`
            });
        }

        alertas.sort((a, b) => (ORDEN_NIVEL[a.nivel] ?? 9) - (ORDEN_NIVEL[b.nivel] ?? 9));

        let nivelSalud = 'ok';
        let labelSalud = 'Salud buena';
        if (tot.dias === 0) {
            nivelSalud = 'warning';
            labelSalud = 'Sin datos suficientes';
        } else if (tot.ganancia < 0 || tot.margen < 0 || alertas.some(a => a.nivel === 'critico')) {
            nivelSalud = 'danger';
            labelSalud = 'Salud crítica';
        } else if (tot.margen < 15 || pctMerma > 5 || (trend.disponible && trend.pct <= -10) || alertas.some(a => a.nivel === 'alto')) {
            nivelSalud = 'warning';
            labelSalud = 'Requiere atención';
        }
        const detalleSalud = tot.dias === 0
            ? 'No hay datos en el rango: no se puede evaluar la salud del negocio.'
            : `Margen ${tot.margen.toFixed(1)}%, mermas ${pctMerma.toFixed(1)}% de las ventas, tendencia ${trend.disponible ? (trend.pct >= 0 ? '+' : '') + trend.pct.toFixed(1) + '%' : 'sin calcular'}, ${alertas.filter(a => a.nivel === 'critico' || a.nivel === 'alto').length} alerta(s) crítica(s)/alta(s).`;

        if (!sugerencias.length) {
            sugerencias.push('Sin acciones urgentes: mantén el control de costos, stock y mermas.');
        }

        return {
            alertas, sugerencias, tendencia: trend,
            faltantes: { cantidad: diasFaltantes.length, dias: diasFaltantes, pct: faltantesPct },
            duplicados: { cantidad: diasDuplicados.length, detalle: diasDuplicados },
            semaforo: { nivel: nivelSalud, label: labelSalud, detalle: detalleSalud },
            pctMerma, costoFaltantes
        };
    }

    function compararTotales(a, b) {
        function pct(vA, vB) {
            if (vA === 0) return vB === 0 ? 0 : null;
            return ((vB - vA) / Math.abs(vA)) * 100;
        }
        const ticketA = a.ticketPromedio !== undefined ? a.ticketPromedio : (a.dias > 0 ? a.ventas / a.dias : 0);
        const ticketB = b.ticketPromedio !== undefined ? b.ticketPromedio : (b.dias > 0 ? b.ventas / b.dias : 0);
        return [
            { label: 'Ventas Brutas', a: a.ventas, b: b.ventas, tipo: 'money', pct: pct(a.ventas, b.ventas) },
            { label: 'Costo de Ventas', a: a.costo, b: b.costo, tipo: 'money', pct: pct(a.costo, b.costo) },
            { label: 'Ganancia Neta', a: a.ganancia, b: b.ganancia, tipo: 'money', pct: pct(a.ganancia, b.ganancia) },
            { label: 'Mermas ($)', a: a.mermas, b: b.mermas, tipo: 'money', pct: pct(a.mermas, b.mermas) },
            { label: 'Unidades Vendidas', a: a.unidades, b: b.unidades, tipo: 'number', pct: pct(a.unidades, b.unidades) },
            { label: 'Días con actividad', a: a.dias, b: b.dias, tipo: 'number', pct: pct(a.dias, b.dias) },
            { label: 'Ticket promedio por día activo', a: ticketA, b: ticketB, tipo: 'money', pct: pct(ticketA, ticketB) }
        ];
    }

    function variacion(actual, anterior, formatoDif) {
        if (anterior === null || anterior === undefined || !Number.isFinite(anterior)) {
            return { disponible: false, dif: 0, pct: null, direccion: 'neutral', texto: 'Sin periodo anterior comparable' };
        }
        const dif = actual - anterior;
        let pct = null;
        if (anterior !== 0) pct = (dif / Math.abs(anterior)) * 100;
        else if (actual !== 0) pct = null;
        else pct = 0;
        const direccion = dif > 0.0001 ? 'sube' : dif < -0.0001 ? 'baja' : 'igual';
        const pctTxt = pct === null ? 'nuevo' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
        const textoDif = typeof formatoDif === 'function' ? formatoDif(dif) : `${dif > 0 ? '+' : ''}${formatoMoneda(dif)}`;
        return { disponible: true, dif, pct, direccion, texto: `${textoDif} (${pctTxt}) vs periodo anterior` };
    }

    window.AnalisisEstadistico = {
        DIAS_SEMANA, parseISO, isoDeFecha, sumarDias, diasCalendario, filtrarRango,
        rangoEsperado, rangoAnterior, totalesRango, ventasDia, valorInventarioDia,
        evolucionInventario, analizarProductos, tendenciaVentas, analisisABC,
        estacionalidadSemanal, anomaliasVentas, proyeccionCierreMes, coberturaStock,
        calcularRotacion, drillProducto, analizarAlertas, compararTotales, variacion
    };
})();

(function () {
    'use strict';
    const DB_NAME = 'almacenDB';
    const DB_VERSION = 4;
    const STORE = 'productos';
    const BACKUP_STORE = 'respaldos';
    const ALMACEN_STORE = 'almacen_productos';
    const META_STORE = 'meta';
    const ID_KEY = 'contadorProductos';
    const MAX_BACKUPS = 30;
    const DIAS_SIN_STOCK_ARCHIVO = 7;
    const CONFIG_KEY = 'tienda_config';

    function leerConfig() {
        try {
            const raw = localStorage.getItem(CONFIG_KEY);
            const obj = raw ? JSON.parse(raw) : {};
            return obj && typeof obj === 'object' ? obj : {};
        } catch (e) {
            return {};
        }
    }

    function guardarConfig(cambios) {
        const actual = leerConfig();
        const nuevo = Object.assign({}, actual, cambios || {});
        try { localStorage.setItem(CONFIG_KEY, JSON.stringify(nuevo)); } catch (e) { }
        return nuevo;
    }

    function almacenActivo() {
        return leerConfig().almacenActivo === true;
    }

    function num(v, permitirNegativo = false) {
        const n = parseFloat(v);
        if (isNaN(n)) return 0;
        return (n < 0 && !permitirNegativo) ? 0 : n;
    }

    function formatoMoneda(n) {
        const v = Number(n);
        return '$' + (Number.isFinite(v) ? v : 0).toFixed(2);
    }

    function normalizarNombre(s) {
        return String(s || '')
            .trim()
            .replace(/\s+/g, ' ')
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
    }

    // ============================================
    // IDENTIDAD DE PRODUCTOS (ID único, autoincremental e inmutable)
    // ============================================
    function idProducto(valor) {
        const raw = (valor && typeof valor === 'object') ? valor.id : valor;
        if (raw === null || raw === undefined || raw === '') return null;
        const n = Number(raw);
        return Number.isInteger(n) && n > 0 ? n : null;
    }

    // Clave de identidad para agrupar/cruzar datos: por ID si existe; si no (datos legacy), por nombre normalizado.
    function claveProducto(p) {
        const id = idProducto(p);
        if (id !== null) return 'id:' + id;
        const nombre = (p && typeof p === 'object') ? p.nombre : '';
        const norm = normalizarNombre(nombre);
        return norm ? 'nom:' + norm : '';
    }

    // Asigna IDs a items de días y productos de almacén (en memoria). Respeta IDs válidos existentes.
    // Los productos sin ID se enlazan por nombre normalizado con el primer ID conocido; si no, reciben uno nuevo.
    function asignarIDsEnMemoria(dias, almacen, siguienteBase) {
        const listaDias = Array.isArray(dias) ? dias : [];
        const listaAlm = Array.isArray(almacen) ? almacen : [];
        let maxId = 0;
        let cambiado = false;
        const porNombre = new Map();

        const registrar = (p) => {
            if (!p || typeof p !== 'object') return null;
            const id = idProducto(p);
            if (id === null) return null;
            if (p.id !== id) { p.id = id; cambiado = true; }
            if (id > maxId) maxId = id;
            const norm = normalizarNombre(p.nombre);
            if (norm && !porNombre.has(norm)) porNombre.set(norm, id);
            return id;
        };

        const ordenados = listaDias
            .filter(d => d && Array.isArray(d.items))
            .slice()
            .sort((a, b) => String(a.fecha || '').localeCompare(String(b.fecha || '')));

        // 1ª pasada: registrar todos los IDs existentes (para reutilizarlos por nombre)
        ordenados.forEach(d => d.items.forEach(registrar));
        listaAlm.forEach(registrar);

        let siguiente = Math.max(maxId + 1, Math.max(1, Math.floor(Number(siguienteBase) || 1)));
        // 2ª pasada: asignar IDs faltantes cronológicamente
        ordenados.forEach(d => {
            d.items.forEach(p => {
                if (!p || typeof p !== 'object') return;
                if (idProducto(p) !== null) return;
                const norm = normalizarNombre(p.nombre);
                let id = norm && porNombre.has(norm) ? porNombre.get(norm) : null;
                if (id === null) {
                    id = siguiente++;
                    if (norm) porNombre.set(norm, id);
                }
                p.id = id;
                cambiado = true;
                if (id > maxId) maxId = id;
            });
        });
        listaAlm.forEach(p => {
            if (!p || typeof p !== 'object') return;
            if (idProducto(p) !== null) return;
            const norm = normalizarNombre(p.nombre);
            let id = norm && porNombre.has(norm) ? porNombre.get(norm) : null;
            if (id === null) {
                id = siguiente++;
                if (norm) porNombre.set(norm, id);
            }
            p.id = id;
            cambiado = true;
            if (id > maxId) maxId = id;
        });

        return { dias: listaDias, almacen: listaAlm, maxId, cambiado };
    }

    function maxIdEnDatos(dias, almacen) {
        let maxId = 0;
        const ver = (p) => { const id = idProducto(p); if (id !== null && id > maxId) maxId = id; };
        (Array.isArray(dias) ? dias : []).forEach(d => {
            if (d && Array.isArray(d.items)) d.items.forEach(ver);
        });
        (Array.isArray(almacen) ? almacen : []).forEach(ver);
        return maxId;
    }

    // V3 -> V4: migración dentro de onupgradeneeded (transacción versionchange)
    function migrarEsquemaV4(database, tx, oldVersion) {
        if (!database.objectStoreNames.contains(STORE)) {
            database.createObjectStore(STORE, { keyPath: 'fecha' });
        }
        if (!database.objectStoreNames.contains(BACKUP_STORE)) {
            database.createObjectStore(BACKUP_STORE, { keyPath: 'id', autoIncrement: true });
        }
        if (!database.objectStoreNames.contains(META_STORE)) {
            database.createObjectStore(META_STORE, { keyPath: 'clave' });
        }

        const esFresca = oldVersion === 0;
        let almacenAntiguo = null;
        if (!database.objectStoreNames.contains(ALMACEN_STORE)) {
            database.createObjectStore(ALMACEN_STORE, { keyPath: 'id' });
        } else if (oldVersion > 0 && oldVersion < 4) {
            // El almacén antiguo usaba keyPath 'nombre'; se recrea con keyPath 'id'.
            almacenAntiguo = tx.objectStore(ALMACEN_STORE);
        }

        if (esFresca) {
            tx.objectStore(META_STORE).put({ clave: ID_KEY, valor: 0 });
            return;
        }
        if (oldVersion >= 4) return;

        let dias = [];
        let almacen = [];
        let diasListos = false;
        let almacenListos = !almacenAntiguo;

        const aplicar = () => {
            if (!diasListos || !almacenListos) return;
            if (almacenAntiguo) {
                database.deleteObjectStore(ALMACEN_STORE);
                database.createObjectStore(ALMACEN_STORE, { keyPath: 'id' });
            }
            const res = asignarIDsEnMemoria(dias, almacen, 1);
            const prodStore = tx.objectStore(STORE);
            res.dias.forEach(d => { if (d && Array.isArray(d.items)) prodStore.put(d); });
            const almStore = tx.objectStore(ALMACEN_STORE);
            res.almacen.forEach(p => { if (p) almStore.put(p); });
            tx.objectStore(META_STORE).put({ clave: ID_KEY, valor: res.maxId });
        };

        const reqDias = tx.objectStore(STORE).getAll();
        reqDias.onsuccess = () => { dias = reqDias.result || []; diasListos = true; aplicar(); };
        if (almacenAntiguo) {
            const reqAlm = almacenAntiguo.getAll();
            reqAlm.onsuccess = () => { almacen = reqAlm.result || []; almacenListos = true; aplicar(); };
        }
    }

    function abrirDB() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const database = e.target.result;
                const tx = e.target.transaction;
                migrarEsquemaV4(database, tx, e.oldVersion || 0);
            };
            req.onsuccess = async (e) => {
                const database = e.target.result;
                try {
                    await migrarIDs(database);
                } catch (err) {
                    console.error('No se pudieron verificar los IDs de productos:', err);
                }
                resolve(database);
            };
            req.onerror = (e) => reject(e.target.error);
            req.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña.'));
        });
    }

    // Reserva N IDs consecutivos del contador persistente (atómico en una transacción)
    function reservarIDs(db, cantidad) {
        const n = Math.max(1, Math.floor(Number(cantidad) || 1));
        return new Promise((resolve, reject) => {
            let tx;
            try { tx = db.transaction(META_STORE, 'readwrite'); } catch (e) { reject(e); return; }
            const store = tx.objectStore(META_STORE);
            const getReq = store.get(ID_KEY);
            let inicio = 1;
            getReq.onsuccess = () => {
                const actual = getReq.result ? Math.max(0, Math.floor(Number(getReq.result.valor) || 0)) : 0;
                inicio = actual + 1;
                store.put({ clave: ID_KEY, valor: actual + n });
            };
            tx.oncomplete = () => {
                const ids = [];
                for (let i = 0; i < n; i++) ids.push(inicio + i);
                resolve(ids);
            };
            tx.onerror = () => reject(tx.error || getReq.error);
            tx.onabort = () => reject(tx.error || new Error('No se pudo reservar el ID de producto.'));
        });
    }

    async function siguienteID(db) {
        const ids = await reservarIDs(db, 1);
        return ids[0];
    }

    function obtenerContador(db) {
        return new Promise((resolve, reject) => {
            let tx;
            try { tx = db.transaction(META_STORE, 'readonly'); } catch (e) { reject(e); return; }
            const req = tx.objectStore(META_STORE).get(ID_KEY);
            req.onsuccess = () => resolve(req.result ? Math.max(0, Math.floor(Number(req.result.valor) || 0)) : 0);
            req.onerror = () => reject(req.error);
        });
    }

    // Garantiza que el contador sea al menos maxUsado (para imports que traen IDs)
    function asegurarContador(db, maxUsado) {
        const objetivo = Math.max(0, Math.floor(Number(maxUsado) || 0));
        return new Promise((resolve, reject) => {
            let tx;
            try { tx = db.transaction(META_STORE, 'readwrite'); } catch (e) { reject(e); return; }
            const store = tx.objectStore(META_STORE);
            const getReq = store.get(ID_KEY);
            getReq.onsuccess = () => {
                const actual = getReq.result ? Math.max(0, Math.floor(Number(getReq.result.valor) || 0)) : 0;
                if (actual < objetivo) store.put({ clave: ID_KEY, valor: objetivo });
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || getReq.error);
            tx.onabort = () => reject(tx.error);
        });
    }

    // Repara/asigna IDs faltantes de forma idempotente y alinea el contador.
    function migrarIDs(db) {
        return new Promise((resolve, reject) => {
            let tx;
            try { tx = db.transaction([STORE, ALMACEN_STORE, META_STORE], 'readwrite'); }
            catch (e) { reject(e); return; }
            const diasReq = tx.objectStore(STORE).getAll();
            const almReq = tx.objectStore(ALMACEN_STORE).getAll();
            const metaReq = tx.objectStore(META_STORE).get(ID_KEY);
            let dias = null, almacen = null, meta = null, aplicado = false;
            const aplicar = () => {
                if (aplicado || dias === null || almacen === null || meta === null) return;
                aplicado = true;
                const valorActual = meta ? Math.max(0, Math.floor(Number(meta.valor) || 0)) : 0;
                const res = asignarIDsEnMemoria(dias, almacen, valorActual + 1);
                if (res.cambiado) {
                    const prodStore = tx.objectStore(STORE);
                    res.dias.forEach(d => { if (d && Array.isArray(d.items)) prodStore.put(d); });
                    const almStore = tx.objectStore(ALMACEN_STORE);
                    res.almacen.forEach(p => { if (p) almStore.put(p); });
                }
                // El contador nunca retrocede: los IDs ya emitidos no se reutilizan
                // aunque se borren productos, se limpie la BD o se restaure un respaldo antiguo.
                const nuevoValor = Math.max(valorActual, res.maxId);
                if (!meta || valorActual !== nuevoValor) {
                    tx.objectStore(META_STORE).put({ clave: ID_KEY, valor: nuevoValor });
                }
            };
            diasReq.onsuccess = () => { dias = diasReq.result || []; aplicar(); };
            almReq.onsuccess = () => { almacen = almReq.result || []; aplicar(); };
            metaReq.onsuccess = () => { meta = metaReq.result || null; aplicar(); };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || diasReq.error);
            tx.onabort = () => reject(tx.error || new Error('Migración de IDs cancelada.'));
        });
    }

    function celdaCsvSegura(v) {
        const s = String(v == null ? '' : v);
        if (/^\s*-?\d+(\.\d+)?\s*$/.test(s)) return s;
        if (/^[\t\r\n]/.test(s) || /^\s*[=+\-@]/.test(s)) return "'" + s;
        return s;
    }

    function calcularVendido(p) {
        return num(p.inicio) + num(p.entradas) - num(p.mermas) - num(p.final);
    }

    function calcularCosto(p) {
        return num(p.costo !== undefined ? p.costo : p.precio);
    }

    function calcularVentas(p) {
        return calcularVendido(p) * num(p.precio);
    }

    function calcularCostoVentas(p) {
        return calcularVendido(p) * calcularCosto(p);
    }

    function calcularGanancia(p) {
        return calcularVentas(p) - calcularCostoVentas(p);
    }

    function calcularMermaValor(p) {
        return num(p.mermas) * num(p.precio);
    }

    function dbGetAllStore(db, storeName) {
        return new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(storeName, 'readonly');
            } catch (e) {
                resolve([]);
                return;
            }
            let req;
            try {
                req = tx.objectStore(storeName).getAll();
            } catch (e) {
                resolve([]);
                return;
            }
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
    }

    function dbGetAll(db) {
        return dbGetAllStore(db, STORE);
    }

    function almacenProductos(db) {
        return dbGetAllStore(db, ALMACEN_STORE).catch(() => []);
    }

    function formatearFechaEs(iso) {
        const [y, m, d] = iso.split('-');
        return `${d}/${m}/${y}`;
    }

    function hoyISO() {
        const d = new Date();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${d.getFullYear()}-${m}-${day}`;
    }

    function formatearMesEs(yyyymm) {
        const [y, m] = yyyymm.split('-');
        const nombres = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
        return `${nombres[parseInt(m, 10) - 1]} ${y}`;
    }

    function restarDias(iso, dias) {
        const [y, m, d] = iso.split('-').map(Number);
        const fecha = new Date(y, m - 1, d);
        fecha.setDate(fecha.getDate() - dias);
        return `${fecha.getFullYear()}-${String(fecha.getMonth() + 1).padStart(2, '0')}-${String(fecha.getDate()).padStart(2, '0')}`;
    }

    function fechaISOValida(iso) {
        return typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso);
    }

    function diasEntreISO(desde, hasta) {
        if (!fechaISOValida(desde) || !fechaISOValida(hasta)) return 0;
        const [y1, m1, d1] = desde.split('-').map(Number);
        const [y2, m2, d2] = hasta.split('-').map(Number);
        return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
    }

    function estadoProducto(p) {
        return p && p.estado === 'archivado' ? 'archivado' : 'activo';
    }

    function esProductoArchivado(p) {
        return estadoProducto(p) === 'archivado';
    }

    function evaluarArchivoHistorial(dias) {
        const ordenados = (dias || [])
            .filter(d => d && fechaISOValida(d.fecha) && Array.isArray(d.items))
            .slice()
            .sort((a, b) => a.fecha.localeCompare(b.fecha));
        const refs = new Map();
        const cambiados = [];
        const productosArchivados = new Set();
        let archivados = 0;

        ordenados.forEach(dia => {
            let cambioDia = false;
            dia.items.forEach(p => {
                if (!p || !p.nombre) return;
                const clave = claveProducto(p);
                if (!clave) return;
                let ref = refs.get(clave);
                if (!ref) {
                    ref = { primera: dia.fecha, ultimoConStock: null, ultimaReactivacion: null };
                    refs.set(clave, ref);
                }
                if (esProductoArchivado(p)) return;
                if (fechaISOValida(p.estadoFecha) && p.estadoFecha <= dia.fecha &&
                    (!ref.ultimaReactivacion || p.estadoFecha > ref.ultimaReactivacion)) {
                    ref.ultimaReactivacion = p.estadoFecha;
                }
                if (num(p.final) > 0 || num(p.entradas) > 0) {
                    ref.ultimoConStock = dia.fecha;
                    return;
                }
                const base = [ref.ultimoConStock, ref.ultimaReactivacion].filter(Boolean).sort().pop();
                const diasSinStock = base
                    ? diasEntreISO(base, dia.fecha)
                    : diasEntreISO(ref.primera, dia.fecha) + 1;
                if (diasSinStock > DIAS_SIN_STOCK_ARCHIVO) {
                    p.estado = 'archivado';
                    p.estadoFecha = dia.fecha;
                    cambioDia = true;
                    archivados++;
                    productosArchivados.add(clave);
                }
            });
            if (cambioDia) cambiados.push(dia);
        });

        return { cambiados, archivados, productosArchivados, totalDias: ordenados.length };
    }

    function obtenerSemanaISO(fechaStr) {
        const date = new Date(fechaStr);
        date.setHours(0, 0, 0, 0);
        date.setDate(date.getDate() + 3 - (date.getDay() + 6) % 7);
        const week1 = new Date(date.getFullYear(), 0, 4);
        const weekNum = 1 + Math.round(((date.getTime() - week1.getTime()) / 86400000 - 3 + (week1.getDay() + 6) % 7) / 7);
        return `${date.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
    }

    window.AlmacenCore = {
        DB_NAME, DB_VERSION, STORE, BACKUP_STORE, ALMACEN_STORE, META_STORE, ID_KEY, MAX_BACKUPS, DIAS_SIN_STOCK_ARCHIVO, CONFIG_KEY,
        num, formatoMoneda, normalizarNombre, celdaCsvSegura, formatearMesEs,
        calcularVendido, calcularCosto, calcularVentas, calcularCostoVentas,
        calcularGanancia, calcularMermaValor,
        leerConfig, guardarConfig, almacenActivo,
        abrirDB, dbGetAll, dbGetAllStore, almacenProductos,
        idProducto, claveProducto, asignarIDsEnMemoria, maxIdEnDatos,
        reservarIDs, siguienteID, obtenerContador, asegurarContador, migrarIDs,
        formatearFechaEs, hoyISO, restarDias, obtenerSemanaISO,
        fechaISOValida, diasEntreISO, estadoProducto, esProductoArchivado, evaluarArchivoHistorial
    };
})();

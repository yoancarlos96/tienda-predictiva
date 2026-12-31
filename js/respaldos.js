(function () {
    'use strict';
    const Core = window.AlmacenCore;
    const { STORE, BACKUP_STORE, MAX_BACKUPS, hoyISO } = Core;

    function put(db, storeName, obj) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).put(obj);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }

    function del(db, storeName, key) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).delete(key);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function clear(db, storeName) {
        return new Promise((resolve, reject) => {
            const tx = db.transaction(storeName, 'readwrite');
            const req = tx.objectStore(storeName).clear();
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    }

    function listar(db) {
        return new Promise((resolve, reject) => {
            let tx;
            try {
                tx = db.transaction(BACKUP_STORE, 'readonly');
            } catch (e) {
                resolve([]);
                return;
            }
            const req = tx.objectStore(BACKUP_STORE).openCursor();
            const arr = [];
            req.onsuccess = () => {
                const cursor = req.result;
                if (!cursor) {
                    resolve(arr.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)));
                    return;
                }
                arr.push(Object.assign({}, cursor.value, { id: cursor.key }));
                cursor.continue();
            };
            req.onerror = () => reject(req.error);
        });
    }

    async function crear(db, tipo) {
        const dias = await Core.dbGetAll(db);
        const diasConDatos = dias.filter(r => r.items && r.items.length > 0);
        const totalProductos = diasConDatos.reduce((s, d) => s + d.items.length, 0);
        const backup = {
            timestamp: Date.now(), fecha: hoyISO(), tipo: tipo || 'manual',
            dias: diasConDatos.map(r => ({ fecha: r.fecha, items: r.items })),
            meta: { diasCount: diasConDatos.length, productosCount: totalProductos }
        };
        backup.tamano = JSON.stringify(backup).length;
        backup.id = await put(db, BACKUP_STORE, backup);
        const todos = await listar(db);
        if (todos.length > MAX_BACKUPS) {
            for (const b of todos.slice(MAX_BACKUPS)) await del(db, BACKUP_STORE, b.id);
        }
        return backup;
    }

    async function backupAutomaticoDiario(db) {
        const todos = await listar(db);
        const hoy = hoyISO();
        if (!todos.some(b => b.fecha === hoy && b.tipo === 'auto')) await crear(db, 'auto');
    }

    async function restaurar(db, backup) {
        await clear(db, STORE);
        for (const d of (backup.dias || [])) await put(db, STORE, d);
        // Los respaldos antiguos pueden no traer IDs: se reparan enlazando por nombre con el almacén
        if (Core && typeof Core.migrarIDs === 'function') {
            try { await Core.migrarIDs(db); } catch (e) { console.error('No se pudieron reparar los IDs tras restaurar:', e); }
        }
    }

    async function eliminar(db, id) {
        await del(db, BACKUP_STORE, id);
    }

    async function limpiar(db) {
        await clear(db, BACKUP_STORE);
    }

    function exportar(lista) {
        if (!lista || !lista.length) return false;
        const salida = { app: 'Almacen', exportado: new Date().toISOString(), respaldos: lista };
        const blob = new Blob([JSON.stringify(salida, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `respaldos_${hoyISO()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
    }

    window.RespaldosApp = { listar, crear, backupAutomaticoDiario, restaurar, eliminar, limpiar, exportar };
})();

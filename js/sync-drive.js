(function () {
    'use strict';

    // ============================================
    // CONFIGURACIÓN - Cambia estos valores
    // ============================================
    const CONFIG_KEY = 'gdrive_config';
    const FILE_NAME = 'almacen_backup.json';
    const FILE_MIME = 'application/json';

    let accessToken = null;
    let tokenExpiry = 0;
    let syncStatus = null;

    // ============================================
    // ESTADO DE SINCRONIZACIÓN
    // ============================================
    function getSyncState() {
        try {
            return JSON.parse(localStorage.getItem('sync_state')) || {};
        } catch {
            return {};
        }
    }

    function setSyncState(state) {
        localStorage.setItem('sync_state', JSON.stringify(state));
    }

    function getConfig() {
        try {
            return JSON.parse(localStorage.getItem(CONFIG_KEY)) || {};
        } catch {
            return {};
        }
    }

    function setConfig(config) {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    }

    // ============================================
    // TOAST NOTIFICATIONS
    // ============================================
    function toast(msg, tipo) {
        let el = document.getElementById('syncToast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'syncToast';
            el.style.cssText = `
                position: fixed; bottom: 70px; left: 50%; transform: translateX(-50%) translateY(100px);
                padding: 12px 22px; border-radius: 6px; font-size: 14px; font-weight: 600;
                box-shadow: 0 4px 12px rgba(0,0,0,0.25); opacity: 0; transition: all 0.3s;
                z-index: 300; max-width: 90vw; text-align: center; font-family: 'Segoe UI', Arial, sans-serif;
            `;
            document.body.appendChild(el);
        }
        el.textContent = msg;
        el.style.background = tipo === 'error' ? '#dc3545' : tipo === 'warning' ? '#ffc107' : tipo === 'info' ? '#17a2b8' : '#28a745';
        el.style.color = tipo === 'warning' ? '#212529' : '#fff';
        el.style.opacity = '1';
        el.style.transform = 'translateX(-50%) translateY(0)';
        clearTimeout(el._timer);
        el._timer = setTimeout(() => {
            el.style.opacity = '0';
            el.style.transform = 'translateX(-50%) translateY(100px)';
        }, 3000);
    }

    // ============================================
    // GOOGLE AUTH
    // ============================================
    function isConfigured() {
        const config = getConfig();
        return !!config.clientId;
    }

    function getAccessToken() {
        if (accessToken && Date.now() < tokenExpiry) {
            return accessToken;
        }
        // Check if GIS token is available
        if (window.google && google.accounts && google.accounts.oauth2) {
            // GIS stores token internally, we need to request a new one
        }
        return null;
    }

    async function requestToken() {
        const config = getConfig();
        if (!config.clientId) {
            throw new Error('No se ha configurado el Client ID de Google Drive.');
        }

        return new Promise((resolve, reject) => {
            const client = google.accounts.oauth2.initTokenClient({
                client_id: config.clientId,
                scope: 'https://www.googleapis.com/auth/drive.file',
                callback: (response) => {
                    if (response.error) {
                        reject(new Error('Error de autenticación: ' + response.error));
                        return;
                    }
                    accessToken = response.access_token;
                    tokenExpiry = Date.now() + (response.expires_in - 60) * 1000;
                    resolve(accessToken);
                },
                error_callback: (err) => {
                    reject(new Error('Error de autenticación: ' + err.message));
                }
            });
            client.requestAccessToken();
        });
    }

    async function ensureAuth() {
        let token = getAccessToken();
        if (!token) {
            token = await requestToken();
        }
        return token;
    }

    // ============================================
    // GOOGLE DRIVE API
    // ============================================
    async function findBackupFile(token) {
        const query = encodeURIComponent(
            `name='${FILE_NAME}' and mimeType='${FILE_MIME}' and trashed=false`
        );
        const res = await fetch(
            `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,modifiedTime,size)`,
            { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) throw new Error('Error al buscar archivo en Drive');
        const data = await res.json();
        return data.files && data.files.length > 0 ? data.files[0] : null;
    }

    async function uploadToDrive(token, jsonData, fileId) {
        const blob = new Blob([JSON.stringify(jsonData, null, 2)], { type: FILE_MIME });

        if (fileId) {
            // Update existing file
            const res = await fetch(
                `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
                {
                    method: 'PATCH',
                    headers: {
                        Authorization: `Bearer ${token}`,
                        'Content-Type': FILE_MIME
                    },
                    body: blob
                }
            );
            if (!res.ok) throw new Error('Error al subir a Drive');
            return fileId;
        } else {
            // Create new file
            const metadata = { name: FILE_NAME, mimeType: FILE_MIME };
            const form = new FormData();
            form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
            form.append('file', blob);

            const res = await fetch(
                'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
                {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${token}` },
                    body: form
                }
            );
            if (!res.ok) throw new Error('Error al crear archivo en Drive');
            const data = await res.json();
            return data.id;
        }
    }

    async function downloadFromDrive(token, fileId) {
        const res = await fetch(
            `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
            { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok) throw new Error('Error al descargar de Drive');
        return await res.json();
    }

    // ============================================
    // EXPORTAR DATOS LOCALES
    // ============================================
    async function exportarDatosLocales() {
        const Core = window.AlmacenCore;
        const db = await Core.abrirDB();
        const todos = await Core.dbGetAll(db);

        // Also get warehouse data
        let almacenProductos = [];
        try {
            const tx = db.transaction('almacen_productos', 'readonly');
            const req = tx.objectStore('almacen_productos').getAll();
            almacenProductos = await new Promise((res, rej) => {
                req.onsuccess = () => res(req.result || []);
                req.onerror = () => rej(req.error);
            });
        } catch (e) {
            // Warehouse store might not exist yet
        }

        return {
            app: 'Control de Almacén',
            exportado: new Date().toISOString(),
            version: Core.DB_VERSION,
            dias: todos
                .filter(r => r.items && r.items.length > 0)
                .sort((a, b) => a.fecha.localeCompare(b.fecha))
                .map(r => ({
                    fecha: r.fecha,
                    productos: r.items.map(p => {
                        const item = {
                            nombre: p.nombre,
                            precio: parseFloat(p.precio) || 0,
                            costo: parseFloat(p.costo !== undefined ? p.costo : p.precio) || 0,
                            inicio: parseFloat(p.inicio) || 0,
                            entradas: parseFloat(p.entradas) || 0,
                            mermas: parseFloat(p.mermas) || 0,
                            final: parseFloat(p.final) || 0,
                            estado: p.estado === 'archivado' ? 'archivado' : 'activo'
                        };
                        const pid = Core.idProducto(p);
                        if (pid !== null) item.id = pid;
                        if (p.estadoFecha) item.estadoFecha = p.estadoFecha;
                        return item;
                    })
                })),
            almacen: almacenProductos.map(p => {
                const item = {
                    nombre: p.nombre,
                    precio: parseFloat(p.precio) || 0,
                    costo: parseFloat(p.costo) || 0,
                    cantidad: parseFloat(p.cantidad) || 0
                };
                const pid = Core.idProducto(p);
                if (pid !== null) item.id = pid;
                return item;
            })
        };
    }

    // ============================================
    // IMPORTAR DATOS A LOCAL
    // ============================================
    async function importarDatosLocales(data) {
        const Core = window.AlmacenCore;
        const db = await Core.abrirDB();

        const dias = (data.dias || []).map(dia => ({
            fecha: dia.fecha,
            items: (dia.productos || []).map(p => {
                const item = {
                    nombre: String(p.nombre),
                    precio: parseFloat(p.precio) || 0,
                    costo: parseFloat(p.costo !== undefined ? p.costo : p.precio) || 0,
                    inicio: parseFloat(p.inicio) || 0,
                    entradas: parseFloat(p.entradas) || 0,
                    mermas: parseFloat(p.mermas) || 0,
                    final: parseFloat(p.final) || 0,
                    estado: p.estado === 'archivado' ? 'archivado' : 'activo'
                };
                if (Core.idProducto(p) !== null) item.id = Core.idProducto(p);
                if (p.estadoFecha) item.estadoFecha = p.estadoFecha;
                return item;
            })
        }));
        const importaAlmacen = Array.isArray(data.almacen) && data.almacen.length > 0;
        const almacenImport = importaAlmacen
            ? data.almacen.map(p => {
                const item = {
                    nombre: String(p.nombre),
                    precio: parseFloat(p.precio) || 0,
                    costo: parseFloat(p.costo) || 0,
                    cantidad: parseFloat(p.cantidad) || 0
                };
                if (Core.idProducto(p) !== null) item.id = Core.idProducto(p);
                return item;
            })
            : [];
        let contador = 0;
        try { contador = await Core.obtenerContador(db); } catch (e) { contador = 0; }
        // Si el almacén local se conserva, se usa para enlazar por nombre los productos legacy sin ID
        let almacenLocal = [];
        if (!importaAlmacen) {
            try { almacenLocal = (await Core.almacenProductos(db)).map(p => Object.assign({}, p)); } catch (e) { almacenLocal = []; }
        }
        const res = Core.asignarIDsEnMemoria(dias, importaAlmacen ? almacenImport : almacenLocal, contador + 1);

        // Import inventory days
        try {
            const tx1 = db.transaction('productos', 'readwrite');
            const store1 = tx1.objectStore('productos');
            await new Promise((res, rej) => {
                const clearReq = store1.clear();
                clearReq.onsuccess = res;
                clearReq.onerror = rej;
            });
            for (const dia of res.dias) {
                await new Promise((res, rej) => {
                    const req = store1.put({ fecha: dia.fecha, items: dia.items });
                    req.onsuccess = res;
                    req.onerror = rej;
                });
            }
        } catch (e) {
            console.error('No se pudieron importar los días:', e);
        }

        // Import warehouse
        if (importaAlmacen) {
            try {
                const tx2 = db.transaction('almacen_productos', 'readwrite');
                const store2 = tx2.objectStore('almacen_productos');
                await new Promise((res, rej) => {
                    const clearReq = store2.clear();
                    clearReq.onsuccess = res;
                    clearReq.onerror = rej;
                });
                for (const p of res.almacen) {
                    await new Promise((res, rej) => {
                        const req = store2.put(p);
                        req.onsuccess = res;
                        req.onerror = rej;
                    });
                }
            } catch (e) {
                console.warn('No se pudo importar almacén:', e);
            }
        }
        try { await Core.asegurarContador(db, Math.max(res.maxId, contador)); } catch (e) { }

        return {
            dias: (data.dias || []).length,
            almacen: importaAlmacen ? res.almacen.length : 0
        };
    }

    // ============================================
    // OPERACIONES DE SINCRONIZACIÓN
    // ============================================
    async function sincronizarSubida() {
        toast('Subiendo datos a Google Drive...', 'info');
        try {
            const token = await ensureAuth();
            const data = await exportarDatosLocales();
            const state = getSyncState();
            const fileId = await uploadToDrive(token, data, state.fileId);
            setSyncState({
                fileId,
                lastSync: new Date().toISOString(),
                lastDirection: 'upload'
            });
            toast(`✅ ${data.dias.length} días subidos a Drive`, 'success');
            updateSyncButton();
        } catch (e) {
            console.error(e);
            toast('❌ Error: ' + e.message, 'error');
        }
    }

    async function sincronizarDescarga() {
        toast('Descargando datos de Google Drive...', 'info');
        try {
            const token = await ensureAuth();
            let state = getSyncState();
            let file = null;

            // Find file
            if (state.fileId) {
                try {
                    file = { id: state.fileId };
                } catch (e) {
                    file = null;
                }
            }
            if (!file) {
                file = await findBackupFile(token);
            }
            if (!file) {
                toast('No se encontró backup en Drive. Sube primero.', 'warning');
                return;
            }

            const data = await downloadFromDrive(token, file.id);
            const diasDrive = Array.isArray(data.dias) ? data.dias.length : 0;
            const almDrive = Array.isArray(data.almacen) ? data.almacen.length : 0;
            if (!confirm(
                'Se descargaron ' + diasDrive + ' día(s) de inventario y ' + almDrive + ' producto(s) de almacén desde Google Drive.\n\n' +
                '¿Reemplazar los datos locales? Se borrarán el inventario y el almacén actuales de este navegador.\n' +
                'Esta acción no se puede deshacer.'
            )) {
                toast('Descarga cancelada', 'warning');
                return;
            }
            const result = await importarDatosLocales(data);
            setSyncState({
                fileId: file.id,
                lastSync: new Date().toISOString(),
                lastDirection: 'download'
            });
            toast(`✅ ${result.dias} días descargados de Drive`, 'success');
            updateSyncButton();

            // Reload page to show data
            setTimeout(() => window.location.reload(), 1500);
        } catch (e) {
            console.error(e);
            toast('❌ Error: ' + e.message, 'error');
        }
    }

    async function sincronizarAuto() {
        // Determine direction based on last sync
        const state = getSyncState();
        if (!state.lastSync) {
            // First time: upload
            await sincronizarSubida();
        } else {
            // Check which is newer
            const localDate = await getLastLocalDate();
            const syncDate = state.lastSync;
            if (localDate && localDate > syncDate.slice(0, 10)) {
                await sincronizarSubida();
            } else {
                await sincronizarDescarga();
            }
        }
    }

    async function getLastLocalDate() {
        try {
            const Core = window.AlmacenCore;
            const db = await Core.abrirDB();
            const todos = await Core.dbGetAll(db);
            const fechas = todos.map(r => r.fecha).sort();
            return fechas.length > 0 ? fechas[fechas.length - 1] : null;
        } catch {
            return null;
        }
    }

    // ============================================
    // UI - PANEL DE SINCRONIZACIÓN
    // ============================================
    function updateSyncButton() {
        const btn = document.getElementById('btnSync');
        if (!btn) return;
        const state = getSyncState();
        const configured = isConfigured();

        if (!configured) {
            btn.innerHTML = '☁️ Configurar Drive';
            btn.title = 'Configurar Google Drive para sincronizar';
            btn.className = 'btn btn-warning';
        } else if (state.lastSync) {
            const fecha = state.lastSync.slice(0, 10);
            const hora = state.lastSync.slice(11, 16);
            btn.innerHTML = `☁️ Sincronizado ${fecha}`;
            btn.title = `Última sincronización: ${fecha} ${hora}\nClick para sincronizar`;
            btn.className = 'btn btn-success';
        } else {
            btn.innerHTML = '☁️ Sincronizar';
            btn.title = 'Sincronizar con Google Drive';
            btn.className = 'btn btn-info';
        }
    }

    function showSyncPanel() {
        const configured = isConfigured();
        const state = getSyncState();

        let overlay = document.getElementById('syncOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'syncOverlay';
            overlay.style.cssText = `
                display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.5);
                justify-content: center; align-items: center; z-index: 500; padding: 15px;
            `;
            overlay.innerHTML = `
                <div style="background: white; padding: 25px; border-radius: 10px; width: 100%; max-width: 480px; box-shadow: 0 10px 30px rgba(0,0,0,0.3);">
                    <h2 style="margin: 0 0 15px; color: #333;">☁️ Sincronización Google Drive</h2>
                    <div id="syncContent"></div>
                    <div style="display: flex; gap: 10px; justify-content: flex-end; margin-top: 20px;">
                        <button id="syncClose" style="padding: 8px 16px; border: none; border-radius: 5px; cursor: pointer; background: #6c757d; color: white; font-weight: 600;">Cerrar</button>
                    </div>
                </div>
            `;
            document.body.appendChild(overlay);
            document.getElementById('syncClose').addEventListener('click', () => {
                overlay.style.display = 'none';
            });
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) overlay.style.display = 'none';
            });
        }

        const content = document.getElementById('syncContent');
        if (!configured) {
            content.innerHTML = `
                <p style="color: #666; line-height: 1.6;">
                    Para sincronizar con Google Drive, necesitas crear un <strong>Client ID</strong> de Google (gratuito).
                </p>
                <div style="background: #f8f9fa; border: 1px solid #dee2e6; border-radius: 6px; padding: 15px; margin: 15px 0; font-size: 13px; line-height: 1.8;">
                    <strong>Pasos:</strong><br>
                    1. Ve a <a href="https://console.cloud.google.com/" target="_blank" style="color: #007bff;">console.cloud.google.com</a><br>
                    2. Crea un proyecto nuevo<br>
                    3. Activa la <strong>Google Drive API</strong><br>
                    4. Crea credenciales <strong>OAuth Client ID</strong> (tipo: Web application)<br>
                    5. Agrega tu dominio en <em>Authorized JavaScript origins</em><br>
                    6. Copia el <strong>Client ID</strong> y pégalo abajo
                </div>
                <div style="margin: 15px 0;">
                    <label style="display: block; font-weight: 600; margin-bottom: 5px;">Client ID:</label>
                    <input type="text" id="clientIdInput" placeholder="xxxxxxxx.apps.googleusercontent.com" style="width: 100%; padding: 10px; border: 1px solid #ccc; border-radius: 5px; font-size: 14px; box-sizing: border-box;">
                </div>
                <button id="saveConfig" style="width: 100%; padding: 10px; border: none; border-radius: 5px; cursor: pointer; background: #007bff; color: white; font-weight: 600; font-size: 15px;">Guardar Configuración</button>
            `;
            document.getElementById('saveConfig').addEventListener('click', () => {
                const clientId = document.getElementById('clientIdInput').value.trim();
                if (!clientId) {
                    toast('Ingresa un Client ID válido', 'error');
                    return;
                }
                setConfig({ clientId });
                toast('✅ Configuración guardada', 'success');
                overlay.style.display = 'none';
                updateSyncButton();
                // Reload to load GIS script
                setTimeout(() => window.location.reload(), 1000);
            });
        } else {
            const lastSync = state.lastSync ? new Date(state.lastSync).toLocaleString('es') : 'Nunca';
            content.innerHTML = `
                <div style="background: #e8f5e9; border: 1px solid #4caf50; border-radius: 6px; padding: 12px; margin-bottom: 15px; font-size: 14px;">
                    ✅ <strong>Google Drive configurado</strong><br>
                    Última sincronización: ${lastSync}
                </div>
                <div style="display: flex; flex-direction: column; gap: 10px;">
                    <button id="syncUpload" style="padding: 12px; border: none; border-radius: 6px; cursor: pointer; background: #28a745; color: white; font-weight: 600; font-size: 15px;">
                        ⬆️ Subir datos a Drive
                    </button>
                    <button id="syncDownload" style="padding: 12px; border: none; border-radius: 6px; cursor: pointer; background: #17a2b8; color: white; font-weight: 600; font-size: 15px;">
                        ⬇️ Descargar datos de Drive
                    </button>
                    <button id="syncAuto" style="padding: 12px; border: none; border-radius: 6px; cursor: pointer; background: #6f42c1; color: white; font-weight: 600; font-size: 15px;">
                        🔄 Sincronización automática
                    </button>
                    <button id="syncLogout" style="padding: 8px; border: none; border-radius: 6px; cursor: pointer; background: #dc3545; color: white; font-weight: 600; font-size: 13px; margin-top: 10px;">
                        🗑️ Borrar configuración
                    </button>
                </div>
            `;
            document.getElementById('syncUpload').addEventListener('click', async () => {
                overlay.style.display = 'none';
                await sincronizarSubida();
            });
            document.getElementById('syncDownload').addEventListener('click', async () => {
                overlay.style.display = 'none';
                await sincronizarDescarga();
            });
            document.getElementById('syncAuto').addEventListener('click', async () => {
                overlay.style.display = 'none';
                await sincronizarAuto();
            });
            document.getElementById('syncLogout').addEventListener('click', () => {
                localStorage.removeItem(CONFIG_KEY);
                localStorage.removeItem('sync_state');
                accessToken = null;
                toast('Configuración borrada', 'info');
                overlay.style.display = 'none';
                updateSyncButton();
                setTimeout(() => window.location.reload(), 1000);
            });
        }

        overlay.style.display = 'flex';
    }

    // ============================================
    // INICIALIZACIÓN
    // ============================================
    function init() {
        // Load Google Identity Services if configured
        if (isConfigured()) {
            const config = getConfig();
            const script = document.createElement('script');
            script.src = 'https://accounts.google.com/gsi/client';
            script.async = true;
            script.onload = () => {
                console.log('Google Identity Services loaded');
            };
            document.head.appendChild(script);
        }

        // El botón de Drive vive en Configuración; solo se conecta si está en la página.
        const btn = document.getElementById('btnSync');
        if (btn) btn.addEventListener('click', showSyncPanel);

        updateSyncButton();
    }

    // Wait for DOM
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    // Expose for manual use
    window.SyncDrive = {
        subir: sincronizarSubida,
        descargar: sincronizarDescarga,
        auto: sincronizarAuto,
        panel: showSyncPanel
    };
})();
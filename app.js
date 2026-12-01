(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const STORE_KEY = 'tallerCostura.v1';
    const money = n => new Intl.NumberFormat('es-BR', {
        style: 'currency',
        currency: 'BRL'
    }).format(Number(n) || 0);
    const todayISO = () => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    };
    const monthISO = () => todayISO().slice(0, 7);
    const monthName = m => {
        if (!m) return '';
        const [y, mo] = m.split('-').map(Number);
        return new Date(y, mo - 1, 1).toLocaleDateString('es-ES', {
            month: 'long',
            year: 'numeric'
        });
    };
    let state = loadState(),
        photoData = '',
        pendingConfirm = null,
        toastTimer;

    function loadState() {
        try {
            const x = JSON.parse(localStorage.getItem(STORE_KEY));
            if (x && Array.isArray(x.providers) && Array.isArray(x.cuts)) return x;
        } catch (e) {}
        return {
            providers: [],
            cuts: [],
            theme: 'light'
        };
    }

    function save() {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(state));
            return true;
        } catch (e) {
            // QuotaExceeded: intentar sin la foto del último corte tocado
            return false;
        }
    }

    function approxStorageKB() {
        try {
            return Math.round((localStorage.getItem(STORE_KEY) || '').length * 2 / 1024);
        } catch (_) {
            return 0;
        }
    }

    /** Recomprime todas las fotos ya guardadas a un tamaño más chico (libera espacio). */
    function recompressAllPhotos(maxSide = 420, quality = 0.55) {
        return Promise.all((state.cuts || []).map(c => {
            if (!c.photo || !c.photo.startsWith('data:')) return Promise.resolve();
            return new Promise(resolve => {
                const img = new Image();
                img.onload = () => {
                    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    c.photo = canvas.toDataURL('image/jpeg', quality);
                    resolve();
                };
                img.onerror = () => resolve();
                img.src = c.photo;
            });
        }));
    }

    const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024; // ~5 MB típico

    function getStorageInfo() {
        let used = 0;
        try {
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                const v = localStorage.getItem(k) || '';
                used += (k.length + v.length) * 2; // UTF-16
            }
        } catch (_) {}
        const limit = STORAGE_LIMIT_BYTES;
        const pct = Math.min(100, Math.round((used / limit) * 100));
        const photos = (state.cuts || []).filter(c => c.photo).length;
        return { used, limit, pct, photos };
    }

    function formatMB(bytes) {
        return (bytes / (1024 * 1024)).toFixed(2).replace('.', ',') + ' MB';
    }

    function updateStorageBar() {
        const fill = $('storageFill');
        const label = $('storageLabel');
        if (!fill || !label) return;
        const info = getStorageInfo();
        fill.style.width = info.pct + '%';
        fill.classList.toggle('warn', info.pct >= 70 && info.pct < 90);
        fill.classList.toggle('danger', info.pct >= 90);
        label.textContent = `${formatMB(info.used)} de ~${formatMB(info.limit)} · ${info.pct}% · ${info.photos} foto(s) guardada(s)`;
    }

    function compressDataUrl(dataUrl, maxSide = 420, quality = 0.55) {
        return new Promise(resolve => {
            if (!dataUrl || !String(dataUrl).startsWith('data:')) {
                resolve(dataUrl || '');
                return;
            }
            const img = new Image();
            img.onload = () => {
                const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
                const canvas = document.createElement('canvas');
                canvas.width = Math.max(1, Math.round(img.width * scale));
                canvas.height = Math.max(1, Math.round(img.height * scale));
                canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                let q = quality;
                let out = canvas.toDataURL('image/jpeg', q);
                while (out.length > 90000 && q > 0.32) {
                    q -= 0.07;
                    out = canvas.toDataURL('image/jpeg', q);
                }
                resolve(out);
            };
            img.onerror = () => resolve(dataUrl);
            img.src = dataUrl;
        });
    }

    async function optimizeExistingPhotos() {
        const withPhoto = (state.cuts || []).filter(c => c.photo);
        if (!withPhoto.length) {
            showToast('No hay fotos guardadas para comprimir.');
            return;
        }
        const btn = $('optimizePhotosBtn');
        if (btn) {
            btn.disabled = true;
            btn.textContent = 'Comprimiendo…';
        }
        showToast(`Comprimiendo ${withPhoto.length} foto(s)…`);
        let changed = 0;
        for (const c of state.cuts) {
            if (!c.photo) continue;
            const before = c.photo.length;
            c.photo = await compressDataUrl(c.photo, 420, 0.52);
            if (c.photo.length < before) changed++;
        }
        if (!save()) {
            showToast('Se comprimieron, pero no hubo espacio para guardar. Probá de nuevo o borrá algún corte.');
        } else {
            showToast(changed ? `Listo: ${changed} foto(s) optimizada(s). Se liberó espacio.` : 'Las fotos ya estaban optimizadas.');
        }
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Comprimir fotos ya guardadas';
        }
        updateStorageBar();
        renderAll();
    }



    function escapeHTML(s) {
        return String(s ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        } [c]));
    }

    function getProvider(id) {
        return state.providers.find(p => p.id === id);
    }

    function getMonthCuts() {
        const m = $('monthFilter').value;
        return state.cuts.filter(c => c.date?.slice(0, 7) === m);
    }

    function cutTotal(c) {
        return (Number(c.pieces) || 0) * (Number(c.price) || 0);
    }

    function showToast(msg) {
        const el = $('toast');
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
    }

    function setTab(tab) {
        document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        ['cuts', 'providers', 'reports'].forEach(t => $(t + 'Panel').classList.toggle('hidden', t !== tab));
        if (tab === 'providers') renderProviders();
        if (tab === 'reports') renderReports();
    }

    function syncProviderSelects() {
        const opts = state.providers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.name)}</option>`).join('');
        $('cutProvider').innerHTML = '<option value="">Selecciona un proveedor</option>' + opts;
        $('providerFilter').innerHTML = '<option value="">Todos los proveedores</option>' + opts;
    }

    function renderStats() {
        const cuts = getMonthCuts();
        $('statCuts').textContent = cuts.length.toLocaleString('es-ES');
        $('statPieces').textContent = cuts.reduce((s, c) => s + Number(c.pieces || 0), 0).toLocaleString('es-ES');
        $('statMoney').textContent = money(cuts.reduce((s, c) => s + cutTotal(c), 0));
    }

    function renderCuts() {
        renderStats();
        const m = getMonthCuts();
        const q = $('cutSearch').value.trim().toLocaleLowerCase();
        const pid = $('providerFilter').value;
        const filtered = m.filter(c => (!pid || c.providerId === pid) && (!q || `${c.model} ${getProvider(c.providerId)?.name||''}`.toLocaleLowerCase().includes(q))).sort((a, b) => b.date.localeCompare(a.date));
        $('cutsList').innerHTML = filtered.map(c => {
            const p = getProvider(c.providerId);
            return `<article class="cut-card"><div class="cut-thumb">${c.photo?`<img src="${c.photo}" alt="Modelo ${escapeHTML(c.model)}">`:'✂'}</div><div class="cut-info"><h3>${escapeHTML(c.model)}</h3><div class="cut-meta"><span>♧ ${escapeHTML(p?.name||'Proveedor eliminado')}</span><span>▦ ${Number(c.pieces).toLocaleString('es-ES')} prendas</span><span>${escapeHTML(c.date)}</span></div></div><div class="cut-money"><div><strong>${money(cutTotal(c))}</strong><small>${money(c.price)} / prenda</small></div><div class="cut-actions"><button class="mini-btn" data-edit="${c.id}">Editar</button><button class="mini-btn" data-delete="${c.id}">Eliminar</button></div></div></article>`;
        }).join('');
        $('emptyCuts').classList.toggle('hidden', filtered.length > 0);
        $('cutsList').classList.toggle('hidden', filtered.length === 0);
        $('emptyAddBtn').disabled = state.providers.length === 0;
        if (state.providers.length === 0) {
            $('emptyCuts').querySelector('p').textContent = 'Primero añade un proveedor en la sección Proveedores.';
            $('emptyAddBtn').textContent = 'Ir a proveedores';
        } else {
            $('emptyCuts').querySelector('p').textContent = 'Registra tu primer corte para empezar a calcular la producción.';
            $('emptyAddBtn').textContent = 'Registrar primer corte';
        }
    }

    function renderProviders() {
        const list = $('providersList');
        list.innerHTML = state.providers.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => {
            const cuts = state.cuts.filter(c => c.providerId === p.id && c.date?.startsWith($('monthFilter').value));
            return `<article class="provider-card"><div class="provider-icon">♧</div><div class="provider-main"><h3>${escapeHTML(p.name)}</h3><p>${cuts.length} cortes este mes · ${money(cuts.reduce((s,c)=>s+cutTotal(c),0))}</p></div><div class="provider-actions"><button class="mini-btn" data-provider-edit="${p.id}">Renombrar</button><button class="mini-btn" data-provider-delete="${p.id}">Eliminar</button></div></article>`;
        }).join('');
        $('emptyProviders').classList.toggle('hidden', state.providers.length > 0);
        list.classList.toggle('hidden', state.providers.length === 0);
    }

    function renderReports() {
        const m = $('monthFilter').value;
        const ps = state.providers.slice().sort((a, b) => a.name.localeCompare(b.name));
        $('reportsList').innerHTML = ps.map(p => {
            const cuts = state.cuts.filter(c => c.providerId === p.id && c.date?.startsWith(m));
            const total = cuts.reduce((s, c) => s + cutTotal(c), 0);
            return `<article class="report-card"><div class="provider-icon">▧</div><div class="provider-main"><h3>${escapeHTML(p.name)}</h3><p>${cuts.length} cortes · ${cuts.reduce((s,c)=>s+Number(c.pieces||0),0)} prendas · ${money(total)}</p></div><div class="report-actions"><button type="button" class="secondary" data-pdf-view="${p.id}" ${cuts.length?'':'disabled'}>Ver PDF</button><button type="button" class="primary" data-pdf-share="${p.id}" ${cuts.length?'':'disabled'}>Compartir PDF ↗</button></div></article>`;
        }).join('');
        $('emptyReports').classList.toggle('hidden', ps.length > 0);
        if (!ps.length) $('reportsList').innerHTML = '';
    }

    function renderAll() {
        syncProviderSelects();
        renderCuts();
        renderProviders();
        renderReports();
    }

    function openCut(c = null) {
        if (!state.providers.length) {
            showToast('Primero registra un proveedor.');
            setTab('providers');
            $('providerForm').classList.remove('hidden');
            $('providerName').focus();
            return;
        }
        $('cutForm').reset();
        $('cutId').value = c?.id || '';
        $('cutModalTitle').textContent = c ? 'Editar corte' : 'Registrar corte';
        $('cutDate').value = c?.date || todayISO();
        $('cutProvider').value = c?.providerId || '';
        $('cutModel').value = c?.model || '';
        $('cutPieces').value = c?.pieces ?? '';
        $('cutPrice').value = c?.price ?? '';
        photoData = c?.photo || '';
        updateTotal();
        renderPhotoPreview();
        $('cutModal').classList.remove('hidden');
    }

    function closeCut() {
        $('cutModal').classList.add('hidden');
    }

    function updateTotal() {
        $('cutTotal').textContent = money((Number($('cutPieces').value) || 0) * (Number($('cutPrice').value) || 0));
    }

    function renderPhotoPreview() {
        const has = !!photoData;
        $('photoPreviewWrap').classList.toggle('hidden', !has);
        if (has) $('photoPreview').src = photoData;
    }

    function compressImage(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = reject;
            reader.onload = () => {
                const img = new Image();
                img.onerror = reject;
                img.onload = () => {
                    // Más agresivo: max 480px y calidad adaptativa para caber en localStorage
                    const max = 480;
                    const scale = Math.min(1, max / Math.max(img.width, img.height, 1));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    let q = 0.62;
                    let data = canvas.toDataURL('image/jpeg', q);
                    // ~100 KB límite por foto
                    while (data.length > 100000 && q > 0.35) {
                        q -= 0.08;
                        data = canvas.toDataURL('image/jpeg', q);
                    }
                    if (data.length > 120000) {
                        // última pasada más chica
                        const s2 = Math.min(1, 360 / Math.max(img.width, img.height, 1));
                        canvas.width = Math.max(1, Math.round(img.width * s2));
                        canvas.height = Math.max(1, Math.round(img.height * s2));
                        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                        data = canvas.toDataURL('image/jpeg', 0.45);
                    }
                    resolve(data);
                };
                img.src = reader.result;
            };
            reader.readAsDataURL(file);
        });
    }

    function askConfirm(title, text, yes) {
        $('confirmTitle').textContent = title;
        $('confirmText').textContent = text;
        pendingConfirm = yes;
        $('confirmModal').classList.remove('hidden');
    }

    function closeConfirm() {
        $('confirmModal').classList.add('hidden');
        pendingConfirm = null;
    }

    async function exportPDF(providerId, qrKey = 'sergio', mode = 'share', monthOverride = null) {
        const provider = getProvider(providerId),
            m = monthOverride || $('monthFilter').value;
        const cuts = state.cuts.filter(c => c.providerId === providerId && c.date?.startsWith(m)).sort((a, b) => a.date.localeCompare(b.date));
        if (!provider || !cuts.length) {
            showToast('Este proveedor no tiene cortes en el mes seleccionado.');
            return;
        }
        if (!window.jspdf?.jsPDF) {
            showToast('No se pudo cargar el generador de PDF. Comprueba tu conexión e inténtalo de nuevo.');
            return;
        }
        const {
            jsPDF
        } = window.jspdf;
        const doc = new jsPDF({
            orientation: 'portrait',
            unit: 'mm',
            format: 'a4'
        });
        const pageW = 210,
            pageH = 297,
            margin = 9;
        let y = 10;
        doc.setFillColor(25, 59, 50);
        doc.roundedRect(margin, y, pageW - margin * 2, 23, 2, 2, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.text('INFORME MENSUAL DE COSTURA', margin + 5, y + 8);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(`Proveedor: ${provider.name}`, margin + 5, y + 14);
        doc.text(`Mes: ${monthName(m)}`, pageW - margin - 5, y + 14, {
            align: 'right'
        });
        y += 29;
        doc.setTextColor(45, 65, 55);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.text('FOTO / MODELO', margin + 2, y + 4);
        doc.text('PRENDAS', 100, y + 4, {
            align: 'center'
        });
        doc.text('PRECIO / PRENDA', 137, y + 4, {
            align: 'center'
        });
        doc.text('TOTAL', pageW - margin - 2, y + 4, {
            align: 'right'
        });
        y += 7;
        // Leave space at bottom for totals bar + QR
        const footerY = pageH - 52;
        const available = footerY - y - 4;
        const rowH = Math.min(29, Math.max(13, available / cuts.length));
        let totalPieces = 0,
            totalMoney = 0;
        cuts.forEach((c, i) => {
            if (y + rowH > footerY - 2) return;
            const bg = i % 2 === 0 ? [246, 249, 246] : [255, 255, 255];
            doc.setFillColor(...bg);
            doc.roundedRect(margin, y, pageW - margin * 2, rowH, 1, 1, 'F');
            doc.setDrawColor(225, 233, 227);
            doc.roundedRect(margin, y, pageW - margin * 2, rowH, 1, 1, 'S');
            const photoX = margin + 2,
                photoY = y + 1.5,
                photoW = Math.min(23, rowH - 3),
                photoH = photoW;
            if (c.photo && rowH >= 15) {
                try {
                    doc.addImage(c.photo, 'JPEG', photoX, photoY, photoW, photoH, undefined, 'FAST');
                } catch (e) {}
            } else {
                doc.setFillColor(231, 241, 234);
                doc.rect(photoX, photoY, photoW, Math.min(photoH, rowH - 3), 'F');
            }
            const modelX = photoX + photoW + 3;
            doc.setTextColor(35, 54, 44);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(rowH < 17 ? 7 : 8);
            const modelLines = doc.splitTextToSize(c.model, Math.max(30, 53 - photoW));
            doc.text(modelLines.slice(0, 2), modelX, y + Math.min(7, rowH / 2 + 1));
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.5);
            if (rowH >= 18) doc.text(c.date, modelX, y + rowH - 3);
            doc.setFontSize(8);
            doc.text(Number(c.pieces).toLocaleString('es-ES'), 100, y + rowH / 2 + 1, {
                align: 'center'
            });
            doc.text(money(c.price), 137, y + rowH / 2 + 1, {
                align: 'center'
            });
            doc.setFont('helvetica', 'bold');
            doc.text(money(cutTotal(c)), pageW - margin - 2, y + rowH / 2 + 1, {
                align: 'right'
            });
            totalPieces += Number(c.pieces) || 0;
            totalMoney += cutTotal(c);
            y += rowH + 1;
        });
        if (y >= footerY - 2) {
            doc.setFontSize(7);
            doc.setTextColor(170, 50, 50);
            doc.text('Aviso: el número de cortes excede el espacio disponible; algunos registros pueden no aparecer.', margin, y + 3);
        }
        // Totals bar (left side, narrower to leave room for QR)
        const sy = pageH - 48;
        const barW = pageW - margin * 2 - 42;
        doc.setFillColor(232, 242, 236);
        doc.roundedRect(margin, sy, barW, 16, 2, 2, 'F');
        doc.setTextColor(45, 105, 85);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.text(`Total de cortes: ${cuts.length}`, margin + 4, sy + 6);
        doc.text(`Total de prendas: ${totalPieces.toLocaleString('es-ES')}`, margin + 4, sy + 12);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.text(`TOTAL DEL MES: ${money(totalMoney)}`, margin + barW - 4, sy + 9.5, {
            align: 'right'
        });
        // QR de pagamento (Pix) en la parte inferior derecha
        try {
            const qrFile = qrKey === 'irma' ? './qr-irma.png' : './qr-sergio.png';
            const qrImg = await loadImage(qrFile);
            const qrSize = 36;
            const qrX = pageW - margin - qrSize;
            const qrY = pageH - 48;
            doc.addImage(qrImg, 'PNG', qrX, qrY, qrSize, qrSize);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(5.5);
            doc.setTextColor(80, 90, 85);
            const who = qrKey === 'irma' ? 'Irma' : 'Sergio';
            doc.text('Pix · ' + who, qrX + qrSize / 2, qrY + qrSize + 3.5, { align: 'center' });
        } catch (err) {
            console.warn('No se pudo cargar el QR', err);
        }
        doc.setTextColor(120, 130, 123);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6);
        doc.text('Generado desde SY CROP · Valores en reales brasileños (BRL)', pageW / 2, pageH - 4, {
            align: 'center'
        });
        const safe = provider.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
        const filename = `informe-${safe}-${m}.pdf`;
        const blob = doc.output('blob');
        if (mode === 'backup') {
            return { filename, dataUrl: doc.output('datauristring'), providerId, month: m };
        }
        if (mode === 'view') {
            const url = URL.createObjectURL(blob);
            const win = window.open(url, '_blank');
            if (!win) {
                doc.save(filename);
                showToast('No se pudo abrir pestaña; se descargó el PDF.');
            } else {
                showToast('PDF abierto.');
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            }
            return;
        }
        // Compartir si es posible (WhatsApp, Messenger, etc.), si no descargar
        try {
            const file = new File([blob], filename, { type: 'application/pdf' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: `Informe ${provider.name} — ${monthName(m)}`,
                    text: `Informe mensual de costura SY CROP — ${provider.name}`
                });
                showToast('PDF compartido.');
                return;
            }
        } catch (shareErr) {
            if (shareErr && shareErr.name === 'AbortError') {
                showToast('Compartir cancelado.');
                return;
            }
            // fallback to download
        }
        doc.save(filename);
        showToast('PDF generado para ' + provider.name + '.');
    }

    // Copia completa: los PDF se generan para cada combinación proveedor/mes y se guardan dentro del JSON.
    let restoredPdfArchives = [];

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    async function exportFullBackup() {
        const btn = $('exportDataBtn');
        if (btn) { btn.disabled = true; btn.textContent = 'Preparando copia…'; }
        try {
            if (!window.jspdf?.jsPDF) throw new Error('No se pudo cargar el generador PDF. Conéctate a Internet y vuelve a intentarlo.');
            const months = [...new Set(state.cuts.map(c => c.date?.slice(0, 7)).filter(Boolean))].sort();
            const pdfReports = [];
            for (const provider of state.providers) {
                for (const month of months) {
                    if (!state.cuts.some(c => c.providerId === provider.id && c.date?.startsWith(month))) continue;
                    const report = await exportPDF(provider.id, 'sergio', 'backup', month);
                    if (report) pdfReports.push(report);
                }
            }
            const backup = {
                app: 'SY CROP',
                backupVersion: 1,
                exportedAt: new Date().toISOString(),
                state: {
                    providers: state.providers,
                    cuts: state.cuts,
                    theme: state.theme || 'light'
                },
                pdfReports
            };
            const blob = new Blob([JSON.stringify(backup)], { type: 'application/json;charset=utf-8' });
            const stamp = new Date().toISOString().slice(0, 10);
            downloadBlob(blob, `sy-crop-copia-completa-${stamp}.json`);
            showToast(`Copia completa lista: ${state.providers.length} proveedor(es), ${state.cuts.length} corte(s) y ${pdfReports.length} PDF.`);
        } catch (err) {
            console.error(err);
            showToast(err.message || 'No se pudo crear la copia de seguridad.');
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = 'Exportar copia completa (JSON + PDF)'; }
        }
    }

    function renderRestoredPdfArchives() {
        const box = $('backupPdfList');
        if (!box) return;
        if (!restoredPdfArchives.length) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = '<strong>PDF incluidos en la copia importada</strong><p class="muted">Descarga y guarda estos informes en tu dispositivo.</p>' +
            restoredPdfArchives.map((pdf, i) => `<div class="backup-pdf-row"><span>${escapeHTML(pdf.filename || 'informe.pdf')}</span><button type="button" class="secondary" data-backup-pdf="${i}">Descargar PDF</button></div>`).join('');
    }

    async function importFullBackup(file) {
        if (!file) return;
        try {
            const backup = JSON.parse(await file.text());
            const incoming = backup?.state;
            if (backup?.app !== 'SY CROP' || backup?.backupVersion !== 1 ||
                !Array.isArray(incoming?.providers) || !Array.isArray(incoming?.cuts)) {
                throw new Error('El archivo no es una copia válida de SY CROP.');
            }
            const previous = state;
            const next = {
                ...state,
                providers: [...state.providers],
                cuts: [...state.cuts]
            };
            const providerMap = new Map();
            const normalized = value => String(value || '').trim().toLocaleLowerCase();
            for (const source of incoming.providers) {
                if (!source || !source.id || !String(source.name || '').trim()) continue;
                let target = next.providers.find(p => p.id === source.id) ||
                    next.providers.find(p => normalized(p.name) === normalized(source.name));
                if (!target) {
                    target = { ...source };
                    if (next.providers.some(p => p.id === target.id)) target.id = crypto.randomUUID();
                    next.providers.push(target);
                }
                providerMap.set(source.id, target.id);
            }
            let addedCuts = 0;
            for (const source of incoming.cuts) {
                if (!source || !source.id || !providerMap.has(source.providerId)) continue;
                const mappedProviderId = providerMap.get(source.providerId);
                const signature = c => [c.providerId, c.date, normalized(c.model), Number(c.pieces), Number(c.price)].join('|');
                const exists = next.cuts.some(c => c.id === source.id ||
                    signature({ ...c, providerId: c.providerId }) === signature({ ...source, providerId: mappedProviderId }));
                if (exists) continue;
                next.cuts.push({ ...source, id: next.cuts.some(c => c.id === source.id) ? crypto.randomUUID() : source.id, providerId: mappedProviderId });
                addedCuts++;
            }
            state = next;
            if (!save()) {
                state = previous;
                throw new Error('No hay espacio suficiente para importar los registros. No se modificaron los datos actuales.');
            }
            restoredPdfArchives = Array.isArray(backup.pdfReports)
                ? backup.pdfReports.filter(p => p && typeof p.filename === 'string' && typeof p.dataUrl === 'string' && p.dataUrl.startsWith('data:application/pdf'))
                : [];
            renderAll();
            renderRestoredPdfArchives();
            showToast(`Importación lista: ${addedCuts} corte(s) nuevo(s). Los datos actuales se conservaron.`);
        } catch (err) {
            console.error(err);
            showToast(err.message || 'No se pudo importar la copia.');
        } finally {
            $('importDataFile').value = '';
        }
    }

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
        });
    }
    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
    $('exportDataBtn').addEventListener('click', exportFullBackup);
    $('importDataBtn').addEventListener('click', () => $('importDataFile').click());
    $('importDataFile').addEventListener('change', e => importFullBackup(e.target.files?.[0]));
    $('backupPdfList').addEventListener('click', e => {
        const button = e.target.closest('[data-backup-pdf]');
        if (!button) return;
        const pdf = restoredPdfArchives[Number(button.dataset.backupPdf)];
        if (!pdf) return;
        const raw = pdf.dataUrl.split(',')[1] || '';
        const bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0));
        downloadBlob(new Blob([bytes], { type: 'application/pdf' }), pdf.filename);
    });
    $('monthFilter').value = monthISO();
    $('monthFilter').addEventListener('change', renderAll);
    $('cutSearch').addEventListener('input', renderCuts);
    $('providerFilter').addEventListener('change', renderCuts);
    $('addCutBtn').addEventListener('click', () => openCut());
    $('emptyAddBtn').addEventListener('click', () => state.providers.length ? openCut() : setTab('providers'));
    $('closeCut').addEventListener('click', closeCut);
    $('cancelCut').addEventListener('click', closeCut);
    $('cutPieces').addEventListener('input', updateTotal);
    $('cutPrice').addEventListener('input', updateTotal);
    $('cutPhoto').addEventListener('change', async e => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Selecciona un archivo de imagen.');
            return;
        }
        if (file.size > 12 * 1024 * 1024) {
            showToast('La imagen supera 12 MB. Elige una foto más pequeña.');
            e.target.value = '';
            return;
        }
        try {
            photoData = await compressImage(file);
            renderPhotoPreview();
        } catch (err) {
            showToast('No se pudo leer esa imagen.');
        }
    });
    $('removePhoto').addEventListener('click', () => {
        photoData = '';
        $('cutPhoto').value = '';
        renderPhotoPreview();
    });
    $('cutForm').addEventListener('submit', e => {
        e.preventDefault();
        const id = $('cutId').value || crypto.randomUUID();
        const old = state.cuts.find(c => c.id === id);
        const c = {
            id,
            providerId: $('cutProvider').value,
            date: $('cutDate').value,
            model: $('cutModel').value.trim(),
            pieces: Number($('cutPieces').value),
            price: Number($('cutPrice').value),
            photo: photoData || '',
            createdAt: old?.createdAt || new Date().toISOString()
        };
        if (!c.providerId || !c.date || !c.model || !Number.isFinite(c.pieces) || c.pieces < 1 || !Number.isFinite(c.price) || c.price < 0) {
            showToast('Revisa los campos obligatorios.');
            return;
        }
        const ix = state.cuts.findIndex(x => x.id === id);
        const prev = ix >= 0 ? { ...state.cuts[ix] } : null;
        if (ix >= 0) state.cuts[ix] = c;
        else state.cuts.push(c);

        if (save()) {
            closeCut();
            renderAll();
            showToast(ix >= 0 ? 'Corte actualizado.' : 'Corte guardado.');
            return;
        }

        // Quota llena: intentar sin foto
        if (c.photo) {
            c.photo = '';
            if (ix >= 0) state.cuts[ix] = c;
            else state.cuts[state.cuts.length - 1] = c;
            if (save()) {
                photoData = '';
                closeCut();
                renderAll();
                showToast('Guardado sin foto: el almacenamiento del celular está lleno. Borrá cortes viejos o fotos para liberar espacio.');
                return;
            }
        }

        // Revertir cambio en memoria
        if (prev) state.cuts[ix] = prev;
        else state.cuts = state.cuts.filter(x => x.id !== id);
        showToast('No se pudo guardar. Liberá espacio borrando cortes antiguos o quitando fotos.');
    });
    $('addProviderBtn').addEventListener('click', () => {
        $('providerForm').classList.remove('hidden');
        $('providerName').focus();
    });
    $('cancelProvider').addEventListener('click', () => {
        $('providerForm').classList.add('hidden');
        $('providerForm').reset();
    });
    $('providerForm').addEventListener('submit', e => {
        e.preventDefault();
        const name = $('providerName').value.trim();
        if (!name) return;
        if (state.providers.some(p => p.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
            showToast('Ya existe un proveedor con ese nombre.');
            return;
        }
        state.providers.push({
            id: crypto.randomUUID(),
            name,
            createdAt: new Date().toISOString()
        });
        if (!save()) return;
        $('providerForm').reset();
        $('providerForm').classList.add('hidden');
        renderAll();
        showToast('Proveedor añadido.');
    });
    $('cutsList').addEventListener('click', e => {
        const edit = e.target.closest('[data-edit]'),
            del = e.target.closest('[data-delete]');
        if (edit) {
            const c = state.cuts.find(c => c.id === edit.dataset.edit);
            if (c) openCut(c);
        }
        if (del) {
            const c = state.cuts.find(c => c.id === del.dataset.delete);
            if (c) askConfirm('Eliminar corte', '¿Eliminar el corte “' + c.model + '”? Esta acción no se puede deshacer.', () => {
                state.cuts = state.cuts.filter(x => x.id !== c.id);
                save();
                renderAll();
                showToast('Corte eliminado.');
            });
        }
    });
    $('providersList').addEventListener('click', e => {
        const edit = e.target.closest('[data-provider-edit]'),
            del = e.target.closest('[data-provider-delete]');
        if (edit) {
            const p = getProvider(edit.dataset.providerEdit);
            if (!p) return;
            const name = prompt('Nuevo nombre del proveedor:', p.name);
            if (name === null) return;
            const trimmed = name.trim();
            if (!trimmed) {
                showToast('El nombre no puede estar vacío.');
                return;
            }
            if (state.providers.some(x => x.id !== p.id && x.name.toLowerCase() === trimmed.toLowerCase())) {
                showToast('Ya existe un proveedor con ese nombre.');
                return;
            }
            p.name = trimmed;
            save();
            renderAll();
            showToast('Proveedor actualizado.');
        }
        if (del) {
            const p = getProvider(del.dataset.providerDelete);
            if (!p) return;
            const count = state.cuts.filter(c => c.providerId === p.id).length;
            askConfirm('Eliminar proveedor', `¿Eliminar “${p.name}”? También se eliminarán ${count} corte(s) asociado(s). Esta acción no se puede deshacer.`, () => {
                state.providers = state.providers.filter(x => x.id !== p.id);
                state.cuts = state.cuts.filter(c => c.providerId !== p.id);
                save();
                renderAll();
                showToast('Proveedor eliminado.');
            });
        }
    });
    $('reportsList').addEventListener('click', e => {
        const viewBtn = e.target.closest('[data-pdf-view]');
        if (viewBtn) { openQrChoice(viewBtn.dataset.pdfView, 'view'); return; }
        const shareBtn = e.target.closest('[data-pdf-share]');
        if (shareBtn) { openQrChoice(shareBtn.dataset.pdfShare, 'share'); return; }
        const b = e.target.closest('[data-pdf]');
        if (b) openQrChoice(b.dataset.pdf, 'share');
    });
    $('closeConfirm').addEventListener('click', closeConfirm);
    $('confirmNo').addEventListener('click', closeConfirm);
    $('confirmYes').addEventListener('click', () => {
        const fn = pendingConfirm;
        closeConfirm();
        if (fn) fn();
    });
    $('themeBtn').addEventListener('click', () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        document.body.classList.toggle('dark', state.theme === 'dark');
        $('themeBtn').textContent = state.theme === 'dark' ? '☾' : '☼';
        save();
    });
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            closeCut();
            closeConfirm();
            closeQrChoice();
        }
    });
    document.body.classList.toggle('dark', state.theme === 'dark');
    $('themeBtn').textContent = state.theme === 'dark' ? '☾' : '☼';


    let pendingPdfProviderId = null;
    let pendingPdfMode = 'share';
    function openQrChoice(providerId, mode = 'share') {
        pendingPdfProviderId = providerId;
        pendingPdfMode = mode === 'view' ? 'view' : 'share';
        const modal = $('qrChoiceModal');
        if (modal) modal.classList.remove('hidden');
    }
    function closeQrChoice() {
        pendingPdfProviderId = null;
        pendingPdfMode = 'share';
        const modal = $('qrChoiceModal');
        if (modal) modal.classList.add('hidden');
    }
    const closeQrBtn = $('closeQrChoice');
    if (closeQrBtn) closeQrBtn.addEventListener('click', closeQrChoice);
    const cancelQrBtn = $('cancelQrChoice');
    if (cancelQrBtn) cancelQrBtn.addEventListener('click', closeQrChoice);
    document.querySelectorAll('.qr-choice-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const qr = btn.dataset.qr;
            const pid = pendingPdfProviderId;
            const mode = pendingPdfMode || 'share';
            closeQrChoice();
            if (pid) exportPDF(pid, qr, mode);
        });
    });

    // PWA install prompt
    let deferredPrompt = null;
    const installBtn = $('installBtn');
    window.addEventListener('beforeinstallprompt', e => {
        e.preventDefault();
        deferredPrompt = e;
        if (installBtn) installBtn.classList.remove('hidden');
    });
    if (installBtn) {
        installBtn.addEventListener('click', async () => {
            if (!deferredPrompt) {
                showToast('La aplicación ya está instalada o tu navegador no soporta la instalación.');
                return;
            }
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            deferredPrompt = null;
            installBtn.classList.add('hidden');
            if (outcome === 'accepted') showToast('¡Aplicación instalada!');
        });
    }
    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        if (installBtn) installBtn.classList.add('hidden');
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('./sw.js').catch(() => {});
    renderAll();
})();
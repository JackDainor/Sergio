(async () => {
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
    const DB_NAME='syCropDatabase', DB_VERSION=1, DB_STORE='appData';
    let state={providers:[],cuts:[],theme:'light'}, photoData='', pendingConfirm=null, toastTimer, db=null, storageMode='indexeddb', saveQueue=Promise.resolve();
    function openDatabase(){return new Promise((resolve,reject)=>{if(!('indexedDB' in window)){reject(new Error('IndexedDB no disponible'));return;}const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains(DB_STORE))r.result.createObjectStore(DB_STORE);};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error||new Error('No se pudo abrir IndexedDB'));r.onblocked=()=>reject(new Error('Base de datos bloqueada'));});}
    function dbGet(key){return new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,'readonly'),r=tx.objectStore(DB_STORE).get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.onabort=()=>reject(tx.error);});}
    function dbPut(value,key='main'){return new Promise((resolve,reject)=>{const tx=db.transaction(DB_STORE,'readwrite');tx.objectStore(DB_STORE).put(value,key);tx.oncomplete=()=>resolve(true);tx.onerror=()=>reject(tx.error||new Error('Error IndexedDB'));tx.onabort=()=>reject(tx.error||new Error('Guardado cancelado'));});}
    function validState(x){
      if(!x||!Array.isArray(x.providers)||!Array.isArray(x.cuts))return false;
      if(!x.providers.every(p=>p&&typeof p.id==='string'&&typeof p.name==='string'))return false;
      const ids=new Set(x.providers.map(p=>p.id));
      return x.cuts.every(c=>c&&typeof c.id==='string'&&typeof c.providerId==='string'&&ids.has(c.providerId)&&typeof c.date==='string'&&typeof c.model==='string'&&(c.photo===undefined||typeof c.photo==='string'));
    }
    async function initializeStorage(){
      let legacy=null;
      try{legacy=JSON.parse(localStorage.getItem(STORE_KEY));}catch(e){console.warn('No se pudo leer la copia local',e);}
      try{
        db=await openDatabase();
        const saved=await dbGet('main');
        if(validState(saved)){state=saved;storageMode='indexeddb';return;}
        if(saved!==undefined){throw new Error('La base IndexedDB contiene datos no reconocidos; no se sobrescribió.');}
        if(validState(legacy)){state=legacy;storageMode='localstorage';return;}
        state={providers:[],cuts:[],theme:'light'};
        await dbPut(state,'main');
        storageMode='indexeddb';
      }catch(error){
        console.error('IndexedDB no disponible; se conserva el almacenamiento anterior',error);
        storageMode='localstorage';
        if(validState(legacy))state=legacy;
        else state={providers:[],cuts:[],theme:'light'};
        showToast('Tus datos siguen en el almacenamiento original. Puedes exportar una copia antes de migrar.');
      }
    }
    function save(){const snapshot=JSON.parse(JSON.stringify(state));const task=saveQueue.then(async()=>{if(storageMode==='indexeddb'&&db)await dbPut(snapshot,'main');else localStorage.setItem(STORE_KEY,JSON.stringify(snapshot));await updateStorageBar();return true;}).catch(error=>{console.error('Error guardando SY CROP',error);showToast('No se pudo guardar. Revisa el espacio disponible y no cierres la aplicación.');return false;});saveQueue=task;return task;}
    function formatMB(bytes){return(bytes/(1024*1024)).toFixed(2).replace('.',',')+' MB';}
    async function updateStorageBar(){const fill=$('storageFill'),label=$('storageLabel');if(!fill||!label)return;const photos=(state.cuts||[]).filter(c=>c.photo).length;let used=0,quota=0;if(navigator.storage&&navigator.storage.estimate){try{const e=await navigator.storage.estimate();used=e.usage||0;quota=e.quota||0;}catch(_){}}
      if(!quota){try{used=(localStorage.getItem(STORE_KEY)||'').length*2;}catch(_){}quota=5*1024*1024;}
      const pct=quota?Math.min(100,Math.round(used/quota*100)):0;fill.style.width=pct+'%';fill.classList.toggle('warn',pct>=70&&pct<90);fill.classList.toggle('danger',pct>=90);
      label.textContent=`${formatMB(used)} usados de ${formatMB(quota)} · ${pct}% del espacio del sitio · ${photos} foto(s) · ${storageMode==='indexeddb'?'IndexedDB':'localStorage (pendiente de migrar)'}`;
    }
    function cloneState(value){return JSON.parse(JSON.stringify(value));}
    function makeBackup(data=state,pdfReports=[]){
      return {app:'SY CROP',format:'sy-crop-backup',version:1,backupVersion:1,exportedAt:new Date().toISOString(),state:cloneState(data),pdfReports};
    }
    function downloadJson(payload,filename){
      const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download=filename;
      document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1500);
    }
    async function exportBackup(){
      const btn=$('exportDataBtn');
      if(btn){btn.disabled=true;btn.textContent='Preparando copia…';}
      try{
        if(!window.jspdf?.jsPDF)throw new Error('No se pudo cargar el generador PDF. Conéctate a Internet y vuelve a intentarlo.');
        const months=[...new Set(state.cuts.map(c=>c.date?.slice(0,7)).filter(Boolean))].sort();
        const pdfReports=[];
        for(const provider of state.providers){
          for(const month of months){
            if(!state.cuts.some(c=>c.providerId===provider.id&&c.date?.startsWith(month)))continue;
            const pdf=await exportPDF(provider.id,'sergio','backup',month);
            if(pdf)pdfReports.push(pdf);
          }
        }
        const stamp=new Date().toISOString().slice(0,10);
        downloadJson(makeBackup(state,pdfReports),`sy-crop-copia-completa-${stamp}.json`);
        showToast(`Copia lista: ${state.providers.length} proveedor(es), ${state.cuts.length} corte(s) y ${pdfReports.length} PDF.`);
      }catch(error){console.error(error);showToast(error.message||'No se pudo crear la copia.');}
      finally{if(btn){btn.disabled=false;btn.textContent='Exportar copia de seguridad';}}
    }
    function newId(){return crypto.randomUUID?crypto.randomUUID():('id-'+Date.now()+'-'+Math.random().toString(16).slice(2));}
    function mergeStates(base,incoming){
      const result=cloneState(validState(base)?base:{providers:[],cuts:[],theme:'light'});
      const providerIds=new Map();
      for(const p of incoming.providers){
        const sameId=result.providers.find(x=>x.id===p.id);
        if(sameId&&sameId.name===p.name){providerIds.set(p.id,sameId.id);continue;}
        const sameName=result.providers.find(x=>x.name.trim().toLocaleLowerCase()===p.name.trim().toLocaleLowerCase());
        if(sameName){providerIds.set(p.id,sameName.id);continue;}
        const replacement=sameId?{...p,id:newId()}:{...p};
        result.providers.push(replacement);providerIds.set(p.id,replacement.id);
      }
      for(const c of incoming.cuts){
        const mappedProvider=providerIds.get(c.providerId)||result.providers.find(p=>p.id===c.providerId)?.id;
        if(!mappedProvider)continue;
        const candidate={...c,providerId:mappedProvider};
        const sameId=result.cuts.find(x=>x.id===candidate.id);
        if(!sameId){result.cuts.push(candidate);continue;}
        if(JSON.stringify(sameId)!==JSON.stringify(candidate))result.cuts.push({...candidate,id:newId()});
      }
      if(!result.theme&&incoming.theme)result.theme=incoming.theme;
      return result;
    }
    function dbPutMany(entries){
      return new Promise((resolve,reject)=>{
        if(!db){reject(new Error('IndexedDB no está abierta'));return;}
        const tx=db.transaction(DB_STORE,'readwrite'),store=tx.objectStore(DB_STORE);
        entries.forEach(item=>store.put(item.value,item.key));
        tx.oncomplete=()=>resolve(true);
        tx.onerror=()=>reject(tx.error||new Error('No se pudo guardar la copia en IndexedDB'));
        tx.onabort=()=>reject(tx.error||new Error('Transacción cancelada'));
      });
    }
    async function migrateToIndexedDB(){
      const btn=$('migrateDataBtn');
      if(storageMode==='indexeddb'){showToast('Este dispositivo ya está usando IndexedDB.');return;}
      if(btn){btn.disabled=true;btn.textContent='Protegiendo datos…';}
      try{
        await saveQueue;
        let legacy;
        try{legacy=JSON.parse(localStorage.getItem(STORE_KEY));}catch(_){throw new Error('No se pudo leer el almacenamiento original.');}
        if(!validState(legacy))throw new Error('No se encontraron datos válidos para migrar.');
        if(!db)db=await openDatabase();
        const current=await dbGet('main');
        const source=validState(current)?mergeStates(current,legacy):cloneState(legacy);
        const backupKey='backup-before-migration-'+Date.now();
        const backup=makeBackup(legacy);
        await dbPutMany([{key:backupKey,value:backup},{key:'main',value:source}]);
        const [verified,verifiedBackup]=await Promise.all([dbGet('main'),dbGet(backupKey)]);
        if(!validState(verified)||JSON.stringify(verified)!==JSON.stringify(source)||!verifiedBackup||!validState(verifiedBackup.state)||JSON.stringify(verifiedBackup.state)!==JSON.stringify(legacy)){
          throw new Error('La verificación no coincidió. El almacenamiento original se mantiene intacto.');
        }
        state=verified;storageMode='indexeddb';
        try{if(navigator.storage?.persist)await navigator.storage.persist();}catch(_){}
        await updateStorageBar();renderAll();
        showToast('¡Migración verificada! Tus datos originales siguen conservados.');
      }catch(error){
        console.error('Migración SY CROP fallida',error);
        showToast(error.message||'No se pudo migrar. Tus datos originales siguen intactos.');
      }finally{
        if(btn){btn.disabled=storageMode==='indexeddb';btn.textContent=storageMode==='indexeddb'?'Datos protegidos en IndexedDB':'Migrar y proteger mis datos';}
        updateStorageBar();
      }
    }
    let restoredPdfArchives=[];
    function renderRestoredPdfArchives(){
      const box=$('backupPdfList');if(!box)return;
      if(!restoredPdfArchives.length){box.classList.add('hidden');box.innerHTML='';return;}
      box.classList.remove('hidden');
      box.innerHTML='<strong>PDF incluidos en la copia importada</strong><p class="muted">Descarga y guarda estos informes en tu dispositivo.</p>'+
        restoredPdfArchives.map((pdf,i)=>`<div class="backup-pdf-row"><span>${escapeHTML(pdf.filename||'informe.pdf')}</span><button type="button" class="secondary" data-backup-pdf="${i}">Descargar PDF</button></div>`).join('');
    }
    async function importBackupFile(file){
      if(!file)return;
      try{
        const parsed=JSON.parse(await file.text());
        const incoming=validState(parsed?.state)?parsed.state:(validState(parsed?.data)?parsed.data:(validState(parsed)?parsed:null));
        if(!incoming)throw new Error('El archivo no tiene un respaldo SY CROP válido.');
        const merged=mergeStates(state,incoming);
        const addedProviders=merged.providers.length-state.providers.length;
        const addedCuts=merged.cuts.length-state.cuts.length;
        if(!addedProviders&&!addedCuts){showToast('No hay registros nuevos. Los datos actuales no se modificaron.');return;}
        const previous=state;state=merged;
        if(!(await save())){state=previous;throw new Error('No se pudo guardar la importación. Los datos actuales se conservaron.');}
        restoredPdfArchives=Array.isArray(parsed.pdfReports)?parsed.pdfReports.filter(p=>p&&typeof p.filename==='string'&&typeof p.dataUrl==='string'&&p.dataUrl.startsWith('data:application/pdf')):[];
        renderAll();renderRestoredPdfArchives();await updateStorageBar();
        showToast(`Importación segura: ${addedProviders} proveedor(es) y ${addedCuts} corte(s) añadidos. No se reemplazaron registros.`);
      }catch(error){console.error('Importación SY CROP fallida',error);showToast(error.message||'No se pudo importar el archivo.');}
      finally{$('importDataFile').value='';}
    }


    function compressDataUrl(dataUrl, maxSide = 1400, quality = 0.78) {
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
                while (out.length > 650000 && q > 0.72) {
                    q = Math.max(0.72, q - 0.03);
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
            c.photo = await compressDataUrl(c.photo, 1400, 0.78);
            if (c.photo.length < before) changed++;
        }
        if (!(await save())) {
            showToast('No se pudieron guardar los cambios de compresión. Tus fotos anteriores siguen guardadas.');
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
                    // Compresión equilibrada: mantiene buena nitidez y solo reduce si hace falta.
                    const max = 1400;
                    const scale = Math.min(1, max / Math.max(img.width, img.height, 1));
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.max(1, Math.round(img.width * scale));
                    canvas.height = Math.max(1, Math.round(img.height * scale));
                    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                    let data = canvas.toDataURL('image/jpeg', 0.84);
                    if (data.length > 650000) data = canvas.toDataURL('image/jpeg', 0.78);
                    if (data.length > 950000) {
                        const smaller = Math.min(1, 1200 / Math.max(img.width, img.height, 1));
                        canvas.width = Math.max(1, Math.round(img.width * smaller));
                        canvas.height = Math.max(1, Math.round(img.height * smaller));
                        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
                        data = canvas.toDataURL('image/jpeg', 0.78);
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
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const pageW = 210, pageH = 297, margin = 9;
        const cutsPerPage = 7, rowH = 27;
        const totalPieces = cuts.reduce((sum, c) => sum + (Number(c.pieces) || 0), 0);
        const totalMoney = cuts.reduce((sum, c) => sum + cutTotal(c), 0);
        const pageCount = Math.ceil(cuts.length / cutsPerPage);
        function drawHeader(currentPage) {
            let y = 10;
            doc.setFillColor(25, 59, 50);
            doc.roundedRect(margin, y, pageW - margin * 2, 23, 2, 2, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(15);
            doc.text('INFORME MENSUAL DE COSTURA', margin + 5, y + 8);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(9);
            doc.text('Proveedor: ' + provider.name, margin + 5, y + 14);
            doc.text('Mes: ' + monthName(m), pageW - margin - 5, y + 14, { align: 'right' });
            doc.setFontSize(7);
            doc.text('Página ' + currentPage + ' de ' + pageCount, pageW - margin - 5, y + 19, { align: 'right' });
            y += 29;
            doc.setTextColor(45, 65, 55);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.text('FOTO / MODELO', margin + 2, y + 4);
            doc.text('PRENDAS', 100, y + 4, { align: 'center' });
            doc.text('PRECIO / PRENDA', 137, y + 4, { align: 'center' });
            doc.text('TOTAL', pageW - margin - 2, y + 4, { align: 'right' });
            return y + 7;
        }
        async function drawFooter(pageCuts, currentPage) {
            const pagePieces = pageCuts.reduce((sum, c) => sum + (Number(c.pieces) || 0), 0);
            const pageMoney = pageCuts.reduce((sum, c) => sum + cutTotal(c), 0);
            const sy = pageH - 48;
            const barW = pageW - margin * 2 - 42;
            doc.setFillColor(232, 242, 236);
            doc.roundedRect(margin, sy, barW, 16, 2, 2, 'F');
            doc.setTextColor(45, 105, 85);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.text('Cortes en esta hoja: ' + pageCuts.length, margin + 4, sy + 5);
            doc.text('Prendas en esta hoja: ' + pagePieces.toLocaleString('es-ES'), margin + 4, sy + 10);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.text('A COBRAR EN ESTA HOJA: ' + money(pageMoney), margin + 4, sy + 15);
            if (currentPage === pageCount) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.text('TOTAL GENERAL (' + cuts.length + ' cortes): ' + money(totalMoney), margin + barW - 4, sy + 9.5, { align: 'right' });
            } else {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.text('SUBTOTAL DE ESTA HOJA: ' + money(pageMoney), margin + barW - 4, sy + 9.5, { align: 'right' });
            }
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
            } catch (err) { console.warn('No se pudo cargar el QR', err); }
            doc.setTextColor(120, 130, 123);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6);
            doc.text('Generado desde SY CROP · Valores en reales brasileños (BRL)', pageW / 2, pageH - 4, { align: 'center' });
        }
        for (let page = 0; page < pageCount; page++) {
            if (page > 0) doc.addPage();
            const currentPage = page + 1;
            let y = drawHeader(currentPage);
            const pageCuts = cuts.slice(page * cutsPerPage, (page + 1) * cutsPerPage);
            pageCuts.forEach((c, index) => {
                const globalIndex = page * cutsPerPage + index;
                const bg = globalIndex % 2 === 0 ? [246, 249, 246] : [255, 255, 255];
                doc.setFillColor(...bg);
                doc.roundedRect(margin, y, pageW - margin * 2, rowH, 1, 1, 'F');
                doc.setDrawColor(225, 233, 227);
                doc.roundedRect(margin, y, pageW - margin * 2, rowH, 1, 1, 'S');
                const photoX = margin + 2, photoY = y + 2, photoW = 22, photoH = 22;
                if (c.photo) {
                    try { doc.addImage(c.photo, 'JPEG', photoX, photoY, photoW, photoH, undefined, 'FAST'); }
                    catch (e) { doc.setFillColor(231, 241, 234); doc.rect(photoX, photoY, photoW, photoH, 'F'); }
                } else {
                    doc.setFillColor(231, 241, 234);
                    doc.rect(photoX, photoY, photoW, photoH, 'F');
                }
                const modelX = photoX + photoW + 3;
                doc.setTextColor(35, 54, 44);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8);
                const modelLines = doc.splitTextToSize(c.model, 28);
                doc.text(modelLines.slice(0, 2), modelX, y + 9);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(6.5);
                doc.text(c.date, modelX, y + 22);
                doc.setFontSize(8);
                doc.text(Number(c.pieces).toLocaleString('es-ES'), 100, y + 15, { align: 'center' });
                doc.text(money(c.price), 137, y + 15, { align: 'center' });
                doc.setFont('helvetica', 'bold');
                doc.text(money(cutTotal(c)), pageW - margin - 2, y + 15, { align: 'right' });
                y += rowH + 1;
            });
            await drawFooter(pageCuts, currentPage);
        }
        const safe = provider.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
        const filename = 'informe-' + safe + '-' + m + '.pdf';
        const blob = doc.output('blob');
        if (mode === 'backup') return { filename, dataUrl: doc.output('datauristring'), providerId, month: m };
        if (mode === 'view') {
            const url = URL.createObjectURL(blob);
            const win = window.open(url, '_blank');
            if (!win) { doc.save(filename); showToast('No se pudo abrir pestaña; se descargó el PDF.'); }
            else { showToast('PDF abierto.'); setTimeout(() => URL.revokeObjectURL(url), 60000); }
            return;
        }
        try {
            const file = new File([blob], filename, { type: 'application/pdf' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: 'Informe ' + provider.name + ' — ' + monthName(m), text: 'Informe mensual de costura SY CROP — ' + provider.name });
                showToast('PDF compartido.');
                return;
            }
        } catch (shareErr) {
            if (shareErr && shareErr.name === 'AbortError') { showToast('Compartir cancelado.'); return; }
        }
        doc.save(filename);
        showToast('PDF generado para ' + provider.name + '.');
    }
    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = src;
        });
    }
    await initializeStorage();
    await updateStorageBar();
    $('optimizePhotosBtn').addEventListener('click', optimizeExistingPhotos);
    $('migrateDataBtn').addEventListener('click', migrateToIndexedDB);
    $('exportDataBtn').addEventListener('click', exportBackup);
    $('importDataBtn').addEventListener('click', ()=>$('importDataFile').click());
    $('importDataFile').addEventListener('change',e=>importBackupFile(e.target.files?.[0]));
    $('backupPdfList').addEventListener('click',e=>{
      const button=e.target.closest('[data-backup-pdf]');if(!button)return;
      const pdf=restoredPdfArchives[Number(button.dataset.backupPdf)];if(!pdf)return;
      const raw=pdf.dataUrl.split(',')[1]||'';
      const bytes=Uint8Array.from(atob(raw),ch=>ch.charCodeAt(0));
      const blob=new Blob([bytes],{type:'application/pdf'});
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=pdf.filename;
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
    });
    $('migrateDataBtn').disabled=storageMode==='indexeddb';
    $('migrateDataBtn').textContent=storageMode==='indexeddb'?'Datos protegidos en IndexedDB':'Migrar y proteger mis datos';

    document.querySelectorAll('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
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
    $('cutForm').addEventListener('submit', async e => {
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

        if (await save()) {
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
            if (await save()) {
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
    $('providerForm').addEventListener('submit', async e => {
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
        if (!(await save())) { state.providers.pop(); return; }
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
            if (c) askConfirm('Eliminar corte', '¿Eliminar el corte “' + c.model + '”? Esta acción no se puede deshacer.', async () => {
                const previousCuts = state.cuts;
                state.cuts = state.cuts.filter(x => x.id !== c.id);
                if (!(await save())) { state.cuts = previousCuts; return; }
                renderAll();
                showToast('Corte eliminado.');
            });
        }
    });
    $('providersList').addEventListener('click', async e => {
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
            const previousName = p.name;
            p.name = trimmed;
            if (!(await save())) { p.name = previousName; return; }
            renderAll();
            showToast('Proveedor actualizado.');
        }
        if (del) {
            const p = getProvider(del.dataset.providerDelete);
            if (!p) return;
            const count = state.cuts.filter(c => c.providerId === p.id).length;
            askConfirm('Eliminar proveedor', `¿Eliminar “${p.name}”? También se eliminarán ${count} corte(s) asociado(s). Esta acción no se puede deshacer.`, async () => {
                const previousProviders = state.providers;
                const previousCuts = state.cuts;
                state.providers = state.providers.filter(x => x.id !== p.id);
                state.cuts = state.cuts.filter(c => c.providerId !== p.id);
                if (!(await save())) { state.providers = previousProviders; state.cuts = previousCuts; return; }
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
    $('themeBtn').addEventListener('click', async () => {
        state.theme = state.theme === 'dark' ? 'light' : 'dark';
        document.body.classList.toggle('dark', state.theme === 'dark');
        $('themeBtn').textContent = state.theme === 'dark' ? '☾' : '☼';
        if (!(await save())) {
            state.theme = state.theme === 'dark' ? 'light' : 'dark';
            document.body.classList.toggle('dark', state.theme === 'dark');
            $('themeBtn').textContent = state.theme === 'dark' ? '☾' : '☼';
        }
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
/* ============================================================
   Pièces jointes des devis/factures — stockage IndexedDB
   localStorage plafonne à ~5 Mo : un seul PDF le remplirait. Les fichiers
   vivent ici ; le document ne garde que {id, name, size, type}.
   ============================================================ */
window.ERPFiles = (function(){
'use strict';
const DB_NAME = 'erpconseil_files', STORE = 'attachments';
const MAX_SIZE = 8 * 1024 * 1024, MAX_PER_DOC = 10;
const EXT_OK = /\.(pdf|png|jpe?g|gif|webp|docx|xlsx)$/i;
const TYPE_OK = /^(application\/pdf|image\/.+|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))$/;

let dbp = null;
function open(){
    if(dbp) return dbp;
    dbp = new Promise((res, rej)=>{
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = ()=>{
            const s = r.result.createObjectStore(STORE, { keyPath:'id' });
            s.createIndex('docId', 'docId');
        };
        r.onsuccess = ()=> res(r.result);
        r.onerror = ()=>{ dbp = null; rej(r.error); };
    });
    return dbp;
}
// une transaction = une promesse ; fn reçoit le magasin et renvoie éventuellement une requête
async function tx(mode, fn){
    const db = await open();
    return new Promise((res, rej)=>{
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = ()=> res(req ? req.result : undefined);
        t.onerror = t.onabort = ()=> rej(t.error);
    });
}

const newId = ()=> 'att_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);
const meta = r => ({ id:r.id, name:r.name, size:r.size, type:r.type });

/* Contrôle avant d'accepter un fichier : message lisible, ou '' si accepté. */
function check(file, countAlready){
    if(countAlready >= MAX_PER_DOC) return `10 pièces jointes au plus par document : « ${file.name} » ignoré.`;
    if(!(TYPE_OK.test(file.type) || EXT_OK.test(file.name))) return `« ${file.name} » : format refusé (PDF, image, Word .docx ou Excel .xlsx).`;
    if(file.size > MAX_SIZE) return `« ${file.name} » dépasse 8 Mo.`;
    return '';
}

async function put(docId, file, id){
    const rec = { id: id || newId(), docId, name:file.name, type:file.type || '', size:file.size, addedAt:Date.now(), blob:file };
    await tx('readwrite', s=> s.put(rec));
    return meta(rec);
}
async function list(docId){
    const rows = await tx('readonly', s=> s.index('docId').getAll(docId));
    return rows.map(meta);
}
async function get(id){
    const r = await tx('readonly', s=> s.get(id));
    return r ? r.blob : null;
}
function remove(id){ return tx('readwrite', s=> s.delete(id)); }
async function removeByDoc(docId){
    const keys = await tx('readonly', s=> s.index('docId').getAllKeys(docId));
    if(keys.length) await tx('readwrite', s=>{ keys.forEach(k=> s.delete(k)); });
}
function clear(){ return tx('readwrite', s=> s.clear()); }
/* Ne garde que les pièces des documents encore connus (après un import). */
async function keepOnly(docIds){
    const rows = await tx('readonly', s=> s.getAll());
    const drop = rows.filter(r=> !docIds.has(r.docId)).map(r=> r.id);
    if(drop.length) await tx('readwrite', s=>{ drop.forEach(k=> s.delete(k)); });
}
/* Copie des pièces vers un autre document (conversion, duplication) → nouvelles métadonnées. */
async function copy(ids, docId){
    const out = [];
    for(const id of ids){
        const r = await tx('readonly', s=> s.get(id));
        if(r) out.push(await put(docId, new File([r.blob], r.name, { type:r.type }), newId()));
    }
    return out;
}

const toB64 = blob => new Promise((res, rej)=>{
    const fr = new FileReader();
    fr.onload = ()=> res(String(fr.result).split(',')[1] || '');
    fr.onerror = ()=> rej(fr.error);
    fr.readAsDataURL(blob);
});
function fromB64(b64, type){
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for(let i=0;i<bin.length;i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type });
}
async function exportAll(){
    const rows = await tx('readonly', s=> s.getAll());
    const out = [];
    for(const r of rows) out.push({ id:r.id, docId:r.docId, name:r.name, type:r.type, size:r.size, addedAt:r.addedAt, data: await toB64(r.blob) });
    return out;
}
async function importAll(listIn){
    const recs = (listIn||[]).filter(a=> a && a.id && a.docId && typeof a.data==='string')
        .map(a=> ({ id:a.id, docId:a.docId, name:a.name||'piece', type:a.type||'', size:a.size||0, addedAt:a.addedAt||Date.now(), blob:fromB64(a.data, a.type||'') }));
    if(recs.length) await tx('readwrite', s=>{ recs.forEach(r=> s.put(r)); });
    return recs.length;
}

function download(blob, name){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=> URL.revokeObjectURL(a.href), 60000);
}
function fmtSize(n){
    return n >= 1048576 ? (n/1048576).toLocaleString('fr-FR',{maximumFractionDigits:1}) + ' Mo'
         : Math.max(1, Math.round(n/1024)) + ' Ko';
}

return { MAX_SIZE, MAX_PER_DOC, check, put, list, get, remove, removeByDoc, clear, keepOnly, copy, exportAll, importAll, download, fmtSize, newId };
})();

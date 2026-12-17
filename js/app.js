/* ============================================================
   ERP Conseil — Espace Pro
   Application 100% locale (localStorage). Aucune donnée n'est
   envoyée sur un serveur. Vanilla JS, sans dépendance.
   ============================================================ */
(() => {
'use strict';

const KEY = 'erpconseil_data_v1';
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- Statuts ---------- */
const DEVIS_STATUS   = ['brouillon', 'envoye', 'accepte', 'refuse'];
const FACTURE_STATUS = ['brouillon', 'envoyee', 'payee'];
const STATUS_LABEL = {
    brouillon:'Brouillon', envoye:'Envoyé', accepte:'Accepté', refuse:'Refusé',
    envoyee:'Envoyée', payee:'Payée'
};

/* ---------- Données par défaut ----------
   ⚠ DÉPÔT PUBLIC : aucune coordonnée réelle, aucun nom de client réel, aucune
   date personnelle ici. Ces champs se remplissent dans Réglages et ne vivent
   que dans le localStorage du navigateur.
   Les réglages déjà enregistrés priment : load() fait
   Object.assign({}, DEFAULTS.settings, DB.settings) — une installation
   existante n'est donc pas touchée par ces valeurs vides. */
const DEFAULTS = {
    settings:{
        name:'',
        owner:'',
        address:'',
        siret:'',
        email:'',
        phone:'',
        iban:'',
        logo:'',          // dataURL du logo (base64)
        logoTrimmed:false,// true = marges du logo déjà recadrées (auto)
        lastExport:'',    // date ISO du dernier export de sauvegarde
        paydays:30,       // délai de paiement par défaut (jours)
        tva:'TVA non applicable, art. 293 B du CGI',
        payterms:'Paiement à 30 jours à réception de facture, par virement bancaire.',
        // Gabarit : les valeurs entre crochets se remplissent dans Reglages.
        legal:"[Nom] - Entrepreneur individuel - [Nom commercial]\n"
              + "SIREN [SIREN] - [Ville] - Activite liberale (BNC)\n"
              + "Assurance RC Pro : [Assureur] - [Etendue de garantie]",
        validity:'1 mois',
        devprefix:'DEV',
        facprefix:'FAC',
        counters:{},  // {DEV-2026: 1, FAC-2026: 1}
        formurl:'',       // URL publique de satisfaction.html (lien d'avis envoyé aux clients)
        satendpoint:'',   // URL Apps Script …/exec pour lire les avis ET les demandes (Airtable)
        demandeFormUrl:'',// URL publique de demande.html (formulaire de demande d'intervention)
        appKey:'',        // clé de LECTURE — doit correspondre à READ_KEY côté Apps Script
        writeKey:'',      // clé d'ÉCRITURE — doit correspondre à WRITE_KEY côté Apps Script
        urssafPeriod:'Trimestrielle', // périodicité de déclaration URSSAF (Mensuelle / Trimestrielle)
        urssafRate:'',    // taux de cotisations (%) optionnel, pour l'estimation
        activityStart:'',   // début d'activité (règle des 90 jours) — à saisir dans Réglages
        tariffs:[],         // grilles tarifaires (applications et prix) — à saisir dans Réglages, jamais ici
        acreUntil:''        // fin du taux minoré ACRE — à saisir dans Réglages
    },
    clients:[],   // aucun client pré-rempli : dépôt public
    documents:[],
    trash:[]   // devis/factures supprimés (récupérables)
};

/* ---------- Stockage ---------- */
let DB;
function load(){
    try{ DB = JSON.parse(localStorage.getItem(KEY)) || structuredClone(DEFAULTS); }
    catch(e){ DB = structuredClone(DEFAULTS); }
    // fusion défensive des réglages
    DB.settings = Object.assign({}, DEFAULTS.settings, DB.settings || {});
    // migration 07/2026 : mentions légales conformes (régime libéral ≠ dispense
    // RCS/RM ; assurance RC Pro obligatoire sur les factures depuis souscription)
    if(/Dispensé d.immatriculation/i.test(DB.settings.legal || '')) DB.settings.legal = DEFAULTS.settings.legal;
    DB.settings.counters = DB.settings.counters || {};
    DB.settings.tariffs = cleanTariffs(DB.settings.tariffs);
    DB.clients   = DB.clients   || [];
    DB.documents = DB.documents || [];
    DB.trash     = DB.trash     || [];
}
function save(quiet){
    try{ localStorage.setItem(KEY, JSON.stringify(DB)); }
    catch(e){
        // stockage navigateur plein : rien n'a été persisté — ne jamais échouer en silence
        if(quiet) return;
        if(confirm("⚠ ENREGISTREMENT IMPOSSIBLE : le stockage du navigateur est plein.\n\n" +
            "Vos dernières modifications ne sont PAS sauvegardées.\n" +
            "Exporter toutes vos données maintenant (fortement recommandé) ?")){
            exportData();
        }
    }
}
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2,6);

/* ---------- Utilitaires ---------- */
const euro = n => (Number(n)||0).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2}) + ' €';
const todayISO = () => new Date().toISOString().slice(0,10);
function frDate(iso){ if(!iso) return ''; const [y,m,d]=iso.split('-'); return `${d}/${m}/${y}`; }
function esc(s){ return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
const clientById = id => DB.clients.find(c => c.id === id);
/* Deux présentations : prix par ligne (défaut) ou forfait global (doc.pricing === 'forfait'),
   où les lignes portent des heures sans prix et où seul doc.forfait compte. */
const isForfait = doc => doc.pricing === 'forfait';
const FORFAIT_LABEL = 'Prix forfaitaire';
const FORFAIT_PAYTEXT = 'Facture à la livraison payable à 30 jours.';
const isHour = l => /^(h|heures?)$/i.test(String(l.unit||'').trim());
const numFr = n => (Number(n)||0).toLocaleString('fr-FR',{maximumFractionDigits:2});
/* Temps d'une étape (lignes qui suivent un titre) ou du document entier ; seules les heures s'additionnent. */
function hoursOf(lines){ return lines.filter(l=> !l.section && isHour(l)).reduce((s,l)=> s + (Number(l.qty)||0), 0); }
function stepHours(lines, i){
    const next = lines.findIndex((l,k)=> k>i && l.section);
    return hoursOf(lines.slice(i+1, next<0 ? undefined : next));
}
/* Grilles tarifaires. ⚠ DÉPÔT PUBLIC : ici, les prestations seulement. Les applications et leurs prix se
   saisissent dans Réglages et ne vivent que dans DB.settings.tariffs : [{ id, name, prices:{ licence:… } }].
   Une ligne de devis copie le prix au moment où on la coche : changer un tarif ne touche aucun document.
   `todo` = jamais de tarif fixe ; `annual` = facultatif, à partir de la 2e année, hors du total de la première. */
const PRESTATIONS = [
    { code:'licence',     label:'Licence par entreprise', line:'licence par entreprise, mises à jour correctives de la première année incluses', unit:'entreprise' },
    { code:'install',     label:'Installation', line:'installation', unit:'forfait' },
    { code:'config',      label:'Configuration', line:'configuration', unit:'forfait' },
    { code:'formation',   label:'Formation', line:'formation', unit:'forfait' },
    { code:'integration', label:'Intégration des données', line:'intégration des données', unit:'forfait', todo:'À chiffrer', hint:'À chiffrer selon la complexité' },
    { code:'specifique',  label:'Développements spécifiques', line:'développements spécifiques', unit:'forfait', todo:'Sur devis' },
    { code:'maintenance', label:'Maintenance annuelle', line:'maintenance annuelle facultative, à partir de la deuxième année', unit:'an', annual:true }
];
/* Tarifs lus d'un fichier ou des Réglages : un prix est un nombre positif, ou vide (à chiffrer). */
function cleanTariffs(list){
    return (Array.isArray(list) ? list : []).filter(a=> a && String(a.name||'').trim()).map(a=>{
        const prices = {};
        PRESTATIONS.filter(p=> !p.todo).forEach(p=>{
            const v = a.prices ? a.prices[p.code] : '', n = Number(v);
            prices[p.code] = blank(v) || !Number.isFinite(n) || n < 0 ? '' : n;
        });
        return { id: String(a.id || uid('app')), name: String(a.name).trim(), prices };
    });
}
const lineTotal  = l => (Number(l.qty)||0)*(Number(l.pu)||0);
const blank = v => String(v ?? '').trim() === '';
const prestation = l => PRESTATIONS.find(p=> String(l.grid||'').endsWith(':'+p.code));
// un 0 saisi reste un 0 (offert), sauf sur une prestation toujours à chiffrer
const isUnpriced = l => !l.section && (blank(l.pu) || blank(l.qty) || (!!prestation(l)?.todo && !lineTotal(l)));
const todoText   = l => prestation(l)?.todo || 'À chiffrer';
const lineText   = l => l.section || (blank(l.designation) && blank(l.pu)) ? '' : isUnpriced(l) ? todoText(l) : euro(lineTotal(l)) + (l.annual ? ' / an' : '');
/* Les lignes qui comptent : la maintenance annuelle vient après la première année, sauf si le document ne porte qu'elle. */
const isReal = l => !l.section && (!blank(l.designation) || lineTotal(l) !== 0);
function countedLines(lines){ return lines.some(l=> isReal(l) && !l.annual) ? lines.filter(l=> !l.annual) : lines; }
/* Ce que dit un document aux prix par ligne : ce qui reste à chiffrer, et la maintenance d'après. */
function docSplit(doc){
    const all = isForfait(doc) ? [] : (doc.lines||[]).filter(isReal);
    const lines = countedLines(all), later = all.filter(l=> !lines.includes(l)), todo = lines.filter(isUnpriced);
    return { todo, onlyAnnual: lines.length>0 && lines.every(l=> l.annual), none: lines.length>0 && todo.length===lines.length, hasLater: later.length>0,
             later: later.length && later.every(isUnpriced) ? 'À chiffrer'
                  : euro(later.reduce((s,l)=> s + lineTotal(l), 0)) + ' / an' + (later.some(isUnpriced) ? ' + à chiffrer' : '') };
}
/* Montant d'un document en toutes lettres courtes : ne montre jamais 0 € pour ce qui n'est pas chiffré. */
function amountText(doc){
    const s = docSplit(doc);
    return s.none ? 'À chiffrer' : euro(docTotal(doc)) + (s.todo.length ? ' + à chiffrer' : '');
}
const plusTodo = docs => docs.some(d=> docSplit(d).todo.length) ? ' + à chiffrer' : '';
/* Une facture ne part pas avec une ligne sans prix. */
function refuseUnpriced(doc){
    const todo = docSplit(doc).todo;
    if(todo.length) toast('Prix et quantité à saisir avant de facturer : ' + todo.map(l=>l.designation).join(', ') + '.', 'err');
    return todo.length > 0;
}
function docLinesTotal(doc){ if(isForfait(doc)) return Number(doc.forfait)||0; return countedLines(doc.lines||[]).reduce((s,l)=> s + lineTotal(l), 0); }
/* Net à payer : total des lignes − acompte déjà facturé (facture uniquement).
   Utilisé partout (CA, URSSAF, relances, QR) pour ne jamais compter deux fois
   un acompte facturé séparément. */
function docTotal(doc){ return docLinesTotal(doc) - (doc.type==='facture' ? (Number(doc.deposit)||0) : 0); }
function siretValid(){ return /^\d{14}$/.test((DB.settings.siret||'').replace(/\D/g,'')); }
function addDaysISO(iso, days){ const d = new Date(iso||todayISO()); d.setDate(d.getDate()+(Number(days)||0)); return d.toISOString().slice(0,10); }
function isOverdue(doc){ return doc.type==='facture' && doc.status!=='payee' && doc.dueDate && doc.dueDate < todayISO(); }
function daysLate(iso){ return Math.floor((new Date(todayISO()) - new Date(iso)) / 86400000); }

function toast(msg, type=''){
    const t = $('#toast'); t.textContent = msg; t.className = 'toast show ' + type;
    clearTimeout(t._t); t._t = setTimeout(()=> t.className = 'toast', 2600);
}

/* ---------- Numérotation auto : PREFIX-AAAA-NNN ---------- */
function nextNumber(type){
    const s = DB.settings;
    const prefix = type === 'facture' ? s.facprefix : s.devprefix;
    const year = new Date().getFullYear();
    const key = `${prefix}-${year}`;
    // repartir du max entre le compteur et les numéros existants : évite tout
    // doublon si le compteur est désynchronisé (import, restauration, corbeille)
    const re = new RegExp('^' + key.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '-(\\d+)$');
    const maxExisting = DB.documents.concat(DB.trash||[]).reduce((m,d)=>{
        const mt = re.exec(d.number||''); return mt ? Math.max(m, +mt[1]) : m;
    }, 0);
    const n = Math.max(s.counters[key] || 0, maxExisting) + 1;
    return { number:`${prefix}-${year}-${String(n).padStart(3,'0')}`, key, n };
}
function commitNumber(key,n){ DB.settings.counters[key] = n; }

/* ============================================================
   ROUTING
   ============================================================ */
function showView(name){
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-'+name));
    $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    $('#sidebar').classList.remove('open');
    renderView(name);
}
function renderView(name){
    if(name==='dashboard') renderDashboard();
    if(name==='devis')     renderDocList('devis');
    if(name==='factures')  renderDocList('facture');
    if(name==='bilan')     renderBilan();
    if(name==='urssaf')    renderUrssaf();
    if(name==='demandes')  renderDemandes();
    if(name==='satisfaction') renderSatisfaction();
    if(name==='clients')   renderClients();
    if(name==='settings')  fillSettings();
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function renderDashboard(){
    const devis    = DB.documents.filter(d=>d.type==='devis');
    const factures = DB.documents.filter(d=>d.type==='facture');
    const accepted = devis.filter(d=>d.status==='accepte');
    const sent     = devis.filter(d=>d.status==='envoye');
    const caFacture= factures.reduce((s,f)=>s+docTotal(f),0);
    const caPaye   = factures.filter(f=>f.status==='payee').reduce((s,f)=>s+docTotal(f),0);
    const enAttente= factures.filter(f=>f.status!=='payee').reduce((s,f)=>s+docTotal(f),0);
    const txAccept = devis.length ? Math.round(accepted.length/devis.length*100) : 0;

    $('#kpiGrid').innerHTML = `
        ${kpi('CA facturé', euro(caFacture) + plusTodo(factures), `${factures.length} facture(s)`)}
        ${kpi('Encaissé', euro(caPaye), `Reste ${euro(enAttente)}${plusTodo(factures)}`)}
        ${kpi('Devis en attente', sent.length, `Valeur ${euro(sent.reduce((s,d)=>s+docTotal(d),0))}${plusTodo(sent)}`)}
        ${kpi("Taux d'acceptation", txAccept+' %', `${accepted.length}/${devis.length} accepté(s)`)}
    `;
    renderUrssafReminder();
    renderBackupReminder();
    renderRelances(factures);
    $('#recentDevis').innerHTML    = miniList(devis);
    $('#recentFactures').innerHTML = miniList(factures);
    bindMiniRows();
}
function renderBackupReminder(){
    const box = $('#backupReminder'); if(!box) return;
    if(!DB.documents.length){ box.innerHTML=''; return; }
    const last = DB.settings.lastExport || '';
    const days = last ? Math.floor((new Date(todayISO()) - new Date(last)) / 86400000) : Infinity;
    if(days < 7){ box.innerHTML=''; return; }
    box.innerHTML = `<div class="backup-reminder">
        <div class="br-text"><strong>💾 Pensez à sauvegarder vos données</strong><br>
        <span>${last ? `Dernière sauvegarde exportée il y a ${days} jour(s).` : `Aucune sauvegarde exportée pour l'instant.`}
        Vos devis et factures ne vivent que dans ce navigateur.</span></div>
        <button class="btn btn-primary" id="backupNow">⭳ Exporter maintenant</button>
    </div>`;
    $('#backupNow').onclick = ()=>{ exportData(); renderBackupReminder(); };
}
function renderRelances(factures){
    const late = factures.filter(f=> isOverdue(f) && !docSplit(f).todo.length).sort((a,b)=>(a.dueDate||'').localeCompare(b.dueDate||''));
    const box = $('#relancesCard');
    if(!late.length){ box.innerHTML=''; return; }
    const totalLate = late.reduce((s,f)=>s+docTotal(f),0);
    box.innerHTML = `<div class="relance-card">
        <div class="rc-head">⚠ ${late.length} facture(s) en retard de paiement · ${euro(totalLate)}</div>
        ${late.map(f=>{ const c=clientById(f.clientId);
            return `<div class="relance-row" data-open="${f.id}">
                <div class="mini-info"><div class="mini-num">${esc(f.number)}</div><div class="mini-name">${esc(c?c.name:'—')}</div></div>
                <div style="text-align:right">
                    <div class="amount">${euro(docTotal(f))}</div>
                    <div class="relance-late">échéance ${frDate(f.dueDate)} · +${daysLate(f.dueDate)} j</div>
                </div>
                <button class="btn btn-outline relance-btn" data-relance="${f.id}">✉ Relancer</button>
            </div>`;}).join('')}
    </div>`;
    $$('[data-relance]', box).forEach(b=> b.onclick = e=>{ e.stopPropagation(); relanceEmail(b.dataset.relance); });
}
function relanceEmail(id){
    const f = DB.documents.find(d=>d.id===id); if(!f) return;
    const c = clientById(f.clientId) || {};
    const email = (c.email||'').trim();
    if(!email){ toast('Ajoutez un email à ce client (fiche client) pour le relancer.', 'err'); return; }
    const s = DB.settings;
    const montant = docTotal(f).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2});
    const greet = c.contact || c.name || 'Madame, Monsieur';
    const lines = [
        'Bonjour ' + greet + ',',
        '',
        'Sauf erreur de ma part, la facture ' + f.number + " d'un montant de " + montant +
            ' €' + (f.dueDate ? ' (échéance au ' + frDate(f.dueDate) + ')' : '') + ' reste impayée à ce jour.',
        'Je vous remercie de bien vouloir procéder à son règlement.'
    ];
    if(s.iban) lines.push('Règlement par virement — IBAN : ' + s.iban + '.');
    lines.push('', "Si votre règlement s'est croisé avec ce message, merci de ne pas en tenir compte.",
        '', 'Bien cordialement,', s.owner||'', 'ERP Conseil — ' + (s.phone||''));
    const atts = f.attachments || [];
    if(atts.length) lines.push('', 'Documents joints :', ...atts.map(a=> '- ' + a.name));
    const mailto = 'mailto:' + email
        + '?subject=' + encodeURIComponent('Relance — Facture ' + f.number + ' — ERP Conseil')
        + '&body=' + encodeURIComponent(lines.join('\r\n'));
    if(!atts.length){ window.location.href = mailto; return; }
    downloadAttachments(atts).then(()=>{
        setTimeout(()=>{ window.location.href = mailto; }, 400);
        toast('Glissez les pièces téléchargées dans votre e-mail (PDF de la facture : ouvrez-la → « Aperçu / PDF »).', 'ok');
    });
}
const kpi = (label,val,sub) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${val}</div><div class="kpi-sub">${esc(sub)}</div></div>`;

function miniList(docs){
    const recent = [...docs].sort((a,b)=> (b.date||'').localeCompare(a.date||'')).slice(0,5);
    if(!recent.length) return `<div class="empty small">Aucun document pour l'instant.</div>`;
    return recent.map(d=>{
        const c = clientById(d.clientId);
        return `<div class="mini-row" data-open="${d.id}">
            <div class="mini-info">
                <div class="mini-num">${esc(d.number)}</div>
                <div class="mini-name">${esc(c?c.name:'—')}</div>
            </div>
            <div style="text-align:right">
                <div class="amount">${amountText(d)}</div>
                <span class="badge ${d.status}">${STATUS_LABEL[d.status]}</span>
            </div>
        </div>`;
    }).join('');
}
function bindMiniRows(){ $$('.mini-row,.relance-row').forEach(r=> r.onclick=()=> openDoc(r.dataset.open)); }

/* ============================================================
   LISTES DEVIS / FACTURES
   ============================================================ */
function renderDocList(type){
    const isFac = type==='facture';
    const searchEl = $(isFac?'#facturesSearch':'#devisSearch');
    const q = (searchEl.value||'').toLowerCase();
    let docs = DB.documents.filter(d=>d.type===type);
    if(q) docs = docs.filter(d=>{
        const c = clientById(d.clientId);
        return d.number.toLowerCase().includes(q) || (c&&c.name.toLowerCase().includes(q));
    });
    docs.sort((a,b)=> (b.number||'').localeCompare(a.number||''));

    $(isFac?'#facturesCount':'#devisCount').textContent =
        `${docs.length} ${isFac?'facture':'devis'}${docs.length>1?'s':''}`;

    const table = $(isFac?'#facturesTable':'#devisTable');
    if(!docs.length){
        table.innerHTML = `<tbody><tr><td><div class="empty"><div class="big">${isFac?'🧾':'✎'}</div>Aucun ${isFac?'facture':'devis'}.<br><br><button class="btn btn-primary" data-new="${isFac?'facture':'devis'}">+ Créer ${isFac?'une facture':'un devis'}</button></div></td></tr></tbody>`;
        bindNewButtons(); return;
    }
    table.innerHTML = `
        <thead><tr>
            <th>Numéro</th><th>Date</th><th>Client</th><th>Statut</th><th class="amount">Montant</th>
        </tr></thead>
        <tbody>${docs.map(d=>{
            const c = clientById(d.clientId);
            return `<tr data-open="${d.id}">
                <td class="num-cell">${esc(d.number)}</td>
                <td>${frDate(d.date)}</td>
                <td>${esc(c?c.name:'—')}</td>
                <td><span class="badge ${d.status}">${STATUS_LABEL[d.status]}</span>${isOverdue(d)?' <span class="badge retard">En retard</span>':''}</td>
                <td class="amount">${amountText(d)}</td>
            </tr>`;
        }).join('')}</tbody>`;
    $$('tr[data-open]', table).forEach(tr=> tr.onclick=()=> openDoc(tr.dataset.open));
}

/* ============================================================
   ÉDITEUR DE DOCUMENT (devis / facture)
   ============================================================ */
let editing = null;          // doc en cours d'édition
let pendingNumberKey = null; // pour ne consommer le compteur qu'à l'enregistrement
let attPending = [];          // pièces ajoutées, écrites dans IndexedDB à l'enregistrement : {id, file} ou {id, src}
let attRemoved = new Set();   // pièces retirées, effacées à l'enregistrement (Annuler = rien n'est perdu)

function newDoc(type){
    const { number, key, n } = nextNumber(type);
    pendingNumberKey = { key, n };
    editing = {
        id:null, type, number, status:'brouillon',
        date: todayISO(),
        validity: DB.settings.validity,
        dueDate: type==='facture' ? addDaysISO(todayISO(), DB.settings.paydays) : '',
        paidDate:'',
        clientId: DB.clients[0]?.id || '',
        objet:'',
        lines:[ {designation:'', qty:1, unit:'forfait', pu:''} ],
        notes:'',
        conditions:'',
        attachments:[]
    };
    openDocModal();
}
function openDoc(id){
    const d = DB.documents.find(x=>x.id===id); if(!d) return;
    pendingNumberKey = null;
    editing = structuredClone(d);
    openDocModal();
}
function duplicateDoc(){
    if(!editing.id) return;
    collectDoc();
    const { number, key, n } = nextNumber(editing.type);
    pendingNumberKey = { key, n };
    const pendingFiles = new Map(attPending.filter(p=>p.file).map(p=>[p.id, p.file]));
    editing = structuredClone(editing);
    editing.id = null;
    editing.number = number;
    attPending = []; attRemoved = new Set();
    editing.attachments = (editing.attachments||[]).map(a=>{
        const id = ERPFiles.newId();
        attPending.push(pendingFiles.has(a.id) ? { id, file:pendingFiles.get(a.id) } : { id, src:a.id });
        return { ...a, id };
    });
    editing.status = 'brouillon';
    editing.date = todayISO();
    if(editing.type==='facture'){
        editing.dueDate = addDaysISO(todayISO(), DB.settings.paydays);
        editing.paidDate = ''; editing.serviceDate = '';
    }
    delete editing.sourceDevis;
    openDocModal(true);
    toast('Copie créée (' + number + ') — pensez à Enregistrer', 'ok');
}
function openDocModal(keepPending){
    const isFac = editing.type==='facture';
    editing.attachments = editing.attachments || [];
    if(!keepPending){ attPending = []; attRemoved = new Set(); }
    renderAttachments();
    $('#docModalTitle').textContent = (isFac?'Facture ':'Devis ') + editing.number;
    $('#doc-number').value   = editing.number;
    $('#doc-date').value     = editing.date;
    $('#doc-validity').value = editing.validity || '';
    $('#doc-validity-wrap').style.display = isFac ? 'none' : '';
    $('#doc-echeance').value = editing.dueDate || '';
    $('#doc-paid').value     = editing.paidDate || '';
    $('#doc-echeance-wrap').style.display = isFac ? '' : 'none';
    $('#doc-prestation').value = editing.serviceDate || '';
    $('#doc-prestation-wrap').style.display = isFac ? '' : 'none';
    $('#doc-deposit').value = editing.deposit || '';
    $('#doc-deposit-wrap').style.display = isFac ? '' : 'none';
    $('#doc-objet').value    = editing.objet || '';
    $('#doc-notes').value    = editing.notes || '';
    $('#doc-conditions').value = editing.conditions || '';
    $('#doc-attention').value = editing.attention || '';
    $('#doc-tvanote').textContent = DB.settings.tva;
    $('#doc-pricing').value       = isForfait(editing) ? 'forfait' : 'lignes';
    $('#doc-forfait').value       = editing.forfait || '';
    $('#doc-forfait-label').value = editing.forfaitLabel || '';
    $('#doc-paytext').value       = editing.paytext || '';
    $('#doc-paytext-wrap').style.display = isFac ? 'none' : '';

    // statut
    const statuses = isFac ? FACTURE_STATUS : DEVIS_STATUS;
    $('#doc-status').innerHTML = statuses.map(s=>`<option value="${s}">${STATUS_LABEL[s]}</option>`).join('');
    $('#doc-status').value = editing.status;
    updatePaidVisibility();

    // clients
    fillClientSelect($('#doc-client'), editing.clientId);
    updateSendDocBtn();

    renderLines();
    $('#deleteDoc').hidden  = !editing.id;
    $('#duplicateDoc').hidden = !editing.id;
    // convertir : seulement pour un devis existant accepté/envoyé
    $('#convertDoc').hidden = !(editing.type==='devis' && editing.id);

    openModal('#docModal');
}
function updatePaidVisibility(){
    const isFac = editing.type==='facture';
    const paid = $('#doc-status').value==='payee';
    $('#doc-paid-wrap').style.display = (isFac && paid) ? '' : 'none';
    if(isFac && paid && !$('#doc-paid').value) $('#doc-paid').value = todayISO();
}
function fillClientSelect(sel, current){
    sel.innerHTML = DB.clients.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')
        + `<option value="__new">+ Nouveau client…</option>`;
    sel.value = current || (DB.clients[0]?.id||'__new');
}

function blankLine(){ return { designation:'', qty:1, unit: isForfait(editing) ? 'h' : 'forfait', pu:'' }; }   // prix vide = à chiffrer
/* Cocher une prestation ajoute sa ligne (dans l'ordre de la grille), décocher la retire. */
const gridKeys = () => DB.settings.tariffs.flatMap(a=> PRESTATIONS.map(p=> a.id+':'+p.code));
function toggleGrid(key, on){
    const cut = key.lastIndexOf(':'), app = DB.settings.tariffs.find(a=> a.id===key.slice(0,cut)), p = PRESTATIONS.find(x=> x.code===key.slice(cut+1));
    if(!app || !p) return;
    if(on){
        editing.lines = editing.lines.filter(l=> l.section || !blank(l.designation) || Number(l.pu));   // ligne vierge de départ
        const keys = gridKeys(), next = editing.lines.findIndex(l=> keys.indexOf(l.grid) > keys.indexOf(key));
        const line = { designation: app.name + ' : ' + p.line, qty:1, unit:p.unit, pu: p.todo ? '' : app.prices[p.code] ?? '', grid:key, ...(p.annual ? {annual:true} : {}) };
        editing.lines.splice(next<0 ? editing.lines.length : next, 0, line);
    }else{
        editing.lines = editing.lines.filter(l=> l.grid !== key);
        if(!editing.lines.length) editing.lines.push(blankLine());
    }
    renderLines();
}
function renderGrid(){
    $('#doc-grid-wrap').hidden = editing.type!=='devis' || isForfait(editing);
    $('#doc-grid').innerHTML = DB.settings.tariffs.map(a=> `
        <fieldset class="grid-app"><legend>${esc(a.name)}</legend>${PRESTATIONS.map(p=>{
            const key = a.id+':'+p.code, v = a.prices[p.code];
            return `
            <label class="grid-item"><input type="checkbox" data-grid="${esc(key)}"${editing.lines.some(l=>l.grid===key) ? ' checked' : ''}>
                <span>${esc(p.label)}${p.annual ? ' <small>(facultative, dès la 2e année)</small>' : ''}</span>
                <strong>${p.todo ? esc(p.hint || p.todo) : blank(v) ? 'À chiffrer' : euro(v) + (p.annual ? ' / an' : '')}</strong></label>`;
        }).join('')}</fieldset>`).join('') || '<p class="att-hint">Aucun tarif enregistré. Saisissez-les dans Réglages, « Grilles tarifaires ».</p>';
    $$('[data-grid]').forEach((c,i)=> c.onchange = ()=>{
        toggleGrid(c.dataset.grid, c.checked);
        $$('[data-grid]')[i].focus();   // la liste est redessinée : le clavier garde sa place
    });
}
function setPricing(mode){
    if(mode==='forfait' && editing.lines.some(l=>l.grid)){
        $('#doc-pricing').value = 'lignes';
        toast('Une grille tarifaire se chiffre ligne par ligne : décochez ses prestations pour passer au forfait global.', 'err');
        return;
    }
    editing.pricing = mode;
    if(mode==='forfait'){
        // ligne vierge d'un nouveau document : on passe à l'heure, sans toucher aux lignes déjà remplies
        editing.lines.forEach(l=>{ if(!l.section && !(l.designation||'').trim() && !(Number(l.pu)||0)) l.unit = 'h'; });
        if(!$('#doc-forfait-label').value.trim()) $('#doc-forfait-label').value = FORFAIT_LABEL;
        if(editing.type==='devis' && !$('#doc-paytext').value.trim()) $('#doc-paytext').value = FORFAIT_PAYTEXT;
    }else if($('#doc-paytext').value.trim() === FORFAIT_PAYTEXT) $('#doc-paytext').value = '';
    renderLines();
}
function renderLines(){
    const wrap = $('#doc-lines');
    const forfait = isForfait(editing);
    $('#docModal').classList.toggle('is-forfait', forfait);
    renderGrid();
    wrap.innerHTML = editing.lines.map((l,i)=> l.section ? `
        <div class="line-row line-section" data-i="${i}">
            <input class="line-desc" data-f="designation" value="${esc(l.designation)}" placeholder="Titre de l'étape">
            <button class="line-del" title="Supprimer">✕</button>
        </div>` : `
        <div class="line-row" data-i="${i}">
            <input class="line-desc" data-f="designation" value="${esc(l.designation)}" placeholder="Désignation de la prestation">
            <input data-f="qty"  type="number" min="0" step="0.5" value="${esc(l.qty)}"${l.annual ? ' readonly title="Prix pour un an"' : ''}>
            <input data-f="unit" value="${esc(l.unit)}" placeholder="unité">
            <input data-f="pu"   type="number" min="0" step="0.01" value="${esc(l.pu)}" placeholder="à saisir" aria-label="Prix unitaire HT">
            <span class="line-total">${lineText(l)}</span>
            <button class="line-del" title="Supprimer">✕</button>
        </div>`).join('');
    $$('.line-row', wrap).forEach(row=>{
        const i = +row.dataset.i;
        $$('input', row).forEach(inp=> inp.oninput = ()=>{
            editing.lines[i][inp.dataset.f] = inp.value;
            const tot = row.querySelector('.line-total');
            const l = editing.lines[i];
            if(tot) tot.textContent = lineText(l);
            updateTotals();
        });
        row.querySelector('.line-del').onclick = ()=>{
            editing.lines.splice(i,1);
            if(!editing.lines.length) editing.lines.push(blankLine());
            renderLines(); updateTotals();
        };
    });
    updateTotals();
}
function updateTotals(){
    const lt  = docLinesTotal(editing);
    const dep = editing.type==='facture' ? (Number(editing.deposit)||0) : 0;
    const sp = docSplit(editing);
    $('#doc-year-line').hidden     = !sp.hasLater;
    $('#doc-year').textContent     = sp.later;
    $('#doc-ht-line').hidden       = sp.hasLater;
    $('#doc-net-label').textContent = netLabel(editing);
    $('#doc-todo').hidden          = !sp.todo.length;
    $('#doc-todo').textContent     = todoNote(sp);
    $('#doc-totalht').textContent  = sp.none ? 'À chiffrer' : euro(lt);
    $('#doc-hours').textContent    = numFr(hoursOf(editing.lines)) + ' h';
    $('#doc-acompte-line').hidden  = !(dep > 0);
    $('#doc-acompte').textContent  = '− ' + euro(dep);
    $('#doc-totalnet').textContent = sp.none ? 'À chiffrer' : euro(lt - dep);
}
/* Le nom du montant final : il dit la première année et ce qui n'est pas compris. */
function netLabel(doc){
    const s = docSplit(doc);
    if(doc.type==='devis' && s.onlyAnnual) return 'Maintenance annuelle HT, à partir de la deuxième année';
    if(doc.type!=='devis' || (!s.hasLater && !s.todo.length)) return 'Net à payer';
    return (s.hasLater ? 'Total HT, première année' : 'Total HT') + (s.todo.length ? ', hors prestations à chiffrer' : '');
}
const todoNote = s => s.todo.length ? 'Non compris dans le total, à chiffrer : ' + s.todo.map(l=>l.designation).join(', ') + '.' : '';
function collectDoc(){
    editing.number   = $('#doc-number').value.trim();
    editing.date     = $('#doc-date').value;
    editing.validity = $('#doc-validity').value;
    editing.status   = $('#doc-status').value;
    editing.clientId = $('#doc-client').value;
    editing.objet    = $('#doc-objet').value.trim();
    editing.notes    = $('#doc-notes').value;
    editing.conditions = $('#doc-conditions').value;
    editing.attention = $('#doc-attention').value.trim();
    editing.pricing  = $('#doc-pricing').value;
    editing.forfait  = Math.max(0, Number($('#doc-forfait').value)||0);
    editing.forfaitLabel = $('#doc-forfait-label').value.trim();
    editing.paytext  = editing.type==='devis' ? $('#doc-paytext').value.trim() : '';
    if(editing.type==='facture'){
        editing.dueDate  = $('#doc-echeance').value;
        editing.paidDate = $('#doc-status').value==='payee' ? ($('#doc-paid').value||todayISO()) : '';
        editing.serviceDate = $('#doc-prestation').value;
        editing.deposit  = Math.max(0, Number($('#doc-deposit').value)||0);
    }
}
async function saveDoc(){
    collectDoc();
    if(editing.clientId === '__new'){ toast('Choisissez ou créez un client d’abord.', 'err'); return; }
    if(!editing.clientId){ toast('Sélectionnez un client.', 'err'); return; }
    editing.lines = editing.lines.filter(l=> (l.designation||'').trim() !== '');
    if(!editing.lines.some(l=> !l.section)){ toast('Ajoutez au moins une ligne de prestation.', 'err'); if(!editing.lines.length) editing.lines.push(blankLine()); renderLines(); return; }

    if(editing.type==='facture' && editing.status!=='brouillon' && refuseUnpriced(editing)) return;

    const isNew = !editing.id;
    if(isNew) editing.id = uid('doc');
    if(!await flushAttachments(editing)){ if(isNew) editing.id = null; return; }
    if(!isNew){
        const idx = DB.documents.findIndex(d=>d.id===editing.id);
        DB.documents[idx] = editing;
    }else{
        DB.documents.push(editing);
        if(pendingNumberKey) commitNumber(pendingNumberKey.key, pendingNumberKey.n);
    }
    save(); closeModal('#docModal');
    toast('Document enregistré', 'ok');
    showView(editing.type==='facture'?'factures':'devis');
}
function deleteDoc(){
    if(!editing.id) return;
    // conformité : une facture émise ne se supprime pas (numérotation continue)
    const saved = DB.documents.find(d=>d.id===editing.id);
    if(editing.type==='facture' && saved && saved.status!=='brouillon'){
        toast("Une facture émise ne peut pas être supprimée (numérotation continue obligatoire). Émettez un avoir, ou repassez-la en brouillon si elle n'a jamais été envoyée.", 'err');
        return;
    }
    if(!confirm('Déplacer ce document vers la corbeille ?\nVous pourrez le restaurer depuis Réglages › Corbeille.')) return;
    const type = editing.type;
    const idx = DB.documents.findIndex(d=>d.id===editing.id);
    if(idx>=0){
        const [doc] = DB.documents.splice(idx,1);
        doc.deletedAt = Date.now();
        DB.trash.push(doc);
    }
    save(); closeModal('#docModal'); toast('Déplacé vers la corbeille');
    showView(type==='facture'?'factures':'devis');
}

/* ============================================================
   CORBEILLE (suppression réversible)
   ============================================================ */
function renderTrash(){
    const list = $('#trashList'); if(!list) return;
    const items = (DB.trash||[]).slice().sort((a,b)=> (b.deletedAt||0)-(a.deletedAt||0));
    $('#trashCount').textContent = items.length ? `(${items.length})` : '';
    $('#trashActions').hidden = !items.length;
    if(!items.length){ list.innerHTML = `<p class="muted small" style="margin-top:8px">Corbeille vide.</p>`; return; }
    list.innerHTML = items.map(d=>{
        const c = clientById(d.clientId);
        const kind = d.type==='facture' ? 'Facture' : 'Devis';
        const when = d.deletedAt ? new Date(d.deletedAt).toLocaleDateString('fr-FR') : '';
        return `<div class="trash-row">
            <div class="trash-info">
                <span class="num-cell">${esc(d.number)}</span>
                <span class="muted small">${kind} · ${esc(c?c.name:'—')} · ${amountText(d)}${when?` · supprimé le ${when}`:''}</span>
            </div>
            <div class="trash-actions">
                <button class="btn btn-outline btn-sm" data-restore="${d.id}">Restaurer</button>
                <button class="btn btn-ghost-danger btn-sm" data-purge="${d.id}">Supprimer</button>
            </div>
        </div>`;
    }).join('');
    $$('[data-restore]', list).forEach(b=> b.onclick=()=> restoreDoc(b.dataset.restore));
    $$('[data-purge]',   list).forEach(b=> b.onclick=()=> purgeDoc(b.dataset.purge));
}
function restoreDoc(id){
    const idx = (DB.trash||[]).findIndex(d=>d.id===id);
    if(idx<0) return;
    const [doc] = DB.trash.splice(idx,1);
    delete doc.deletedAt;
    if(DB.documents.some(d=>d.id===doc.id)) doc.id = uid('doc'); // sécurité anti-doublon
    DB.documents.push(doc);
    save(); renderTrash(); toast(`${doc.number} restauré`, 'ok');
}
function purgeDoc(id){
    const doc = (DB.trash||[]).find(d=>d.id===id);
    if(!doc) return;
    if(!confirm(`Supprimer définitivement ${doc.number} ?\nCette action est irréversible.`)) return;
    DB.trash = DB.trash.filter(d=>d.id!==id);
    ERPFiles.removeByDoc(id).catch(e=> console.warn('pièces jointes non effacées', e));
    save(); renderTrash(); toast('Supprimé définitivement');
}
function emptyTrash(){
    if(!(DB.trash||[]).length) return;
    if(!confirm(`Vider la corbeille (${DB.trash.length} élément·s) ?\nCette action est irréversible.`)) return;
    DB.trash.forEach(d=> ERPFiles.removeByDoc(d.id).catch(e=> console.warn('pièces jointes non effacées', e)));
    DB.trash = []; save(); renderTrash(); toast('Corbeille vidée');
}
async function convertToFacture(){
    collectDoc();
    // la maintenance de la deuxième année ne se facture pas avec la première ; un devis qui ne porte qu'elle se facture tel quel
    const kept = isForfait(editing) ? editing.lines : countedLines(editing.lines);
    if(refuseUnpriced({ ...editing, lines: kept })) return;
    const facLines = structuredClone(kept).map(({ annual, grid, ...l })=> l);
    const dropped = editing.lines.length - facLines.length;
    if(docSplit(editing).onlyAnnual && !confirm('Cette maintenance commence à partir de la deuxième année.\nLa facturer maintenant ?')) return;
    if(!await flushAttachments(editing)) return;
    const { number, key, n } = nextNumber('facture');
    commitNumber(key, n);
    const fac = {
        id: uid('doc'), type:'facture', number, status:'brouillon',
        date: todayISO(), validity:'',
        dueDate: addDaysISO(todayISO(), DB.settings.paydays), paidDate:'',
        clientId: editing.clientId, objet: editing.objet || '', attention: editing.attention || '',
        lines: facLines, notes: editing.notes, conditions: editing.conditions || '',
        pricing: editing.pricing, forfait: editing.forfait, forfaitLabel: editing.forfaitLabel,
        sourceDevis: editing.number, attachments: []
    };
    try{ fac.attachments = await ERPFiles.copy((editing.attachments||[]).map(a=>a.id), fac.id); }
    catch(e){ toast('Pièces jointes non copiées sur la facture : ' + (e.message||e), 'err'); }
    DB.documents.push(fac);
    // marquer le devis accepté
    if(editing.id){
        editing.status='accepte';
        const idx=DB.documents.findIndex(d=>d.id===editing.id);
        if(idx>=0) DB.documents[idx]=editing;
    }
    save(); closeModal('#docModal');
    toast('Facture '+number+' créée' + (dropped ? '. Maintenance de la deuxième année non reprise.' : ''), 'ok');
    openDoc(fac.id);
}

/* ============================================================
   ENVOI DU DOCUMENT AU CLIENT (mailto, sans backend)
   ============================================================ */
function updateSendDocBtn(){
    const btn = $('#sendDocEmail'); if(!btn) return;
    const c = clientById($('#doc-client').value);
    const has = !!(c && (c.email||'').trim());
    btn.disabled = !has;
    btn.title = has ? '' : "Ajoutez un email au client pour activer l'envoi";
}
function sendDocEmail(){
    collectDoc();
    if(editing.type==='facture' && !siretValid()){
        toast('SIRET manquant ou invalide dans Réglages — obligatoire sur une facture.', 'err');
        return;
    }
    if(editing.type==='facture' && refuseUnpriced(editing)) return;
    const c = clientById(editing.clientId) || {};
    const email = (c.email||'').trim();
    if(!email){ toast("Ajoutez un email au client pour activer l'envoi.", 'err'); return; }

    const s = DB.settings;
    const isFac = editing.type==='facture', sp = docSplit(editing);
    const montant = (docTotal(editing)).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2});
    const greet = c.contact || c.name || 'Madame, Monsieur';

    const lines = [
        'Bonjour ' + greet + ',',
        '',
        'Veuillez trouver ci-joint ' + (isFac?'la facture':'le devis') + ' ' + editing.number +
            (sp.none ? '.' : " d'un montant de " + montant + ' € (' + netLabel(editing).replace(/^N/, 'n').replace(/^T/, 't') + ').')
    ];
    if(sp.hasLater) lines.push('Maintenance annuelle facultative, à partir de la deuxième année : ' + sp.later + ' HT.');
    if(sp.todo.length) lines.push(todoNote(sp));
    if(isFac && editing.dueDate)  lines.push('Échéance de paiement : ' + frDate(editing.dueDate) + '.');
    if(!isFac && editing.validity) lines.push('Ce devis est valable ' + editing.validity + '.');
    if(editing.objet)             lines.push('Objet : ' + editing.objet);
    if(s.iban && (isFac || !editing.paytext)) lines.push('Règlement par virement — IBAN : ' + s.iban + '.');
    const atts = editing.attachments || [];
    if(atts.length) lines.push('', 'Documents joints :', ...atts.map(a=> '- ' + a.name));
    lines.push('', 'Je reste à votre disposition.', '', 'Bien cordialement,', s.owner||'', 'ERP Conseil — ' + (s.phone||''));
    const body = lines.join('\r\n');   // \r\n → %0D%0A après encodage

    const subject = (isFac?'Facture ':'Devis ') + editing.number + ' — ERP Conseil';
    const mailto = 'mailto:' + email
        + '?subject=' + encodeURIComponent(subject)
        + '&body='    + encodeURIComponent(body);
    const pending = new Map(attPending.filter(p=>p.file).map(p=>[p.id, p.file]));

    // un mailto ne porte pas de pièce jointe : on prépare les fichiers, Eric les glisse dans l'e-mail.
    // 1) PDF du document (dialogue d'impression → « Enregistrer au format PDF »), 2) pièces, 3) e-mail.
    window.addEventListener('afterprint', async ()=>{
        await downloadAttachments(atts, pending);
        setTimeout(()=>{ window.location.href = mailto; }, 400);
        toast('Glissez les fichiers téléchargés dans votre e-mail (le PDF du document et ' +
              (atts.length ? atts.length + ' pièce' + (atts.length>1?'s':'') + ' jointe' + (atts.length>1?'s':'') : 'aucune pièce jointe') + ').', 'ok');
    }, {once:true});
    printDoc();
}
async function downloadAttachments(atts, pending){
    for(const a of atts){
        try{
            const blob = (pending && pending.get(a.id)) || await ERPFiles.get(a.id);
            if(blob) ERPFiles.download(blob, a.name); else toast('Pièce introuvable : ' + a.name, 'err');
        }catch(e){ toast('Pièce illisible : ' + a.name, 'err'); }
        await new Promise(r=> setTimeout(r, 250)); // les navigateurs bloquent des téléchargements trop rapprochés
    }
}

/* ============================================================
   PIÈCES JOINTES (IndexedDB via js/files.js)
   ============================================================ */
function renderAttachments(){
    const box = $('#doc-att-list'); if(!box) return;
    const atts = editing.attachments || [];
    box.innerHTML = atts.length ? atts.map(a=>`
        <div class="att-row" data-id="${esc(a.id)}">
            <span class="att-name" title="${esc(a.name)}">📎 ${esc(a.name)}</span>
            <span class="att-size">${ERPFiles.fmtSize(a.size||0)}</span>
            <button class="btn btn-outline btn-sm" data-att-dl>Télécharger</button>
            <button class="btn btn-ghost-danger btn-sm" data-att-rm>Retirer</button>
        </div>`).join('') : '<p class="att-empty">Aucune pièce jointe.</p>';
    box.querySelectorAll('[data-att-dl]').forEach(b=> b.onclick = async ()=>{
        const id = b.closest('.att-row').dataset.id, a = atts.find(x=>x.id===id);
        const p = attPending.find(x=>x.id===id);
        try{
            const blob = p ? (p.file || await ERPFiles.get(p.src)) : await ERPFiles.get(id);
            if(blob) ERPFiles.download(blob, a.name); else toast('Pièce introuvable.', 'err');
        }catch(e){ toast('Pièce illisible : ' + (e.message||e), 'err'); }
    });
    box.querySelectorAll('[data-att-rm]').forEach(b=> b.onclick = ()=>{
        const id = b.closest('.att-row').dataset.id;
        editing.attachments = atts.filter(x=>x.id!==id);
        const i = attPending.findIndex(x=>x.id===id);
        if(i>=0) attPending.splice(i,1); else attRemoved.add(id);
        renderAttachments();
    });
}
function addAttachments(files){
    editing.attachments = editing.attachments || [];
    for(const f of files){
        const err = ERPFiles.check(f, editing.attachments.length);
        if(err){ toast(err, 'err'); continue; }
        const id = ERPFiles.newId();
        editing.attachments.push({ id, name:f.name, size:f.size, type:f.type||'' });
        attPending.push({ id, file:f });
    }
    renderAttachments();
}
/* Écrit les pièces en attente et efface les retirées. false = échec, rien n'est enregistré. */
async function flushAttachments(doc){
    try{
        for(const p of attPending){
            const blob = p.file || await ERPFiles.get(p.src);
            if(!blob) throw new Error('pièce source introuvable');
            const a = (doc.attachments||[]).find(x=>x.id===p.id) || {};
            await ERPFiles.put(doc.id, new File([blob], a.name || blob.name || 'piece', { type: a.type || blob.type || '' }), p.id);
        }
        for(const id of attRemoved) await ERPFiles.remove(id);
        attPending = []; attRemoved = new Set();
        return true;
    }catch(e){
        toast('Pièces jointes non enregistrées : ' + (e.message||e) + '. Rien n\'a été modifié.', 'err');
        return false;
    }
}

/* ============================================================
   IMPRESSION / PDF
   ============================================================ */
/* QR de virement SEPA (norme EPC069-12 « Scan2Pay ») : scanné avec une appli
   bancaire, le virement arrive pré-rempli (bénéficiaire, IBAN, montant, réf). */
function epcQrDataUrl(number, total){
    if(typeof qrcode !== 'function') return '';
    const s = DB.settings;
    const iban = (s.iban||'').replace(/\s+/g,'').toUpperCase();
    if(!iban || !(total > 0) || total > 999999999.99) return '';
    // caractères accentués/typographiques → ASCII (jeu de caractères sûr pour les applis bancaires)
    const clean = t => t.normalize('NFD').replace(/[̀-ͯ]/g,'')
        .replace(/[—–]/g,'-').replace(/[^A-Za-z0-9 .,:()/+'-]/g,' ').replace(/\s+/g,' ').trim();
    const name = clean(s.owner || s.name || '').slice(0,70);
    const payload = ['BCD','002','1','SCT','', name, iban,
        'EUR'+total.toFixed(2), '', '', clean('Facture '+number).slice(0,140)].join('\n');
    try{
        const qr = qrcode(0, 'M');
        qr.addData(payload, 'Byte');
        qr.make();
        return qr.createDataURL(4, 8);
    }catch(e){ return ''; }
}
function printDoc(){
    collectDoc();
    const s = DB.settings, c = clientById(editing.clientId) || {};
    const isFac = editing.type==='facture';
    if(isFac && !siretValid()){
        toast('SIRET manquant ou invalide dans Réglages — obligatoire sur une facture.', 'err');
        return;
    }
    if(isFac && refuseUnpriced(editing)) return;
    const forfait = isForfait(editing), sp = docSplit(editing);
    if(forfait && !(Number(editing.forfait) > 0)){
        toast('Indiquez le prix du forfait avant de créer le PDF.', 'err');
        return;
    }
    const paytext = !isFac ? (editing.paytext||'').trim() : '';
    const total = docTotal(editing);
    const linesTotal = docLinesTotal(editing);
    const deposit = isFac ? (Number(editing.deposit)||0) : 0;
    const lines = editing.lines.filter(l=> (l.designation||'').trim() !== '');
    const hours = hoursOf(lines);
    let num = 0;
    const rows = forfait ? lines.map((l,i)=>{
        const h = l.section ? stepHours(lines, i) : 0;
        return `
        <tr${l.section ? ' class="step"' : ''}>
            <td>${esc(l.designation)}</td>
            <td class="r">${l.section ? (h ? numFr(h) + ' h' : '') : esc((numFr(l.qty) + ' ' + (l.unit||'')).trim())}</td>
        </tr>`;
    }).join('') + (hours ? `
        <tr class="step"><td>Temps total estimé</td><td class="r">${numFr(hours)} h</td></tr>` : '')
    : lines.map(l=> l.section ? `
        <tr class="step"><td colspan="6">${esc(l.designation)}</td></tr>` : `
        <tr>
            <td>${++num}</td>
            <td>${esc(l.designation)}</td>
            <td class="r">${esc(l.qty)}</td>
            <td>${esc(l.unit)}</td>
            <td class="r">${isUnpriced(l) ? '' : euro(l.pu)}</td>
            <td class="r">${isUnpriced(l) ? todoText(l) : euro(lineTotal(l)) + (l.annual && !isFac ? '&nbsp;/&nbsp;an' : '')}</td>
        </tr>`).join('');

    $('#printArea').innerHTML = `
    <div class="doc-sheet${forfait ? ' doc-forfait' : ''}">
        <div class="doc-band"></div>
        ${editing.status==='brouillon' ? `<div class="doc-wm">Brouillon</div>` : ''}
        <header class="doc-head">
            <div class="dh-brand">
                ${s.logo
                    ? `<img class="doc-logo" src="${s.logo}" alt="${esc(s.name)}">`
                    : `<img class="doc-logo" src="assets/erp-conseil-logo-doc.png" alt="${esc(s.name)}">`}
            </div>
            <div class="doc-meta">
                <div class="dm-type">${isFac?'Facture':'Devis'}</div>
                <p class="dm-num">N° ${esc(editing.number)}</p>
                <p>Date : ${frDate(editing.date)}</p>
                ${!isFac && editing.validity ? `<p>Validité : ${esc(editing.validity)}</p>`:''}
                ${isFac ? `<p>Prestation : ${frDate(editing.serviceDate || editing.date)}</p>`:''}
                ${isFac && editing.dueDate ? `<p>Échéance : ${frDate(editing.dueDate)}</p>`:''}
                ${isFac && editing.sourceDevis ? `<p>Réf. devis : ${esc(editing.sourceDevis)}</p>`:''}
                ${isFac && editing.status==='payee' ? `<p><span class="dm-paid">Payée le ${frDate(editing.paidDate||editing.date)}</span></p>`:''}
            </div>
        </header>

        <div class="doc-parties">
            <div class="doc-party">
                <div class="dp-title">Émetteur</div>
                <p class="dp-strong">${esc(s.owner)}</p>
                <p>${esc(s.address)}</p>
                ${s.siret?`<p>SIRET : ${esc(s.siret)}</p>`:''}
                <p>${esc(s.email)} · ${esc(s.phone)}</p>
            </div>
            <div class="doc-party doc-party-client">
                <div class="dp-title">Client</div>
                <p class="dp-strong">${esc(c.name||'—')}</p>
                ${c.address?`<p>${esc(c.address)}</p>`:''}
                ${c.siret?`<p>SIRET : ${esc(c.siret)}</p>`:''}
                ${editing.attention ? `<p>À l'attention de ${esc(editing.attention)}</p>` : c.contact?`<p>${esc(c.contact)}</p>`:''}
                ${c.email?`<p>${esc(c.email)}</p>`:''}
            </div>
        </div>

        ${editing.objet?`<div class="doc-objet"><span class="do-label">Objet :</span> ${esc(editing.objet)}</div>`:''}

        ${forfait ? `<table class="doc-table">
            <colgroup><col><col class="c-time"></colgroup>
            <thead><tr><th>Prestation</th><th class="r">Temps estimé</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>` : `<table class="doc-table">
            <colgroup>
                <col class="c-num"><col class="c-desc"><col class="c-qty"><col class="c-unit"><col class="c-pu"><col class="c-tot">
            </colgroup>
            <thead><tr><th>#</th><th>Désignation</th><th class="r">Qté</th><th>Unité</th><th class="r">P.U. HT</th><th class="r">Total HT</th></tr></thead>
            <tbody>${rows}</tbody>
        </table>`}

        <div class="doc-totals">
            <table>
                ${forfait && !(deposit>0) || sp.none || sp.hasLater ? '' : `<tr><td class="tt-label">${forfait ? esc(editing.forfaitLabel||FORFAIT_LABEL) : 'Total HT'}</td><td class="tt-val">${euro(linesTotal)}</td></tr>`}
                ${deposit>0?`<tr><td class="tt-label">Acompte déjà facturé</td><td class="tt-val">− ${euro(deposit)}</td></tr>`:''}
                <tr class="tt-net"><td>${forfait && !(deposit>0) ? esc(editing.forfaitLabel||FORFAIT_LABEL) : netLabel(editing)}</td><td class="tt-val">${sp.none ? 'À chiffrer' : euro(total)}</td></tr>
                ${sp.hasLater ? `<tr><td class="tt-label">Maintenance annuelle facultative HT, à partir de la deuxième année</td><td class="tt-val">${sp.later}</td></tr>` : ''}
            </table>
            ${sp.todo.length ? `<div class="doc-todo">${esc(todoNote(sp))}</div>` : ''}
            <div class="doc-tva">${esc(s.tva)}</div>
        </div>

        ${forfait ? '<div class="doc-bas"><div>' : ''}
        ${(editing.conditions||'').trim() ? `<div class="doc-particulieres"><h4>Conditions particulières</h4><p>${esc(editing.conditions.trim()).replace(/\n/g,'<br>')}</p></div>` : ''}

        ${(editing.attachments||[]).length ? `<div class="doc-joints"><span class="do-label">Documents joints :</span> ${editing.attachments.map(a=>esc(a.name)).join(', ')}</div>` : ''}

        <div class="doc-conditions">
            <h4>Conditions de règlement</h4>
            ${paytext ? `<p class="doc-paytext">${esc(paytext).replace(/\n/g,'<br>')}</p>` : `<p>${esc(s.payterms)}</p>
            <p>Pénalités de retard : 3 fois le taux d'intérêt légal en vigueur. Indemnité forfaitaire pour frais de recouvrement : 40 € (art. L441-10 et D441-5 C. com.).</p>
            ${s.iban?(()=>{
                const qrUrl = isFac && editing.status!=='payee' ? epcQrDataUrl(editing.number, total) : '';
                return `<div class="doc-pay">
                <div class="pay-info">
                    <div class="pay-title">Règlement par virement bancaire${isFac && editing.dueDate && editing.status!=='payee' ? ` — avant le <strong>${frDate(editing.dueDate)}</strong>`:''}</div>
                    <div class="pay-iban">IBAN : ${esc(s.iban)}</div>
                </div>
                ${qrUrl?`<div class="pay-qr">
                    <img src="${qrUrl}" alt="QR code de virement SEPA">
                    <span>Scannez avec votre<br>appli bancaire :<br>virement pré-rempli</span>
                </div>`:''}
            </div>`;})():''}`}
        </div>

        ${forfait ? '</div>' : ''}
        ${!isFac ? `<div class="doc-sign">
            <div class="ds-box">
                <span class="ds-label">Bon pour accord</span>
                <span class="ds-hint">Date et signature du client, précédées de la mention « Bon pour accord »</span>
                <div class="ds-fields"><span>Fait à ______________________</span><span>le ____ / ____ / ________</span></div>
                <div class="ds-line"></div>
            </div>
        </div>`:''}

        ${forfait ? '</div>' : ''}
        <div class="doc-foot">${esc(s.legal).replace(/\n/g,'<br>')}</div>
    </div>`;

    // titre de l'onglet = nom de fichier proposé pour le PDF
    const prevTitle = document.title;
    document.title = `${isFac?'Facture':'Devis'} ${editing.number} — ${s.name}`;
    window.addEventListener('afterprint', ()=>{ document.title = prevTitle; }, {once:true});
    setTimeout(()=> window.print(), 60);
}
function escNameBrand(name){
    // met en valeur le 2e mot comme sur le logo
    const parts = esc(name).split(' ');
    if(parts.length>1) return `${parts[0]} <span class="dot">${parts.slice(1).join(' ')}</span>`;
    return esc(name);
}

/* ============================================================
   BILAN ANNUEL
   ============================================================ */
const MONTHS = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
function availableYears(){
    const ys = new Set(DB.documents.filter(d=>d.type==='facture'&&d.date).map(d=>d.date.slice(0,4)));
    ys.add(String(new Date().getFullYear()));
    return [...ys].sort().reverse();
}
function renderBilan(){
    const sel = $('#bilanYear');
    const years = availableYears();
    const current = sel.value && years.includes(sel.value) ? sel.value : years[0];
    sel.innerHTML = years.map(y=>`<option value="${y}">${y}</option>`).join('');
    sel.value = current;

    const factures = DB.documents.filter(d=>d.type==='facture' && (d.date||'').startsWith(current));
    const paid = factures.filter(f=>f.status==='payee');
    const caFacture = factures.reduce((s,f)=>s+docTotal(f),0);
    const caPaye = paid.reduce((s,f)=>s+docTotal(f),0);
    const devisAcc = DB.documents.filter(d=>d.type==='devis'&&d.status==='accepte'&&(d.date||'').startsWith(current)).length;

    $('#bilanKpi').innerHTML = `
        ${kpi('CA facturé '+current, euro(caFacture) + plusTodo(factures), `${factures.length} facture(s)`)}
        ${kpi('Encaissé '+current, euro(caPaye), `${paid.length} payée(s)`)}
        ${kpi('Reste à encaisser', euro(caFacture-caPaye) + plusTodo(factures), `${factures.length-paid.length} en attente`)}
        ${kpi('Devis acceptés', devisAcc, current)}
    `;

    // détail mensuel : facturé (par date d'émission), encaissé (par date de paiement)
    const fByM = Array(12).fill(0), fCount = Array(12).fill(0), pByM = Array(12).fill(0);
    factures.forEach(f=>{ const m=+f.date.slice(5,7)-1; fByM[m]+=docTotal(f); fCount[m]++; });
    paid.forEach(f=>{ const d=f.paidDate||f.date; const m=+d.slice(5,7)-1; pByM[m]+=docTotal(f); });

    $('#bilanTable').innerHTML = `
        <thead><tr><th>Mois</th><th class="amount">Factures</th><th class="amount">CA facturé HT</th><th class="amount">Encaissé HT</th></tr></thead>
        <tbody>${MONTHS.map((m,i)=>`<tr><td>${m}</td><td class="amount">${fCount[i]||''}</td><td class="amount">${(fByM[i]?euro(fByM[i]):'—') + plusTodo(factures.filter(f=> +f.date.slice(5,7)-1===i))}</td><td class="amount">${pByM[i]?euro(pByM[i]):'—'}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Total ${current}</td><td class="amount">${factures.length}</td><td class="amount">${euro(caFacture)}${plusTodo(factures)}</td><td class="amount">${euro(caPaye)}</td></tr></tfoot>`;
}
function exportCsv(){
    const year = $('#bilanYear').value;
    const rows = [['Numéro','Date','Échéance','Client','Statut','Date encaissement','Montant HT']];
    DB.documents.filter(d=>d.type==='facture'&&(d.date||'').startsWith(year))
        .sort((a,b)=>(a.number||'').localeCompare(b.number||''))
        .forEach(f=>{ const c=clientById(f.clientId);
            rows.push([f.number, frDate(f.date), frDate(f.dueDate), c?c.name:'', STATUS_LABEL[f.status], frDate(f.paidDate), docSplit(f).todo.length ? 'À chiffrer' : docTotal(f).toFixed(2)]);
        });
    const csv = '﻿' + rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    a.download = `erp-conseil-factures-${year}.csv`; a.click(); URL.revokeObjectURL(a.href);
    toast('Export CSV généré', 'ok');
}

/* ============================================================
   DEMANDES D'INTERVENTION (via Airtable / Google Apps Script)
   Lecture : même endpoint que la satisfaction + ?type=demande
   ============================================================ */
let demCache = null;
let currentDemande = null;
let demShowArchived = false;
const DEM_ARCHIVED = ['Traitée','Devis envoyé'];                 // demandes « classées »
const isDemArchived = r => DEM_ARCHIVED.includes(r.Statut||'');

function renderDemandes(force){
    const box = $('#demBody');
    const ep  = (DB.settings.satendpoint||'').trim();
    if(!ep){ box.innerHTML = demHelp(); bindDemHelp(); return; }

    if(demCache && !force){ renderDemList(demCache); return; }
    box.innerHTML = `<div class="empty"><div class="big">⏳</div>Chargement des demandes…</div>`;
    fetch(ep + (ep.includes('?')?'&':'?') + 'type=demande&key=' + encodeURIComponent(DB.settings.appKey||''))
        .then(r=>r.json())
        .then(data=>{
            const records = (data.records||[]).map(r=> r && r.fields ? r.fields : r);
            demCache = records;
            renderDemList(records);
        })
        .catch(()=>{ box.innerHTML = `<div class="empty"><div class="big">⚠</div>Impossible de charger les demandes.<br><span class="small">Vérifiez l'endpoint dans Réglages et que la table « Demandes » existe (fonction setupDemandes).</span></div>`; });
}

function renderDemList(records){
    const box = $('#demBody');
    const tgl = $('#demToggleArchived');
    if(!records.length){
        if(tgl) tgl.hidden = true;
        box.innerHTML = `<div class="empty"><div class="big">📨</div>Aucune demande pour l'instant.<br><span class="small">Partagez le lien de votre formulaire de demande.</span></div>`;
        return;
    }
    const active    = records.filter(r=> !isDemArchived(r));
    const archived  = records.filter(isDemArchived);
    const nouvelles = records.filter(r=> (r.Statut||'')==='Nouvelle').length;
    const surSite   = active.filter(r=> (r["Mode d'intervention"]||'')==='Sur site').length;

    // bascule « afficher les traitées »
    if(tgl){
        if(archived.length){ tgl.hidden=false; tgl.textContent = demShowArchived ? '🙈 Masquer les traitées' : `👁 Afficher les traitées (${archived.length})`; }
        else { tgl.hidden=true; demShowArchived=false; }
    }

    const shown  = demShowArchived ? records : active;
    const sorted = [...shown].sort((a,b)=> String(b.Date||'').localeCompare(String(a.Date||'')));

    box.innerHTML = `
        <div class="kpi-grid">
            ${kpi('Demandes reçues', records.length, 'au total')}
            ${kpi('Nouvelles', nouvelles, 'à traiter')}
            ${kpi('Sur site', surSite, 'à traiter, déplacement')}
        </div>
        ${sorted.length
            ? `<div class="cards-grid">${sorted.map((r,i)=>demCard(r,i)).join('')}</div>`
            : `<div class="empty"><div class="big">✅</div>Toutes les demandes ont été traitées.<br><span class="small">Cliquez « Afficher les traitées » pour les revoir.</span></div>`}`;
    $$('.dem-card', box).forEach(c=> c.onclick=()=> openDemandeDetail(sorted[+c.dataset.i]));
}

function demTypes(r){ const t=r['Type de besoin']; return Array.isArray(t)?t:(t?[t]:[]); }
function statutClass(s){ return s==='Traitée'?'accepte':(s==='Devis envoyé'?'facture':'envoye'); }

function demCard(r,i){
    const types  = demTypes(r);
    const mode   = r["Mode d'intervention"]||'';
    const statut = r.Statut||'Nouvelle';
    return `<div class="client-card dem-card${isDemArchived(r)?' dem-archived':''}" data-i="${i}">
        <div class="dem-card-head">
            <h3>${esc(r['Société']||r.Contact||'—')}</h3>
            <span class="badge ${statutClass(statut)}">${esc(statut)}</span>
        </div>
        ${types.length?`<div class="dem-tags">${types.map(t=>`<span class="badge facture">${esc(t)}</span>`).join('')}</div>`:''}
        <div class="dem-meta">
            ${mode?`<span class="badge ${mode==='Sur site'?'retard':'envoye'}">${mode==='Sur site'?'⚠ ':''}${esc(mode)}</span>`:''}
            ${r['Délai souhaité']?`<span class="muted small">${esc(r['Délai souhaité'])}</span>`:''}
            ${r.Date?`<span class="muted small">${frDate(String(r.Date).slice(0,10))}</span>`:''}
        </div>
    </div>`;
}

function openDemandeDetail(rec){
    currentDemande = rec;
    const types = demTypes(rec);
    const row = (label,val)=> val ? `<div class="dd-row"><span class="dd-label">${label}</span><span class="dd-val">${esc(val)}</span></div>` : '';
    $('#demandeDetailTitle').textContent = rec['Société']||rec.Contact||'Demande';
    $('#demandeDetailBody').innerHTML = `
        ${types.length?`<div class="dd-row"><span class="dd-label">Type de besoin</span><span class="dd-val">${types.map(t=>`<span class="badge facture">${esc(t)}</span>`).join(' ')}</span></div>`:''}
        ${row('Statut', rec.Statut)}
        ${row('Personne à contacter', rec.Contact)}
        ${row('Email', rec.Email)}
        ${row('Téléphone', rec['Téléphone'])}
        ${row('Description', rec['Description du besoin'])}
        ${row('Outils utilisés', rec['Outils utilisés'])}
        ${row("Mode d'intervention", rec["Mode d'intervention"])}
        ${row('Adresse du site', rec['Adresse du site'])}
        ${row('Contact sur place', rec['Contact sur place'])}
        ${row('Délai souhaité', rec['Délai souhaité'])}
        ${row('Budget indicatif', rec['Budget indicatif'])}
        ${row('Date', rec.Date?frDate(String(rec.Date).slice(0,10)):'')}`;
    $('#demMarkDone').hidden = isDemArchived(rec);
    openModal('#demandeModal');
}

/* Conversion d'une demande en nouveau devis (crée/complète le client) */
function convertDemandeToDevis(rec){
    if(!rec) return;
    const email = (rec.Email||'').trim().toLowerCase();
    const name  = (rec['Société']||rec.Contact||'').trim();
    const info = {
        contact: (rec.Contact||'').trim(),
        email:   (rec.Email||'').trim(),
        phone:   (rec['Téléphone']||'').trim(),
        address: (rec['Adresse du site']||'').trim()
    };
    let cl = (email && DB.clients.find(c=> (c.email||'').trim().toLowerCase()===email))
          || (name  && DB.clients.find(c=> (c.name||'').trim().toLowerCase()===name.toLowerCase()));
    if(!cl){
        cl = { id:uid('cl'), name:name||'Client', address:info.address, siret:'',
               contact:info.contact, email:info.email, phone:info.phone };
        DB.clients.push(cl); save();
        toast('Client « '+cl.name+' » créé', 'ok');
    } else {
        let changed = false;                            // ne complète que les champs vides
        ['contact','email','phone','address'].forEach(f=>{
            if(!((cl[f]||'').trim()) && info[f]){ cl[f]=info[f]; changed=true; }
        });
        if(changed){ save(); toast('Fiche client « '+cl.name+' » complétée', 'ok'); }
    }

    // une ligne par type de besoin coché ; sinon une ligne avec la description
    const types = demTypes(rec);
    const desc  = (rec['Description du besoin']||'').trim();
    const lines = types.length
        ? types.map(t=> ({ designation:t, qty:1, unit:'forfait', pu:'' }))
        : [ { designation:(desc || 'Prestation'), qty:1, unit:'forfait', pu:'' } ];

    const { number, key, n } = nextNumber('devis');
    pendingNumberKey = { key, n };
    editing = {
        id:null, type:'devis', number, status:'brouillon',
        date: todayISO(), validity: DB.settings.validity,
        dueDate:'', paidDate:'',
        clientId: cl.id,
        objet: types.length ? types.join(', ') : firstSentence(desc),  // résumé court (imprimé)
        lines: lines,
        notes: buildDemandeNote(rec, types, desc)    // note interne (non imprimée)
    };
    postDemandeStatut(rec, 'Devis envoyé');           // archive la demande (si Apps Script à jour)
    closeModal('#demandeModal');
    renderDemList(demCache||[]);                       // maj de la liste derrière la modale
    openDocModal();
}

/* Met à jour le statut d'une demande dans Airtable (archivage) + maj optimiste du cache */
function postDemandeStatut(rec, statut){
    const ep = (DB.settings.satendpoint||'').trim();
    if(!ep || !rec || !rec.id) return false;          // pas d'id => Code.gs pas encore redéployé
    // Écriture d'administration : elle exige la clé d'écriture (WRITE_KEY côté
    // Apps Script). Sans elle le relais refuse — autant le dire ici, la requête
    // partant en mode no-cors, sa réponse n'est pas lisible.
    const wk = (DB.settings.writeKey||'').trim();
    if(!wk){ toast("Clé d'écriture manquante : Réglages → « Clé d'écriture ».", 'err'); return false; }
    rec.Statut = statut;
    fetch(ep, { method:'POST', mode:'no-cors', headers:{'Content-Type':'text/plain;charset=utf-8'},
        body: JSON.stringify({ type:'demande-statut', id:rec.id, statut:statut, key:wk }) }).catch(()=>{});
    return true;
}
/* Bouton « Marquer traitée » du détail */
function markDemandeTraitee(){
    if(!currentDemande) return;
    if(!currentDemande.id){ toast('Action indisponible : mettez à jour Code.gs puis redéployez.', 'err'); return; }
    postDemandeStatut(currentDemande, 'Traitée');
    closeModal('#demandeModal');
    toast('Demande marquée « Traitée »', 'ok');
    renderDemList(demCache||[]);
}

/* Première phrase d'un texte (pour un objet court) */
function firstSentence(t){
    t = (t||'').trim();
    if(!t) return '';
    const m = t.match(/^[^.!?\n]+[.!?]?/);
    return (m ? m[0] : t).trim();
}

/* Récapitulatif structuré de la demande → note interne du devis (champs renseignés seulement) */
function buildDemandeNote(rec, types, desc){
    const L = [];
    const date = rec.Date ? frDate(String(rec.Date).slice(0,10)) : '';
    L.push('Demande' + (date ? (' du ' + date) : ''));
    const ct = [rec.Contact, rec.Email, rec['Téléphone']].map(x=>(x||'').trim()).filter(Boolean);
    if(ct.length)    L.push('Contact : ' + ct.join(' · '));
    if(types.length) L.push('Besoin(s) : ' + types.join(', '));
    if(desc)         L.push('Description : ' + desc);
    const outils = (rec['Outils utilisés']||'').trim();
    if(outils)       L.push('Outils utilisés : ' + outils);
    const mode = (rec["Mode d'intervention"]||'').trim();
    if(mode){
        let m = 'Mode : ' + mode;
        if(mode === 'Sur site'){
            const extra = [];
            const adr = (rec['Adresse du site']||'').trim();
            const cs  = (rec['Contact sur place']||'').trim();
            if(adr) extra.push('Adresse : ' + adr);
            if(cs)  extra.push('Contact sur place : ' + cs);
            if(extra.length) m += ' — ' + extra.join(' · ');
        }
        L.push(m);
    }
    const db = [];
    const delai  = (rec['Délai souhaité']||'').trim();
    const budget = (rec['Budget indicatif']||'').trim();
    if(delai)  db.push('Délai : ' + delai);
    if(budget) db.push('Budget indicatif : ' + budget);
    if(db.length) L.push(db.join(' · '));
    return L.join('\n');
}

function demHelp(){
    return `<div class="card">
        <div class="card-head"><h2>Activer les demandes d'intervention</h2></div>
        <p class="muted">Recevez les demandes de vos prospects via un formulaire public. Elles sont enregistrées dans votre base Airtable (table « Demandes ») grâce au même relais Google Apps Script que la satisfaction.</p>
        <ol class="sat-steps">
            <li>Mettez à jour <code>google-apps-script/Code.gs</code> (v2), lancez une fois la fonction <code>setupDemandes</code>, puis redéployez une « Nouvelle version ».</li>
            <li>Dans <b>Réglages → Satisfaction client</b>, l'« Endpoint de lecture des avis » doit être renseigné (il sert aussi aux demandes).</li>
            <li>Dans <b>Réglages → Demandes d'intervention</b>, collez le lien public de <code>demande.html</code>.</li>
            <li>Revenez ici : les demandes reçues s'afficheront.</li>
        </ol>
        <div class="settings-actions"><button class="btn btn-primary" id="demGoSettings">Aller dans les Réglages</button></div>
    </div>`;
}
function bindDemHelp(){ const b=$('#demGoSettings'); if(b) b.onclick=()=>showView('settings'); }

/* ---------- Copie presse-papier générique ---------- */
function copyToClipboard(text, okMsg){
    okMsg = okMsg || 'Lien copié';
    if(!text){ toast('Rien à copier.', 'err'); return; }
    if(navigator.clipboard && window.isSecureContext){
        navigator.clipboard.writeText(text).then(()=>toast(okMsg, 'ok'), ()=>execCopy(text, okMsg));
    } else execCopy(text, okMsg);
}
function execCopy(text, okMsg){
    okMsg = okMsg || 'Lien copié';
    const ta=document.createElement('textarea');
    ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    try{ document.execCommand('copy'); toast(okMsg, 'ok'); }
    catch(e){ toast('Copie impossible.', 'err'); }
    document.body.removeChild(ta);
}

/* ============================================================
   URSSAF — CA encaissé à déclarer (micro-entrepreneur)
   ============================================================ */
let urssafState = null;
function urssafInit(){
    if(urssafState) return;
    const now = new Date();
    urssafState = {
        mode: (DB.settings.urssafPeriod==='Trimestrielle') ? 'trimestrielle' : 'mensuelle',
        year: now.getFullYear(),
        month: now.getMonth()+1,
        quarter: Math.floor(now.getMonth()/3)+1
    };
}
function urssafYears(){
    const ys = new Set(DB.documents.filter(d=>d.type==='facture'&&d.status==='payee'&&d.paidDate).map(d=>+d.paidDate.slice(0,4)));
    ys.add(new Date().getFullYear());
    return [...ys].sort((a,b)=>b-a);
}
function urssafRange(){
    const y = urssafState.year;
    if(urssafState.mode==='trimestrielle'){
        const q = urssafState.quarter, m1=(q-1)*3+1, m3=m1+2;
        const last = new Date(y, m3, 0).getDate();
        return { start:`${y}-${String(m1).padStart(2,'0')}-01`,
                 end:`${y}-${String(m3).padStart(2,'0')}-${String(last).padStart(2,'0')}`,
                 label:`T${q} ${y} (${MONTHS[m1-1]}–${MONTHS[m3-1]})` };
    }
    const m = urssafState.month, mm = String(m).padStart(2,'0');
    const last = new Date(y, m, 0).getDate();
    return { start:`${y}-${mm}-01`, end:`${y}-${mm}-${String(last).padStart(2,'0')}`, label:`${MONTHS[m-1]} ${y}` };
}
function renderUrssaf(){
    urssafInit();
    const years = urssafYears();
    if(!years.includes(urssafState.year)) urssafState.year = years[0];

    const { start, end, label } = urssafRange();
    const paid = DB.documents.filter(d=> d.type==='facture' && d.status==='payee' && d.paidDate && d.paidDate>=start && d.paidDate<=end);
    const ca   = paid.reduce((s,f)=> s+docTotal(f), 0);
    const rate = parseFloat(String(DB.settings.urssafRate||'').replace(',','.'));
    const hasRate = !isNaN(rate) && rate>0;

    const monthOrQuarter = urssafState.mode==='trimestrielle'
        ? `<label>Trimestre<select id="u-quarter">${[1,2,3,4].map(q=>`<option value="${q}"${urssafState.quarter===q?' selected':''}>T${q}</option>`).join('')}</select></label>`
        : `<label>Mois<select id="u-month">${MONTHS.map((m,i)=>`<option value="${i+1}"${urssafState.month===i+1?' selected':''}>${m}</option>`).join('')}</select></label>`;

    $('#urssafBody').innerHTML = `
        <div class="card">
            <div class="urssaf-controls">
                <label>Périodicité<select id="u-mode">
                    <option value="mensuelle"${urssafState.mode==='mensuelle'?' selected':''}>Mensuelle</option>
                    <option value="trimestrielle"${urssafState.mode==='trimestrielle'?' selected':''}>Trimestrielle</option>
                </select></label>
                ${monthOrQuarter}
                <label>Année<select id="u-year">${years.map(y=>`<option value="${y}"${urssafState.year===y?' selected':''}>${y}</option>`).join('')}</select></label>
            </div>
        </div>

        <div class="card urssaf-main">
            <div class="u-calabel">CA encaissé — ${esc(label)}</div>
            <div class="urssaf-amount">${euro(ca)}</div>
            <div class="u-casub">${paid.length} facture(s) encaissée(s) sur la période · montant à reporter sur autoentrepreneur.urssaf.fr</div>
            ${hasRate ? `<div class="urssaf-estim"><span class="ue-label">Estimation des cotisations (${esc(String(DB.settings.urssafRate).trim())} %)</span><span class="ue-val">≈ ${euro(ca*rate/100)}</span><span class="ue-note">estimation indicative, non contractuelle</span></div>` : ''}
            <div class="urssaf-actions">
                <button class="btn btn-primary" id="u-copy">⧉ Copier le montant</button>
                <button class="btn btn-outline" id="u-export">⭳ Exporter le livre des recettes (CSV)</button>
            </div>
        </div>

        <p class="muted small">💡 Déclarez ce CA encaissé sur <code>autoentrepreneur.urssaf.fr</code> (même à 0 €).</p>`;

    $('#u-mode').onchange = e=>{ urssafState.mode=e.target.value; renderUrssaf(); };
    const my = $('#u-month');   if(my) my.onchange = e=>{ urssafState.month=+e.target.value; renderUrssaf(); };
    const tq = $('#u-quarter'); if(tq) tq.onchange = e=>{ urssafState.quarter=+e.target.value; renderUrssaf(); };
    $('#u-year').onchange = e=>{ urssafState.year=+e.target.value; renderUrssaf(); };
    $('#u-copy').onclick  = ()=> copyToClipboard(String(Math.round(ca)), 'Montant copié : ' + Math.round(ca) + ' € (arrondi à l\'euro)');
    $('#u-export').onclick = exportUrssafCsv;
}
/* Livre des recettes : toutes les factures payées, triées par date d'encaissement */
function exportUrssafCsv(){
    const paid = DB.documents.filter(d=> d.type==='facture' && d.status==='payee' && d.paidDate)
        .sort((a,b)=> (a.paidDate||'').localeCompare(b.paidDate||''));
    if(!paid.length){ toast('Aucune facture encaissée à exporter.', 'err'); return; }
    const rows = [["Date d'encaissement",'N° facture','Client','Montant encaissé','Mode de règlement']];
    paid.forEach(f=>{ const c=clientById(f.clientId);
        rows.push([frDate(f.paidDate), f.number, c?c.name:'', docTotal(f).toFixed(2), 'Virement']);
    });
    const csv = '﻿' + rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    a.download = `erp-conseil-livre-recettes-${todayISO()}.csv`; a.click(); URL.revokeObjectURL(a.href);
    toast('Livre des recettes exporté', 'ok');
}
/* Prochaine échéance de déclaration + CA de la période close concernée */
/* Première déclaration (règle des 90 jours) : elle couvre du début d'activité à
   la fin du trimestre civil suivant (trimestriel) ou du 3e mois civil suivant
   (mensuel), et se fait le mois d'après. Ex. début 13/06 trimestriel →
   période 13/06→30/09, déclaration entre le 1er et le 31 octobre. */
function urssafFirstDue(){
    const startAct = DB.settings.activityStart || '';
    if(!startAct) return null;
    const d = new Date(startAct);
    if(isNaN(d)) return null;
    const pad = n => String(n).padStart(2,'0');
    const mensuel = (DB.settings.urssafPeriod==='Mensuelle');
    let endY = d.getFullYear(), endM; // fin de période (mois 1-12)
    if(mensuel){
        endM = d.getMonth()+1+3;
        if(endM>12){ endM-=12; endY++; }
    }else{
        let nq = Math.floor(d.getMonth()/3)+2; // trimestre civil suivant
        if(nq>4){ nq-=4; endY++; }
        endM = nq*3;
    }
    const endDay = new Date(endY, endM, 0).getDate();
    let dlY = endY, dlM = endM+1; if(dlM>12){ dlM=1; dlY++; }
    const dlDay = new Date(dlY, dlM, 0).getDate();
    return {
        start: startAct,
        end: `${endY}-${pad(endM)}-${pad(endDay)}`,
        deadline: `${dlY}-${pad(dlM)}-${pad(dlDay)}`,
        periodLabel: `1re déclaration — du ${frDate(startAct)} au ${frDate(`${endY}-${pad(endM)}-${pad(endDay)}`)}`
    };
}
function urssafNextDue(){
    const mensuel = (DB.settings.urssafPeriod==='Mensuelle');
    const now = new Date(), today = todayISO();
    const pad = n => String(n).padStart(2,'0');
    let start, end, periodLabel, deadline;

    // tant que la 1re échéance (règle des 90 jours) n'est pas passée, c'est elle
    const first = urssafFirstDue();
    if(first && today <= first.deadline){
        const ca0 = DB.documents.filter(d=> d.type==='facture' && d.status==='payee' && d.paidDate && d.paidDate>=first.start && d.paidDate<=first.end)
                                .reduce((s,f)=> s+docTotal(f), 0);
        const days0 = Math.ceil((new Date(first.deadline) - new Date(today)) / 86400000);
        return Object.assign({}, first, { ca: ca0, daysUntil: days0, isFirst: true });
    }

    if(mensuel){
        // période close = mois précédent ; échéance = fin du mois courant
        let y = now.getFullYear(), mi = now.getMonth()-1;
        if(mi<0){ mi=11; y--; }
        const m = mi+1, last = new Date(y, m, 0).getDate();
        start=`${y}-${pad(m)}-01`; end=`${y}-${pad(m)}-${pad(last)}`; periodLabel=`${MONTHS[mi]} ${y}`;
        const dy=now.getFullYear(), dm=now.getMonth()+1, dlast=new Date(dy, dm, 0).getDate();
        deadline=`${dy}-${pad(dm)}-${pad(dlast)}`;
    } else {
        const Y = now.getFullYear();
        const cands = [
            { dl:`${Y}-01-31`,   q:4, y:Y-1 },   // T4 année préc.
            { dl:`${Y}-04-30`,   q:1, y:Y },
            { dl:`${Y}-07-31`,   q:2, y:Y },
            { dl:`${Y}-10-31`,   q:3, y:Y },
            { dl:`${Y+1}-01-31`, q:4, y:Y }
        ];
        const next = cands.find(c=> c.dl >= today) || cands[cands.length-1];
        const m1=(next.q-1)*3+1, m3=m1+2, last=new Date(next.y, m3, 0).getDate();
        start=`${next.y}-${pad(m1)}-01`; end=`${next.y}-${pad(m3)}-${pad(last)}`;
        periodLabel=`T${next.q} ${next.y}`; deadline=next.dl;
    }
    const ca = DB.documents.filter(d=> d.type==='facture' && d.status==='payee' && d.paidDate && d.paidDate>=start && d.paidDate<=end)
                           .reduce((s,f)=> s+docTotal(f), 0);
    const daysUntil = Math.ceil((new Date(deadline) - new Date(today)) / 86400000);
    return { deadline, periodLabel, ca, daysUntil };
}
function renderUrssafReminder(){
    const box = $('#urssafReminder'); if(!box) return;
    // Sans date de début d'activité, il n'y a pas d'échéance à calculer — et rien
    // de personnel à afficher à un visiteur qui découvre l'application.
    if(!DB.settings.activityStart){ box.innerHTML=''; return; }
    const d = urssafNextDue();
    const days = Math.max(0, d.daysUntil);
    const level = d.daysUntil <= 7 ? 'urgent' : (d.daysUntil <= 30 ? 'warn' : 'ok');
    // fenêtre de déclaration : elle ouvre le 1er du mois de l'échéance
    const openDate = d.deadline.slice(0,8) + '01';
    const isOpen = todayISO() >= openDate;
    const acre = DB.settings.acreUntil || '';
    box.innerHTML = `<div class="urssaf-reminder${d.daysUntil<=7?' urgent':''}">
        <div class="ur-flex">
            <div>
                <div class="ur-head">🧾 ${d.isFirst?'Première déclaration URSSAF':'Prochaine déclaration URSSAF'} : <strong>${frDate(d.deadline)}</strong></div>
                <div class="ur-body">CA encaissé à déclarer (${esc(d.periodLabel)}) : <strong>${euro(d.ca)}</strong></div>
                ${d.isFirst?`<div class="ur-body">À faire entre le <strong>${frDate(openDate)}</strong> et le <strong>${frDate(d.deadline)}</strong> (règle des 90 jours pour un début d'activité au ${frDate(DB.settings.activityStart)}).</div>`:''}
                ${acre && acre >= todayISO() ? `<div class="ur-acre">✓ Taux de cotisations minoré ACRE (−50 %) jusqu'au <strong>${frDate(acre)}</strong></div>`:''}
                <a class="ur-link link" href="https://www.autoentrepreneur.urssaf.fr" target="_blank" rel="noopener">${isOpen?'Déclarer maintenant sur autoentrepreneur.urssaf.fr →':'autoentrepreneur.urssaf.fr →'}</a>
            </div>
            <div class="ur-countdown cd-${level}" title="Jours restants avant l'échéance">
                <span class="cd-num">J−${days}</span>
                <span class="cd-sub">${isOpen?'déclaration ouverte':'échéance '+frDate(d.deadline)}</span>
            </div>
        </div>
    </div>`;
}

/* ============================================================
   SATISFACTION CLIENT (avis via Airtable / Google Apps Script)
   ============================================================ */
let satCache = null;   // mémorise les avis chargés pour éviter de refaire le fetch

function renderSatisfaction(force){
    const box = $('#satBody');
    const ep  = (DB.settings.satendpoint||'').trim();
    if(!ep){ box.innerHTML = satHelp(); bindSatHelp(); return; }      // endpoint non configuré → aide

    if(satCache && !force){ renderSatStats(satCache); return; }       // déjà chargé
    box.innerHTML = `<div class="empty"><div class="big">⏳</div>Chargement des avis…</div>`;
    fetch(ep + (ep.includes('?')?'&':'?') + 'key=' + encodeURIComponent(DB.settings.appKey||''))
        .then(r=>r.json())
        .then(data=>{
            const records = (data.records||[]).map(r=> r && r.fields ? r.fields : r);
            satCache = records;
            renderSatStats(records);
        })
        .catch(()=>{ box.innerHTML = `<div class="empty"><div class="big">⚠</div>Impossible de charger les avis.<br><span class="small">Vérifiez l'URL de l'endpoint dans Réglages.</span></div>`; });
}

function renderSatStats(records){
    const box = $('#satBody');
    if(!records.length){
        box.innerHTML = `<div class="empty"><div class="big">⭐</div>Aucun avis pour l'instant.<br><span class="small">Générez un lien d'avis et envoyez-le à vos clients après une mission.</span></div>`;
        return;
    }
    const notes   = records.map(r=> Number(r['Note globale'])||0).filter(n=>n>0);
    const avg     = notes.length ? notes.reduce((a,b)=>a+b,0)/notes.length : 0;
    const reco    = records.filter(r=> (r.Recommandation||'')==='Oui').length;
    const recoPct = records.length ? Math.round(reco/records.length*100) : 0;
    const toPub   = records.filter(r=> r['Publier sur le site']===true).length;

    const dist=[0,0,0,0,0];                                            // répartition 1→5
    notes.forEach(n=>{ const i=Math.min(5,Math.max(1,Math.round(n)))-1; dist[i]++; });
    const maxD = Math.max(1,...dist);

    box.innerHTML = `
        <div class="kpi-grid">
            ${kpi('Note moyenne', `${stars(avg)} <span class="sat-avg">${avg.toFixed(1)}/5</span>`, `${notes.length} avis noté(s)`)}
            ${kpi("Nombre d'avis", records.length, `${toPub} à publier sur le site`)}
            ${kpi('Recommandation', recoPct+' %', `${reco} client(s) recommandent`)}
        </div>
        <div class="card">
            <div class="card-head"><h2>Répartition des notes</h2></div>
            ${[5,4,3,2,1].map(s=>{ const c=dist[s-1]; const w=Math.round(c/maxD*100);
                return `<div class="sat-bar-row"><span class="sat-bar-label">${s} ★</span><div class="sat-bar"><div class="sat-bar-fill" style="width:${w}%"></div></div><span class="sat-bar-count">${c}</span></div>`;
            }).join('')}
        </div>
        <div class="card">
            <div class="card-head"><h2>Derniers avis</h2></div>
            <div class="sat-list">${records.slice(0,30).map(satReviewRow).join('')}</div>
        </div>`;
}

function satReviewRow(r){
    const note = Number(r['Note globale'])||0;
    const date = r.Date ? frDate(String(r.Date).slice(0,10)) : '';
    const pub  = r['Publier sur le site']===true;
    return `<div class="sat-review">
        <div class="sat-review-head">
            <div class="mini-info"><strong>${esc(r.Client||'Client')}</strong>${r.Mission?` · <span class="muted small">${esc(r.Mission)}</span>`:''}</div>
            <div class="sat-review-meta">${stars(note)}${pub?' <span class="badge accepte">À publier</span>':''}</div>
        </div>
        ${r.Commentaire?`<p class="sat-comment">« ${esc(r.Commentaire)} »</p>`:''}
        <div class="sat-review-foot muted small">${r.Recommandation?`Recommande : ${esc(r.Recommandation)}`:''}${date?` · ${date}`:''}${r.Email?` · ${esc(r.Email)}`:''}</div>
    </div>`;
}

function stars(n){
    const full = Math.round(Number(n)||0);
    let s='';
    for(let i=1;i<=5;i++) s += `<span class="star${i<=full?' on':''}">★</span>`;
    return `<span class="stars">${s}</span>`;
}

function satHelp(){
    return `<div class="card">
        <div class="card-head"><h2>Activer la satisfaction client</h2></div>
        <p class="muted">Recueillez l'avis de vos clients après chaque mission. Les réponses sont enregistrées dans votre base Airtable via un petit script Google (gratuit) — aucune donnée ne transite par ce site.</p>
        <ol class="sat-steps">
            <li>Ouvrez le fichier <code>google-apps-script/Code.gs</code> du dépôt et suivez les 4 étapes d'installation (jeton Airtable, script, propriété <code>AIRTABLE_TOKEN</code>, déploiement en application web).</li>
            <li>Copiez l'URL de déploiement qui se termine par <code>/exec</code>.</li>
            <li>Dans <b>Réglages → Satisfaction client</b> : collez cette URL dans « Endpoint de lecture des avis », l'adresse de <code>satisfaction.html</code> dans « URL du formulaire d'avis », puis enregistrez.</li>
            <li>Revenez ici : note moyenne, taux de recommandation et avis s'afficheront.</li>
        </ol>
        <div class="settings-actions"><button class="btn btn-primary" id="satGoSettings">Aller dans les Réglages</button></div>
    </div>`;
}
function bindSatHelp(){ const b=$('#satGoSettings'); if(b) b.onclick=()=>showView('settings'); }

/* ---------- Génération d'un lien d'avis ---------- */
function buildReviewUrl(clientName, mission){
    const base = (DB.settings.formurl||'').trim();
    if(!base) return '';
    const u = base.split('#')[0];
    const params = [];
    if(clientName) params.push('client='+encodeURIComponent(clientName));
    if(mission)    params.push('mission='+encodeURIComponent(mission));
    if(!params.length) return u;
    return u + (u.includes('?') ? '&' : '?') + params.join('&');
}
function openReviewModal(clientId, mission){
    if(!(DB.settings.formurl||'').trim()){
        toast("Renseignez d'abord l'URL du formulaire dans Réglages.", 'err');
        showView('settings'); return;
    }
    const sel = $('#rv-client');
    sel.innerHTML = DB.clients.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('');
    if(clientId) sel.value = clientId;
    $('#rv-mission').value = mission || '';
    updateReviewUrl();
    openModal('#reviewModal');
}
function updateReviewUrl(){
    const c = clientById($('#rv-client').value);
    $('#rv-url').value = buildReviewUrl(c?c.name:'', $('#rv-mission').value.trim());
}
function copyReviewLink(){
    const v = $('#rv-url').value;
    if(!v){ toast('Lien indisponible.', 'err'); return; }
    if(navigator.clipboard && window.isSecureContext){
        navigator.clipboard.writeText(v).then(()=>toast('Lien copié', 'ok'), fallbackCopyReview);
    } else fallbackCopyReview();
}
function fallbackCopyReview(){
    const ta=$('#rv-url'); ta.focus(); ta.select();
    try{ document.execCommand('copy'); toast('Lien copié', 'ok'); }
    catch(e){ toast('Copie impossible — sélectionnez le lien manuellement.', 'err'); }
}

/* ============================================================
   CLIENTS
   ============================================================ */
function renderClients(){
    const q = ($('#clientsSearch').value||'').toLowerCase();
    let list = DB.clients;
    if(q) list = list.filter(c=> c.name.toLowerCase().includes(q));
    $('#clientsCount').textContent = `${DB.clients.length} client${DB.clients.length>1?'s':''}`;
    const grid = $('#clientsGrid');
    if(!list.length){ grid.innerHTML = `<div class="empty"><div class="big">👥</div>Aucun client.</div>`; return; }
    grid.innerHTML = list.map(c=>{
        const docs = DB.documents.filter(d=>d.clientId===c.id);
        const ca = docs.filter(d=>d.type==='facture').reduce((s,d)=>s+docTotal(d),0);
        return `<div class="client-card" data-edit="${c.id}">
            <h3>${esc(c.name)}</h3>
            ${c.contact?`<p>${esc(c.contact)}</p>`:''}
            ${c.email?`<p>${esc(c.email)}</p>`:''}
            ${c.phone?`<p>${esc(c.phone)}</p>`:''}
            <div class="cc-stats"><span><b>${docs.filter(d=>d.type==='devis').length}</b> devis</span><span><b>${euro(ca)}${plusTodo(docs.filter(d=>d.type==='facture'))}</b> facturé</span></div>
        </div>`;
    }).join('');
    $$('.client-card', grid).forEach(card=> card.onclick=()=> editClient(card.dataset.edit));
}

let editingClient = null;
function newClient(returnToDoc=false){
    editingClient = {id:null, name:'', address:'', siret:'', contact:'', email:'', phone:''};
    editingClient._returnToDoc = returnToDoc;
    fillClientForm(); openModal('#clientModal');
}
function editClient(id){
    editingClient = structuredClone(DB.clients.find(c=>c.id===id));
    fillClientForm(); openModal('#clientModal');
}
function fillClientForm(){
    $('#clientModalTitle').textContent = editingClient.id ? 'Modifier le client' : 'Nouveau client';
    $('#cl-name').value=editingClient.name; $('#cl-address').value=editingClient.address;
    $('#cl-siret').value=editingClient.siret; $('#cl-contact').value=editingClient.contact;
    $('#cl-email').value=editingClient.email; $('#cl-phone').value=editingClient.phone;
    $('#deleteClient').hidden = !editingClient.id;
    updateSendDemandeBtn();
}
/* Active le bouton d'envoi seulement si un email est présent */
function updateSendDemandeBtn(){
    const btn = $('#sendDemandeForm'); if(!btn) return;
    const has = !!$('#cl-email').value.trim();
    btn.disabled = !has;
    btn.title = has ? '' : "Ajoutez un email pour activer l'envoi";
}
/* Construit le lien du formulaire pré-rempli (?societe=&contact=&email=) */
function buildDemandeFormLink(name, contact, email){
    const base = (DB.settings.demandeFormUrl||'').trim() || 'https://eric8740-stack.github.io/erp-conseil-app/demande.html';
    const qs = [];
    if(name)    qs.push('societe=' + encodeURIComponent(name));
    if(contact) qs.push('contact=' + encodeURIComponent(contact));
    if(email)   qs.push('email='   + encodeURIComponent(email));
    return base + (qs.length ? ((base.includes('?')?'&':'?') + qs.join('&')) : '');
}

/* Ouvre la messagerie (Outlook…) avec un email pré-rempli + lien du formulaire pré-rempli */
function openDemandeMail(name, contact, email){
    const link  = buildDemandeFormLink(name, contact, email);
    const owner = DB.settings.owner || '';
    const phone = DB.settings.phone || '';
    const greet = contact || name || 'Madame, Monsieur';
    const subject = "ERP Conseil — Votre demande d'intervention";
    const body = [
        'Bonjour ' + greet + ',',
        '',
        "Merci de l'intérêt porté à ERP Conseil.",
        '',
        "Pour cadrer votre besoin et vous proposer un devis adapté, pourriez-vous remplir cette courte fiche (2 minutes, pas besoin d'être technique) ; vos coordonnées y sont déjà pré-remplies :",
        link,
        '',
        'Je reviens vers vous très rapidement.',
        '',
        'Bien cordialement,',
        owner,
        'ERP Conseil — ' + phone
    ].join('\r\n');   // \r\n → %0D%0A après encodage

    window.location.href = 'mailto:' + email
        + '?subject=' + encodeURIComponent(subject)
        + '&body='    + encodeURIComponent(body);
}

/* Bouton de la fiche client (le client existe déjà) */
function sendDemandeFormEmail(){
    const email = $('#cl-email').value.trim();
    if(!email){ toast("Ajoutez un email pour activer l'envoi.", 'err'); return; }
    openDemandeMail($('#cl-name').value.trim(), $('#cl-contact').value.trim(), email);
}

/* Envoi à un prospect non encore client (onglet Demandes) — ne crée aucune fiche */
function openSendFormModal(){
    $('#sf-email').value=''; $('#sf-societe').value=''; $('#sf-contact').value='';
    openModal('#sendFormModal');
    setTimeout(()=>$('#sf-email').focus(), 50);
}
function sendFormFromModal(){
    const email = $('#sf-email').value.trim();
    if(!email){ toast('Indiquez une adresse email.', 'err'); return; }
    closeModal('#sendFormModal');
    openDemandeMail($('#sf-societe').value.trim(), $('#sf-contact').value.trim(), email);
}
function copyFormLinkFromModal(){
    copyToClipboard(buildDemandeFormLink($('#sf-societe').value.trim(), $('#sf-contact').value.trim(), $('#sf-email').value.trim()));
}
function saveClient(){
    const name = $('#cl-name').value.trim();
    if(!name){ toast('Le nom est obligatoire.', 'err'); return; }
    Object.assign(editingClient,{
        name, address:$('#cl-address').value.trim(), siret:$('#cl-siret').value.trim(),
        contact:$('#cl-contact').value.trim(), email:$('#cl-email').value.trim(), phone:$('#cl-phone').value.trim()
    });
    let id = editingClient.id;
    if(id){ const i=DB.clients.findIndex(c=>c.id===id); DB.clients[i]={...editingClient}; }
    else { id = editingClient.id = uid('cl'); DB.clients.push({...editingClient}); }
    save(); closeModal('#clientModal'); toast('Client enregistré', 'ok');

    if(editingClient._returnToDoc){            // revenu depuis l'éditeur de doc
        editing.clientId = id;
        fillClientSelect($('#doc-client'), id);
        updateSendDocBtn();
    } else { renderClients(); }
}
function deleteClient(){
    if(!editingClient.id) return;
    const used = DB.documents.some(d=>d.clientId===editingClient.id);
    if(used){ toast('Client utilisé par des documents : suppression impossible.', 'err'); return; }
    if(!confirm('Supprimer ce client ?')) return;
    DB.clients = DB.clients.filter(c=>c.id!==editingClient.id);
    save(); closeModal('#clientModal'); toast('Client supprimé'); renderClients();
}

/* ============================================================
   RÉGLAGES
   ============================================================ */
function fillSettings(){
    const s = DB.settings;
    $('#set-name').value=s.name; $('#set-owner').value=s.owner; $('#set-address').value=s.address;
    $('#set-siret').value=s.siret; $('#set-email').value=s.email; $('#set-phone').value=s.phone;
    $('#set-iban').value=s.iban||''; $('#set-paydays').value=s.paydays??30;
    $('#set-tva').value=s.tva; $('#set-payterms').value=s.payterms;
    $('#set-legal').value=s.legal; $('#set-validity').value=s.validity;
    $('#set-devprefix').value=s.devprefix; $('#set-facprefix').value=s.facprefix;
    $('#set-formurl').value=s.formurl||''; $('#set-satendpoint').value=s.satendpoint||'';
    $('#set-demformurl').value=s.demandeFormUrl||'';
    $('#set-appkey').value=s.appKey||'';
    $('#set-writekey').value=s.writeKey||'';
    $('#set-urssafperiod').value=s.urssafPeriod||'Mensuelle'; $('#set-urssafrate').value=s.urssafRate||'';
    $('#set-activitystart').value=s.activityStart||''; $('#set-acreuntil').value=s.acreUntil||'';
    renderLogoPreview(); updateNumPreview(); renderTrash();
    tariffDraft = structuredClone(s.tariffs); renderTariffs();
}
/* Grilles tarifaires : une colonne par application. Rien n'est gardé avant « Enregistrer les réglages ». */
let tariffDraft = [];
function renderTariffs(){
    const fixed = PRESTATIONS.filter(p=> !p.todo);
    $('#tariffTable').innerHTML = tariffDraft.length ? `
        <thead><tr><th>Prestation</th>${tariffDraft.map((a,i)=> `<th><input data-app="${i}" value="${esc(a.name)}" placeholder="Nom de l'application" aria-label="Nom de l'application"></th>`).join('')}</tr></thead>
        <tbody>${fixed.map(p=> `<tr><td>${esc(p.label)} <span class="muted small">€ HT${p.annual ? ' / an, dès la 2e année' : ''}</span></td>${tariffDraft.map((a,i)=>
            `<td><input type="number" min="0" step="0.01" data-app="${i}" data-price="${p.code}" value="${esc(a.prices[p.code] ?? '')}" placeholder="à chiffrer" aria-label="${esc(p.label + ', ' + a.name)}"></td>`).join('')}</tr>`).join('')}
            <tr><td></td>${tariffDraft.map((a,i)=> `<td><button class="btn btn-ghost-danger btn-sm" data-drop="${i}">Retirer</button></td>`).join('')}</tr></tbody>` : '';
    $$('#tariffTable input').forEach(x=> x.oninput = ()=>{ const a = tariffDraft[x.dataset.app]; if(x.dataset.price) a.prices[x.dataset.price] = x.value; else a.name = x.value; });
    $$('#tariffTable [data-drop]').forEach(b=> b.onclick = ()=>{ tariffDraft.splice(+b.dataset.drop,1); renderTariffs(); });
}
/* Fichier « tarifs » : { kind:'tarifs', tariffs:[{ name, prices:{…} }] }. Remplace les grilles, rien d'autre. */
function importTariffs(data){
    const list = cleanTariffs(data.tariffs), raw = Array.isArray(data.tariffs) ? data.tariffs : [];
    // chaque prix doit être là : un nombre positif, ou '' pour « à chiffrer » ; sinon rien n'est remplacé
    const bad = raw.flatMap(a=> PRESTATIONS.filter(p=> !p.todo).filter(p=>{
        const v = a?.prices?.[p.code]; return !(v === '' || (typeof v === 'number' && Number.isFinite(v) && v >= 0));
    }).map(p=> p.label + ' (' + (a?.name || 'sans nom') + ')'));
    if(!list.length || list.length !== raw.length || bad.length){
        toast('Fichier de tarifs refusé, rien n\'a changé.' + (bad.length ? ' À corriger : ' + bad.join(', ') + '.' : ''), 'err'); return;
    }
    if(!confirm('Remplacer vos grilles tarifaires par : ' + list.map(a=>a.name).join(', ') + ' ?\nVos devis, factures et autres réglages ne changent pas.')) return;
    list.forEach(a=>{ const old = DB.settings.tariffs.find(x=> x.name===a.name); if(old) a.id = old.id; });
    DB.settings.tariffs = list;
    save(); showView('settings'); toast('Grilles tarifaires importées', 'ok');
}
function renderLogoPreview(){
    const box = $('#logoPreview');
    if(DB.settings.logo){
        box.innerHTML = `<img src="${DB.settings.logo}" alt="logo">`;
        $('#logoRemove').hidden = false;
    }else{
        box.innerHTML = `<span class="muted small">Aucun logo</span>`;
        $('#logoRemove').hidden = true;
    }
}
function setLogo(file){
    if(file.size > 1024*1024){ toast('Image trop lourde (max 1 Mo).', 'err'); return; }
    const r = new FileReader();
    r.onload = async ()=>{
        DB.settings.logo = await trimLogo(r.result);
        DB.settings.logoTrimmed = true;
        save(); renderLogoPreview(); toast('Logo enregistré', 'ok');
    };
    r.readAsDataURL(file);
}
/* Recadre les marges transparentes/blanches d'un logo (dataURL → dataURL).
   Sans ça, un logo type « bannière » à grandes marges internes sort minuscule
   et décentré sur les PDF (max-height s'applique à l'image entière). */
function trimLogo(dataURL){
    return new Promise(resolve=>{
        const img = new Image();
        img.onload = ()=>{
            try{
                const cv = document.createElement('canvas');
                cv.width = img.width; cv.height = img.height;
                const cx = cv.getContext('2d');
                cx.drawImage(img, 0, 0);
                const {data} = cx.getImageData(0, 0, img.width, img.height);
                let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
                for(let y = 0; y < img.height; y++){
                    for(let x = 0; x < img.width; x++){
                        const i = (y * img.width + x) * 4;
                        if(data[i+3] > 8 && !(data[i] > 245 && data[i+1] > 245 && data[i+2] > 245)){
                            if(x < x0) x0 = x; if(x > x1) x1 = x;
                            if(y < y0) y0 = y; if(y > y1) y1 = y;
                        }
                    }
                }
                if(x1 < 0 || x1 - x0 < 10 || y1 - y0 < 10){ resolve(dataURL); return; }
                const pad = Math.round((y1 - y0) * 0.04);
                x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
                x1 = Math.min(img.width - 1, x1 + pad); y1 = Math.min(img.height - 1, y1 + pad);
                const out = document.createElement('canvas');
                out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
                out.getContext('2d').drawImage(cv, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
                resolve(out.toDataURL('image/png'));
            }catch(e){ resolve(dataURL); }
        };
        img.onerror = ()=> resolve(dataURL);
        img.src = dataURL;
    });
}
function removeLogo(){ DB.settings.logo=''; DB.settings.logoTrimmed=false; save(); renderLogoPreview(); toast('Logo retiré'); }
function updateNumPreview(){
    const y=new Date().getFullYear();
    $('#numPreview').textContent = `${$('#set-devprefix').value||'DEV'}-${y}-001  ·  ${$('#set-facprefix').value||'FAC'}-${y}-001`;
}
function saveSettings(){
    if(tariffDraft.some(a=> !a.name.trim() && Object.values(a.prices).some(v=> !blank(v)))){ toast('Donnez un nom à chaque application des grilles tarifaires.', 'err'); return; }
    const s = DB.settings;
    s.name=$('#set-name').value; s.owner=$('#set-owner').value; s.address=$('#set-address').value;
    s.siret=$('#set-siret').value; s.email=$('#set-email').value; s.phone=$('#set-phone').value;
    s.iban=$('#set-iban').value; s.paydays=Math.max(0,parseInt($('#set-paydays').value)||0);
    s.tva=$('#set-tva').value; s.payterms=$('#set-payterms').value;
    s.legal=$('#set-legal').value; s.validity=$('#set-validity').value;
    s.devprefix=$('#set-devprefix').value.trim()||'DEV'; s.facprefix=$('#set-facprefix').value.trim()||'FAC';
    s.formurl=$('#set-formurl').value.trim(); s.satendpoint=$('#set-satendpoint').value.trim();
    s.demandeFormUrl=$('#set-demformurl').value.trim();
    s.appKey=$('#set-appkey').value.trim();
    s.writeKey=$('#set-writekey').value.trim();
    s.urssafPeriod=$('#set-urssafperiod').value; s.urssafRate=$('#set-urssafrate').value.trim();
    s.activityStart=$('#set-activitystart').value; s.acreUntil=$('#set-acreuntil').value;
    s.tariffs=cleanTariffs(tariffDraft); tariffDraft=structuredClone(s.tariffs); renderTariffs();
    urssafState=null;               // la périodicité a pu changer : on réinitialise la vue URSSAF
    satCache=null; demCache=null;   // endpoint/clé ont pu changer : on rechargera avis & demandes
    save(); refreshBrand(); toast('Réglages enregistrés', 'ok');
}
function refreshBrand(){
    $('#sideCompany').textContent = DB.settings.name;
    $('#sideOwner').textContent   = DB.settings.owner;
}

/* ---------- Export / Import / Reset ---------- */
async function exportData(){
    DB.settings.lastExport = todayISO();
    save(true); // quiet : l'export doit aboutir même si le stockage est plein
    let attachments = [];
    try{ attachments = await ERPFiles.exportAll(); }
    catch(e){ if(!confirm('Les pièces jointes ne peuvent pas être lues (' + (e.message||e) + ').\nExporter quand même les données, sans les pièces ?')) return; }
    const blob = new Blob([JSON.stringify(attachments.length ? { ...DB, attachments } : DB, null, 2)],{type:'application/json'});
    if(blob.size > 20*1024*1024) toast('Sauvegarde volumineuse (' + ERPFiles.fmtSize(blob.size) + ') à cause des pièces jointes.', 'err');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `erp-conseil-sauvegarde-${todayISO()}.json`;
    a.click(); URL.revokeObjectURL(a.href);
    toast('Sauvegarde exportée', 'ok');
}
/* Fichier « ajout » : complète les données (un client, ses documents, leurs pièces)
   sans toucher aux réglages ni à l'existant. Un numéro déjà présent n'est jamais écrasé.
   { kind:'ajout', client:{name, aliases?, …}, documents:[{…, attachments:[{name,type,size,data}]}] } */
async function addDossier(data){
    const norm = s => String(s||'').normalize('NFD').replace(/[^A-Za-z0-9]/g,'').toLowerCase();
    const src = data.client || {}, docs = (Array.isArray(data.documents) ? data.documents : [])
        .filter(d=> d && d.number && Array.isArray(d.lines) && (d.type==='devis' || d.type==='facture'));
    if(!src.name || !docs.length){ toast('Fichier invalide.', 'err'); return; }
    const known = new Set(DB.documents.concat(DB.trash).map(d=>d.number));
    const todo = docs.filter(d=> !known.has(d.number)), skipped = docs.length - todo.length;
    if(!todo.length){ toast('Rien à ajouter : ' + docs.map(d=>d.number).join(', ') + ' déjà présent (documents ou corbeille).', 'err'); return; }
    if(!confirm('Ajouter ' + todo.map(d=>d.number).join(', ') + ' pour ' + src.name + ' ?\nVos données actuelles sont conservées.')) return;

    const names = [src.name, ...(src.aliases||[])].map(norm);
    const found = DB.clients.find(c=> names.includes(norm(c.name)));
    const clientId = found ? found.id : uid('cl');
    const atts = [], ready = todo.map(d=>{
        const id = uid('doc'), statuses = d.type==='facture' ? FACTURE_STATUS : DEVIS_STATUS;
        const metas = (d.attachments||[]).map(a=>{
            const att = { id:ERPFiles.newId(), name:String(a.name||'piece'), type:String(a.type||''), size:Number(a.size)||0 };
            atts.push({ ...att, docId:id, data:a.data });
            return att;
        });
        return { ...d, id, clientId, status: statuses.includes(d.status) ? d.status : 'brouillon', attachments:metas };
    });
    try{ await ERPFiles.importAll(atts); }   // les pièces d'abord : en cas d'échec, rien n'est ajouté
    catch(e){ toast('Pièces jointes refusées : ' + (e.message||e) + '. Rien n\'a été ajouté.', 'err'); return; }
    const fields = ['address','siret','contact','email','phone'];
    // contact, email et téléphone vont ensemble : jamais le mail d'une personne sous le nom d'une autre
    const person = ['contact','email','phone'], hasPerson = !!found && person.some(k=> (found[k]||'').trim());
    if(found) fields.forEach(k=>{ if(hasPerson && person.includes(k)) return; if(!(found[k]||'').trim() && src[k]) found[k] = String(src[k]); });   // complète, n'écrase pas
    else DB.clients.push({ id:clientId, name:String(src.name), ...Object.fromEntries(fields.map(k=>[k, String(src[k]||'')])) });
    DB.documents.push(...ready);
    save(); showView(ready[0].type==='facture' ? 'factures' : 'devis');
    toast(ready.map(d=>d.number).join(', ') + ' ajouté' + (atts.length ? ' avec ' + atts.length + ' pièce' + (atts.length>1?'s':'') + ' jointe' + (atts.length>1?'s':'') : '')
        + (skipped ? ' — ' + skipped + ' déjà présent, ignoré' : ''), 'ok');
}
function importData(file){
    const r = new FileReader();
    r.onload = () => {
        try{
            const data = JSON.parse(r.result);
            if(data && data.kind === 'ajout'){ addDossier(data); return; }
            if(data && data.kind === 'tarifs'){ importTariffs(data); return; }
            if(!data.settings || !Array.isArray(data.documents)) throw 0;
            if(!confirm('Remplacer toutes les données actuelles par cette sauvegarde ?')) return;
            const atts = Array.isArray(data.attachments) ? data.attachments : [];
            delete data.attachments;   // les fichiers vont dans IndexedDB, jamais dans localStorage
            // une sauvegarde d'avant les grilles tarifaires n'efface pas celles d'aujourd'hui
            const tariffs = cleanTariffs(Array.isArray(data.settings.tariffs) ? data.settings.tariffs : DB.settings.tariffs);
            DB = data;
            DB.settings = Object.assign({}, DEFAULTS.settings, DB.settings, { tariffs });
            DB.settings.counters = DB.settings.counters||{};
            DB.trash = DB.trash||[];
            save(); refreshBrand(); showView('dashboard');
            const ids = new Set((DB.documents||[]).concat(DB.trash||[]).map(d=>d.id));
            ERPFiles.keepOnly(ids).then(()=> ERPFiles.importAll(atts))
                .then(n=> toast('Sauvegarde importée' + (n ? ' (' + n + ' pièce' + (n>1?'s':'') + ' jointe' + (n>1?'s':'') + ')' : ''), 'ok'))
                .catch(e=> toast('Données importées, mais pièces jointes non restaurées : ' + (e.message||e), 'err'));
        }catch(e){ toast('Fichier invalide.', 'err'); }
    };
    r.readAsText(file);
}
function resetData(){
    if(!confirm('Tout réinitialiser ? Cette action est irréversible (pensez à exporter une sauvegarde avant).')) return;
    DB = structuredClone(DEFAULTS); save(); refreshBrand(); showView('dashboard'); toast('Données réinitialisées');
    ERPFiles.clear().catch(e=> console.warn('pièces jointes non effacées', e));
}

/* ============================================================
   MODALES
   ============================================================ */
function openModal(sel){ $(sel).classList.add('open'); }
function closeModal(sel){ $(sel).classList.remove('open'); }

/* ============================================================
   ÉVÉNEMENTS
   ============================================================ */
function bindNewButtons(){
    $$('[data-new]').forEach(b=> b.onclick = ()=> newDoc(b.dataset.new==='facture'?'facture':'devis'));
}
function init(){
    load(); refreshBrand();

    // migration : recadre une seule fois un logo enregistré avant l'auto-recadrage
    if(DB.settings.logo && !DB.settings.logoTrimmed){
        trimLogo(DB.settings.logo).then(t=>{ DB.settings.logo = t; DB.settings.logoTrimmed = true; save(); });
    }

    try{
    // navigation
    $$('.nav-item').forEach(b=> b.onclick = ()=> showView(b.dataset.view));
    $$('[data-view-link]').forEach(b=> b.onclick = ()=> showView(b.dataset.viewLink));
    $('#burger').onclick = ()=> $('#sidebar').classList.toggle('open');

    // boutons « nouveau »
    bindNewButtons();
    $('#newClientBtn').onclick = ()=> newClient(false);

    // recherches
    $('#devisSearch').oninput    = ()=> renderDocList('devis');
    $('#facturesSearch').oninput = ()=> renderDocList('facture');
    $('#clientsSearch').oninput  = ()=> renderClients();

    // éditeur doc
    $('#addLine').onclick   = ()=>{ editing.lines.push(blankLine()); renderLines(); };
    $('#addSection').onclick = ()=>{ editing.lines.push({designation:'',qty:0,unit:'',pu:0,section:true}); renderLines(); };
    $('#doc-pricing').onchange = e=> setPricing(e.target.value);
    $('#doc-forfait').oninput  = e=>{ editing.forfait = Math.max(0, Number(e.target.value)||0); updateTotals(); };
    $('#saveDoc').onclick   = saveDoc;
    $('#deleteDoc').onclick = deleteDoc;
    $('#duplicateDoc').onclick = duplicateDoc;
    $('#printDoc').onclick  = printDoc;
    $('#sendDocEmail').onclick = sendDocEmail;
    $('#convertDoc').onclick= convertToFacture;
    $('#addAttachment').onclick = ()=> $('#attFile').click();
    $('#attFile').onchange = e=>{ addAttachments([...e.target.files]); e.target.value=''; };
    $('#reviewLinkDoc').onclick = ()=> openReviewModal(editing.clientId, editing.number||'');
    $('#doc-client').onchange = e=>{ if(e.target.value==='__new'){ newClient(true);} else { editing.clientId=e.target.value; } updateSendDocBtn(); };
    $('#doc-deposit').oninput = ()=>{ editing.deposit = Math.max(0, Number($('#doc-deposit').value)||0); updateTotals(); };
    $('#doc-status').onchange = updatePaidVisibility;

    // éditeur client
    $('#saveClient').onclick   = saveClient;
    $('#deleteClient').onclick = deleteClient;
    $('#sendDemandeForm').onclick = sendDemandeFormEmail;
    $('#cl-email').oninput = updateSendDemandeBtn;

    // réglages
    $('#saveSettings').onclick = saveSettings;
    $('#set-devprefix').oninput = updateNumPreview;
    $('#set-facprefix').oninput = updateNumPreview;
    $('#logoBtn').onclick = ()=> $('#logoFile').click();
    $('#logoFile').onchange = e=>{ if(e.target.files[0]) setLogo(e.target.files[0]); e.target.value=''; };
    $('#logoRemove').onclick = removeLogo;

    // demandes d'intervention
    $('#demSendForm').onclick = openSendFormModal;
    $('#sf-send').onclick      = sendFormFromModal;
    $('#sf-copy').onclick      = copyFormLinkFromModal;
    $('#demRefresh').onclick  = ()=> renderDemandes(true);
    $('#demFormLink').onclick = ()=>{ const v=(DB.settings.demandeFormUrl||'').trim();
        if(!v){ toast("Renseignez le lien du formulaire dans Réglages.", 'err'); showView('settings'); return; }
        copyToClipboard(v); };
    $('#demConvert').onclick  = ()=> convertDemandeToDevis(currentDemande);
    $('#demMarkDone').onclick = markDemandeTraitee;
    $('#demToggleArchived').onclick = ()=>{ demShowArchived=!demShowArchived; renderDemList(demCache||[]); };

    // satisfaction
    $('#satRefresh').onclick  = ()=> renderSatisfaction(true);
    $('#satNewLink').onclick  = ()=> openReviewModal(DB.clients[0]?.id, '');
    $('#rv-client').onchange  = updateReviewUrl;
    $('#rv-mission').oninput  = updateReviewUrl;
    $('#rv-copy').onclick     = copyReviewLink;
    $('#rv-open').onclick     = ()=>{ const v=$('#rv-url').value; if(v) window.open(v,'_blank'); };

    // bilan
    $('#bilanYear').onchange = renderBilan;
    $('#exportCsv').onclick  = exportCsv;
    $('#exportData').onclick = exportData;
    $('#importData').onclick = ()=> $('#importFile').click();
    $('#importFile').onchange = e=>{ if(e.target.files[0]) importData(e.target.files[0]); e.target.value=''; };
    $('#resetData').onclick = resetData;
    $('#addTariff').onclick = ()=>{ tariffDraft.push({ id:uid('app'), name:'', prices:{} }); renderTariffs(); $(`#tariffTable th input[data-app="${tariffDraft.length-1}"]`).focus(); };
    $('#emptyTrash').onclick = emptyTrash;

    // fermeture modales (ferme la modale parente du bouton, quelle qu'elle soit)
    $$('[data-close]').forEach(b=> b.onclick = ()=> b.closest('.modal-overlay').classList.remove('open'));
    $$('.modal-overlay').forEach(o=> o.onclick = e=>{ if(e.target===o) o.classList.remove('open'); });
    document.addEventListener('keydown', e=>{ if(e.key==='Escape') $$('.modal-overlay').forEach(o=>o.classList.remove('open')); });
    }catch(e){ console.warn('init: un binding a échoué (élément absent, cache mélangé) —', e); }

    showView('dashboard');
}
document.addEventListener('DOMContentLoaded', init);
})();

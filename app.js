/* Turni Rifiuti – web app per i condomini
   Ideato e realizzato da Enrico Barina – © 2026 Enrico Barina */
(function () {
  'use strict';

  const CFG = window.TURNI_CONFIG || {};
  const DEMO = !CFG.API_URL || /[?&]demo=1/.test(location.search);
  const NATIVO = !!window.Android; // dentro l'app Android (.apk)
  const $app = document.getElementById('app');
  const VERSIONE = '2.0';
  const AUTORE = 'Enrico Barina';

  /* ---------------- stato e memoria locale ---------------- */
  const mem = {
    get(k) { try { return JSON.parse(localStorage.getItem('turni.' + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('turni.' + k, JSON.stringify(v)); } catch (e) {} },
    del(k) { try { localStorage.removeItem('turni.' + k); } catch (e) {} }
  };
  const S = {
    pin: mem.get('pin') || (DEMO ? 'demo' : ''),
    me: mem.get('me') || '',
    dati: mem.get('cache') || null,
    tab: 'home',
    soloMiei: false,
    passati: false,
    busy: false,
    sheet: null,
    installEvt: null,
    notif: mem.get('notif') || (window.Android ? 'on' : 'off'),
    letto: mem.get('letto') || 0,
    ruolo: mem.get('ruolo') || '',   // 'persona' (PIN personale), 'admin', 'condominio' (PIN comune)
    aggiornato: mem.get('aggiornato') || 0,
    errAgg: '',
    tutti: mem.get('tutti') || 'on',
    adminPin: mem.get('adminPin') || '',
    bozza: { titolo: '', testo: '' }
  };

  /* ---------------- utilità ---------------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toD = iso => { const p = iso.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const GG = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
  const GGL = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
  const MM = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const dataLunga = iso => { const d = toD(iso); return GGL[d.getDay()] + ' ' + d.getDate() + ' ' + MM[d.getMonth()]; };
  const dataBreve = iso => { const d = toD(iso); return GG[d.getDay()] + ' ' + d.getDate() + '/' + (d.getMonth() + 1); };
  const giorniTra = (a, b) => Math.round((toD(b) - toD(a)) / 86400000);
  // I bidoni si espongono la sera prima del giorno di raccolta: le scritte parlano di quella sera.
  function quando(iso) {
    const n = giorniTra(S.dati.oggi, iso) - 1; // giorni che mancano alla sera di esposizione
    if (n === 0) return 'Stasera';
    if (n === 1) return 'Domani sera';
    if (n === -1) return 'Raccolta di oggi';
    if (n < -1) return 'Passato';
    if (n < 7) { const d = toD(iso); d.setDate(d.getDate() - 1); const g = GGL[d.getDay()]; return g.charAt(0).toUpperCase() + g.slice(1) + ' sera'; }
    return 'Tra ' + n + ' giorni';
  }
  const maiusc = s => s.charAt(0).toUpperCase() + s.slice(1);
  // "Stasera", "Domani sera" oppure "giovedì 17 dicembre, sera"
  function serata(iso) {
    const n = giorniTra(S.dati.oggi, iso) - 1;
    if (n === 0) return 'Stasera';
    if (n === 1) return 'Domani sera';
    const d = toD(iso); d.setDate(d.getDate() - 1);
    return maiusc(GGL[d.getDay()]) + ' ' + d.getDate() + ' ' + MM[d.getMonth()] + ', sera';
  }
  const daEsporre = iso => giorniTra(S.dati.oggi, iso) <= 1; // stasera o già passata la sera di esposizione
  const iniziali = n => n.split(/[\s-]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase();
  function classeTipo(t) {
    if (/UMIDO/.test(t)) return 'UMIDO';
    if (/SECCO/.test(t)) return 'SECCO';
    if (/CARTA/.test(t)) return 'CARTA';
    if (/PLASTICA/.test(t)) return 'PLASTICA';
    if (/VETRO|LATTINE/.test(t)) return 'VETRO';
    return 'ALTRO';
  }
  const etichetta = t => { const x = t.toLowerCase().replace('vetro lattine', 'vetro e lattine'); return x.charAt(0).toUpperCase() + x.slice(1); };
  const chips = tipi => '<div class="chips">' + tipi.map(t => `<span class="chip c-${classeTipo(t)}">${esc(etichetta(t))}</span>`).join('') + '</div>';

  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2800);
  }

  /* ---------------- comunicazione col foglio ---------------- */
  // Ogni richiesta ha un tempo massimo: dopo la sospensione del telefono una connessione
  // può restare "appesa" senza dare né risposta né errore.
  async function conTempoMassimo(url, opz, secondi) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), secondi * 1000);
    try {
      const r = await fetch(url, Object.assign({ signal: ctrl.signal, cache: 'no-store' }, opz || {}));
      return await r.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('il motore non ha risposto in tempo');
      throw e;
    } finally { clearTimeout(t); }
  }
  async function carica(pin) {
    if (DEMO) return demo.dati();
    const j = await conTempoMassimo(CFG.API_URL + '?pin=' + encodeURIComponent(pin) + '&t=' + Date.now(), null, 20);
    if (!j.ok) throw new Error(j.errore || 'Errore');
    return j;
  }
  async function invia(body) {
    if (DEMO) return demo.azione(body);
    // text/plain evita la richiesta preliminare CORS, non supportata da Apps Script
    const j = await conTempoMassimo(CFG.API_URL, { method: 'POST', body: JSON.stringify(Object.assign({ pin: S.pin, nome: S.me }, body)) }, 40);
    if (!j.ok) throw new Error(j.errore || 'Errore');
    return j;
  }
  // Chi sta usando l'app, secondo il PIN inserito (lo stabilisce il motore)
  function applicaIdentita(d) {
    const io = (d && d.io) || { tipo: 'condominio' };
    S.ruolo = io.tipo; mem.set('ruolo', S.ruolo);
    if (io.tipo === 'persona' && S.me !== io.nome) { S.me = io.nome; mem.set('me', S.me); }
    if (io.tipo === 'admin' && S.adminPin !== S.pin) { S.adminPin = S.pin; mem.set('adminPin', S.pin); }
    if (io.tipo !== 'admin' && S.adminPin && S.adminPin === S.pin) { S.adminPin = ''; mem.del('adminPin'); }
  }
  // La data di oggi la decide il telefono, non il server né i dati salvati
  const due = x => String(x).padStart(2, '0');
  const oggiLocale = () => { const d = new Date(); return d.getFullYear() + '-' + due(d.getMonth() + 1) + '-' + due(d.getDate()); };
  async function aggiorna(silenzioso) {
    try {
      const d = await carica(S.pin);
      S.errAgg = ''; S.aggiornato = Date.now(); mem.set('aggiornato', S.aggiornato);
      const primo = !S.dati;
      if (d.notifiche && d.notifiche.appId) notifiche.prepara(d.notifiche.appId);
      if (!primo && nuoviAvvisi(d).length > nuoviAvvisi(S.dati || d).length) toast('📣 Nuovo avviso');
      S.dati = d; mem.set('cache', d); applicaIdentita(d);
      if (!S.letto && primo && (d.avvisi || []).length && !mem.get('letto')) {
        // prima apertura: gli avvisi più vecchi di 7 giorni contano come già letti
        const lim = Date.now() - 7 * 86400000;
        S.letto = Math.max(0, ...d.avvisi.filter(a => a.id < lim).map(a => a.id)); mem.set('letto', S.letto);
      }
      promemoria(); configuraNativo();
      S.inCorso = false; render(); return true;
    } catch (e) {
      if (/PIN/.test(e.message)) { esci(); toast(e.message); return false; }
      S.errAgg = !navigator.onLine ? 'telefono offline' : /tempo/.test(e.message || '') ? e.message : /fetch|network|json|token/i.test(e.message || '') ? 'il motore su Google non risponde' : (e.message || 'errore di connessione');
      if (!silenzioso) toast(navigator.onLine ? 'Impossibile aggiornare: ' + e.message : 'Sei offline: dati salvati');
    }
    render();
    return false;
  }
  // Aggiornamento automatico: all'apertura il telefono appena risvegliato spesso non ha ancora la rete,
  // quindi se il tentativo fallisce si riprova da soli con attese crescenti.
  const ATTESE = [2, 4, 8, 15, 30, 60, 120];
  let tentativo = 0, timerAgg = null;
  let inVolo = false;
  async function aggiornaAuto() {
    if (!S.pin || !S.dati || DEMO || inVolo) return;
    clearTimeout(timerAgg); timerAgg = null;
    S.inCorso = true; inVolo = true; render();
    let ok = false;
    try { ok = await aggiorna(true); } finally { inVolo = false; }
    if (ok) { tentativo = 0; return; }
    if (tentativo < ATTESE.length) { timerAgg = setTimeout(aggiornaAuto, ATTESE[tentativo++] * 1000); }
    else { S.inCorso = false; render(); }
  }
  async function esegui(body, ok) {
    if (S.busy) return;
    S.busy = true; render();
    let riuscito = false;
    try {
      const d = await invia(body);
      S.dati = d; mem.set('cache', d); applicaIdentita(d);
      promemoria(); configuraNativo();
      toast(ok); riuscito = true;
    } catch (e) {
      toast(e.message);
    }
    S.busy = false; if (riuscito) S.sheet = null; render();
  }

  /* ---------------- calcoli sui dati ---------------- */
  // Raccolte la cui esposizione deve ancora avvenire (stasera o dopo)
  const futuri = () => S.dati.calendario.filter(c => c.data > S.dati.oggi);
  const mioProssimo = () => futuri().find(c => c.assegnato === S.me && !c.fattoDa);
  const scambiAperti = () => S.dati.scambi.filter(s => s.stato === 'aperto').sort((a, b) => a.data < b.data ? -1 : 1);

  /* ---------------- viste ---------------- */
  function header() {
    return `<header class="top">
      <div class="brand"><img src="img/logo.svg" alt="LEAF"><small>Turni rifiuti${DEMO ? '<span class="demo-tag">DEMO</span>' : ''}</small></div>
      <div class="sp"></div>
      <button class="avatar" data-a="profilo" aria-label="Profilo">${esc(iniziali(S.me || '?'))}</button>
    </header>`;
  }

  function nav() {
    const n = scambiAperti().filter(s => s.richiedente !== S.me).length;
    const ic = {
      home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
      cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
      cla: '<path d="M6 21V11M12 21V5M18 21v-7"/>',
      sca: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>'
    };
    const b = (id, label, k, extra) => `<button class="${S.tab === id ? 'on' : ''}" data-tab="${id}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ic[k]}</svg>${label}${extra || ''}</button>`;
    return `<nav>${b('home', 'Home', 'home')}${b('cal', 'Calendario', 'cal')}${b('cla', 'Classifica', 'cla')}${b('sca', 'Scambi', 'sca', n ? `<span class="dot">${n}</span>` : '')}</nav>`;
  }

  function vistaHome() {
    const f = futuri();
    const mio = mioProssimo();
    const prox = f[0];
    let h = `<h2>Ciao ${esc(S.me)}</h2>`;
    // Avviso se i dati mostrati non sono aggiornati (connessione o motore non raggiungibile)
    const vecchio = !DEMO && (S.errAgg || !S.aggiornato || Date.now() - S.aggiornato > 3 * 3600000);
    if (vecchio) {
      const quandoAgg = S.aggiornato ? (() => { const d = new Date(S.aggiornato); return d.getDate() + '/' + (d.getMonth() + 1) + ' alle ' + due(d.getHours()) + ':' + due(d.getMinutes()); })() : 'mai';
      if (S.inCorso) h += `<div class="card stale" style="border-left-color:#e7b766;background:#fff8ea"><b>⟳ Aggiornamento in corso…</b>
        <div class="muted">Ultimo aggiornamento: ${esc(quandoAgg)}. Attendo la connessione.</div></div>`;
      else h += `<div class="card stale"><b>⚠️ Dati non aggiornati</b>
        <div class="muted">Ultimo aggiornamento: ${esc(quandoAgg)}${S.errAgg ? ' · ' + esc(S.errAgg) : ''}. Turni e scambi potrebbero non essere quelli di adesso.</div>
        <div class="actions"><button class="btn light" data-a="ricarica">Riprova</button></div></div>`;
    }
    nuoviAvvisi(S.dati).forEach(a => { h += cartaAvviso(a, true); });

    if (mio) {
      const n = giorniTra(S.dati.oggi, mio.data) - 1;
      h += `<div class="card hero">
        <div class="muted">Il tuo prossimo turno: esponi</div>
        <div class="big-date">${esc(serata(mio.data))}</div>
        <div class="muted">per la raccolta di ${esc(dataLunga(mio.data))}</div>
        ${n > 1 ? `<span class="when" style="margin-top:8px">Tra ${n} giorni</span>` : ''}
        ${chips(mio.tipi)}
        <div class="actions">
          ${daEsporre(mio.data) ? `<button class="btn" data-a="fatto" data-d="${mio.data}" ${S.busy ? 'disabled' : ''}>✅ Fatto, ho esposto</button>` : ''}
          ${mio.scambioAperto ? '<span class="badge">Scambio richiesto</span>' :
            (!mio.inviato ? `<button class="btn light" data-a="chiedi" data-d="${mio.data}">⇄ Chiedi scambio</button>` : '')}
        </div>
      </div>`;
    } else {
      h += `<div class="card"><b>Nessun turno in programma per te</b><div class="muted">Il calendario arriva fino al ${esc(dataBreve(S.dati.calendario[S.dati.calendario.length - 1].data))}.</div></div>`;
    }

    if (prox && (!mio || prox.data !== mio.data)) {
      h += `<h2>Prossima esposizione</h2><div class="card">
        <span class="when ${daEsporre(prox.data) ? 'urgent' : ''}">${quando(prox.data)}</span>
        <div class="muted" style="margin-top:10px">Raccolta di</div>
        <div class="big-date" style="font-size:22px;margin-top:0">${esc(maiusc(dataLunga(prox.data)))}</div>
        ${chips(prox.tipi)}
        <div class="who">Di turno: <b>${esc(prox.assegnato || '—')}</b></div>
        ${prox.fattoDa ? `<div class="actions"><span class="badge ok">✅ Esposto da ${esc(prox.fattoDa)}</span></div>` :
          (daEsporre(prox.data) ? `<div class="actions"><button class="btn light" data-a="fatto" data-d="${prox.data}" ${S.busy ? 'disabled' : ''}>L'ho esposto io al suo posto</button></div>` : '')}
      </div>`;
    }

    const altri = scambiAperti().filter(s => s.richiedente !== S.me);
    if (altri.length) {
      h += `<div class="card mine" data-tab="sca" style="cursor:pointer"><b>⇄ ${altri.length} ${altri.length === 1 ? 'richiesta' : 'richieste'} di scambio</b>
        <div class="muted">Qualcuno cerca un sostituto. Tocca per vedere.</div></div>`;
    }

    const prossimi = f.filter(c => c !== prox).slice(0, 6);
    if (prossimi.length) h += '<h2>Raccolte in arrivo</h2>' + lista(prossimi) + '<p class="hint">Le date sono quelle di raccolta: si espone la sera prima.</p>';

    const vecchi = (S.dati.avvisi || []).filter(a => a.id <= S.letto).slice(0, 3);
    if (vecchi.length) h += '<h2>Bacheca avvisi</h2>' + vecchi.map(a => cartaAvviso(a, false)).join('');

    if (!standalone() && !mem.get('noInstall')) {
      h += `<div class="card" style="margin-top:14px"><b>📲 Installa l'app sul telefono</b>
        <div class="muted" style="margin-top:4px">${istruzioniInstall()}</div>
        <div class="actions">${S.installEvt ? '<button class="btn" data-a="installa">Installa</button>' : ''}<button class="btn light" data-a="noInstall">Non ora</button></div></div>`;
    }
    return h;
  }

  const nuoviAvvisi = d => ((d && d.avvisi) || []).filter(a => a.id > S.letto);
  function cartaAvviso(a, nuovo) {
    return `<div class="card avviso ${nuovo ? 'nuovo' : ''}">
      <div class="av-top"><span class="av-ico">📣</span><b>${esc(a.titolo)}</b>${nuovo ? '<span class="badge">Nuovo</span>' : ''}</div>
      <div class="av-testo">${esc(a.testo).replace(/\n/g, '<br>')}</div>
      ${a.data ? `<div class="av-firma">${esc(dataBreve(a.data.slice(0, 10)))} ${esc(a.data.slice(11, 16))}</div>` : ''}
      ${nuovo ? `<div class="actions"><button class="btn light" data-a="letto" data-id="${a.id}">Ok, letto</button></div>` : ''}
    </div>`;
  }
  function firma() {
    return `<footer class="firma"><img src="img/mark.svg" alt=""><div>Turni Rifiuti · ideato e realizzato da <b>${AUTORE}</b></div><small>versione ${VERSIONE} · © 2026 ${AUTORE}</small></footer>`;
  }

  function riga(c) {
    const oggi = S.dati.oggi;
    const prossima = (futuri()[0] || {}).data;
    const cls = [c.data <= oggi ? 'past' : '', c.data === prossima ? 'today' : '', c.assegnato === S.me && c.data > oggi ? 'mine' : ''].join(' ');
    const d = toD(c.data);
    const stato = c.fattoDa ? '✅' : c.scambioAperto ? '⇄' : c.data < oggi ? (c.inviato ? '✓' : '') : '';
    const chi = c.fattoDa && c.fattoDa !== c.assegnato ? `${esc(c.fattoDa)} <span class="muted">(al posto di ${esc(c.assegnato)})</span>` : esc(c.assegnato || '—');
    return `<div class="row ${cls}"><div class="dbox"><b>${d.getDate()}</b><span>${GG[d.getDay()]}</span></div>
      <div class="rmain">${chips(c.tipi)}<div class="rname">${c.assegnato === S.me ? '<b>Tu</b>' : chi}</div></div>
      <div class="rstat">${stato}</div></div>`;
  }
  const lista = arr => '<div class="list">' + arr.map(riga).join('') + '</div>';

  function vistaCalendario() {
    let arr = S.dati.calendario.slice();
    const inizioMese = S.dati.oggi.slice(0, 8) + '01';
    if (!S.passati) arr = arr.filter(c => c.data >= inizioMese);
    if (S.soloMiei) arr = arr.filter(c => c.assegnato === S.me || c.fattoDa === S.me);
    let h = `<div class="toolbar">
      <button class="pill ${S.soloMiei ? 'on' : ''}" data-a="soloMiei">Solo i miei turni</button>
      <button class="pill ${S.passati ? 'on' : ''}" data-a="passati">Mostra i mesi passati</button></div>`;
    if (!arr.length) return h + '<div class="empty">Nessun ritiro da mostrare</div>';
    const gruppi = {};
    arr.forEach(c => { (gruppi[c.data.slice(0, 7)] = gruppi[c.data.slice(0, 7)] || []).push(c); });
    Object.keys(gruppi).forEach(k => {
      const [y, m] = k.split('-').map(Number);
      h += `<h2>${MM[m - 1]} ${y}</h2>` + lista(gruppi[k]);
    });
    h += '<p class="hint">Date di raccolta: si espone la sera prima. In evidenza la prossima esposizione.<br>✅ esposto e confermato · ✓ messaggio inviato · ⇄ scambio richiesto</p>';
    return h;
  }

  function vistaClassifica() {
    const cl = S.dati.classifica;
    const max = Math.max(1, ...cl.map(c => c.turni));
    const tot = cl.reduce((a, c) => a + c.turni, 0);
    const attivi = cl.filter(c => c.attivo);
    const media = attivi.length ? (attivi.reduce((a, c) => a + c.turni, 0) / attivi.length) : 0;
    const io = cl.find(c => c.nome === S.me);
    const tp = c => c.tipi || {};
    let h = `<h2 style="margin-top:4px">Classifica ${esc(S.dati.anno || S.dati.oggi.slice(0, 4))}</h2><div class="stats">
      <div class="stat"><b>${tot}</b><span>esposizioni</span></div>
      <div class="stat"><b>${attivi.length}</b><span>turnisti</span></div>
      <div class="stat"><b>${io ? io.turni : 0}</b><span>i tuoi turni</span></div></div>`;
    h += '<div class="list">' + cl.map((c, i) => `<div class="rank ${c.nome === S.me ? 'me' : ''} ${c.attivo ? '' : 'off'}">
      <div class="pos">${i + 1}</div>
      <div class="nm"><div>${esc(c.nome)}${c.attivo ? '' : ' <span class="muted">(uscito)</span>'}</div>
        <div class="bar"><i style="width:${Math.round(c.turni / max * 100)}%"></i></div>
        ${c.tipi ? `<div class="mix"><span class="c-PLASTICA">${tp(c).pesante || 0} ${(tp(c).pesante || 0) === 1 ? 'pesante' : 'pesanti'}</span><span class="c-CARTA">${tp(c).carta || 0} carta</span><span class="c-UMIDO">${tp(c).umido || 0} umido</span></div>` : ''}
        <div class="muted" style="font-size:12px;margin-top:3px">${c.prossimo ? 'prossimo: ' + esc(dataBreve(c.prossimo)) : (c.ultimo ? 'ultimo: ' + esc(dataBreve(c.ultimo)) : '')}</div></div>
      <div class="n">${c.turni}</div></div>`).join('') + '</div>';
    h += `<p class="hint">Conta i turni svolti dal 1° gennaio, sostituzioni comprese. Media per turnista: ${media.toFixed(1).replace('.', ',')}.
      ${S.dati.turnazione && /equa/.test(S.dati.turnazione) ? `<br>Turnazione ${esc(S.dati.turnazione)}: a ogni raccolta tocca a chi ha fatto meno turni di quel tipo (pesanti = umido + vetro, lattine e plastica), così il lavoro più faticoso è diviso in modo uguale.` : ''}</p>`;
    return h;
  }

  function vistaScambi() {
    const aperti = scambiAperti();
    const chiusi = S.dati.scambi.filter(s => s.stato !== 'aperto').slice(-8).reverse();
    const cal = {}; S.dati.calendario.forEach(c => { cal[c.data] = c; });
    let h = `<div class="card"><b>Come funziona</b><div class="muted" style="margin-top:4px">
      Se non puoi fare un tuo turno, chiedi uno scambio dalla Home. Chi lo prende fa il tuo turno e tu fai il suo prossimo turno.</div></div>`;
    h += '<h2>Richieste aperte</h2>';
    if (!aperti.length) h += '<div class="empty">Nessuna richiesta aperta 👌</div>';
    aperti.forEach(s => {
      const c = cal[s.data] || { tipi: [] };
      const mia = s.richiedente === S.me;
      h += `<div class="card ${mia ? '' : 'mine'}">
        <span class="when">${quando(s.data)}</span>
        <div class="big-date" style="font-size:21px;margin-top:8px">${esc(maiusc(dataLunga(s.data)))}</div>
        ${chips(c.tipi)}
        <div class="who">${mia ? 'La tua richiesta' : `<b>${esc(s.richiedente)}</b> cerca un sostituto`}</div>
        <div class="actions">${mia
          ? `<button class="btn light" data-a="annulla" data-id="${esc(s.id)}" ${S.busy ? 'disabled' : ''}>Annulla richiesta</button>`
          : `<button class="btn warn" data-a="accetta" data-id="${esc(s.id)}" ${S.busy ? 'disabled' : ''}>Prendo io questo turno</button>`}</div>
      </div>`;
    });
    if (chiusi.length) {
      h += '<h2>Ultimi scambi</h2><div class="list">' + chiusi.map(s => `<div class="row"><div class="rmain">
        <div class="rname"><b>${esc(dataBreve(s.data))}</b> · ${esc(s.richiedente)} ${s.stato === 'accettato' ? '→ ' + esc(s.accettatoDa) : ''}</div>
        <div class="muted" style="font-size:13px">${s.stato === 'accettato' ? (s.dataRestituita ? 'restituito il ' + esc(dataBreve(s.dataRestituita)) : 'accettato') : 'annullato'}</div>
      </div></div>`).join('') + '</div>';
    }
    return h;
  }

  /* ---------------- fogli modali ---------------- */
  function sheetHtml() {
    if (S.sheet === 'profilo') {
      const appId = S.dati && S.dati.notifiche && S.dati.notifiche.appId;
      return `<div class="sheet-bg" data-a="chiudi"><div class="sheet" data-stop>
        <div class="grab"></div>
        <h2 style="margin-top:0">Il tuo profilo</h2>
        <div class="card"><div class="muted">${S.ruolo === 'admin' ? 'Amministratore · stai operando come' : 'Sei'}</div><div style="font-size:20px;font-weight:800">${esc(S.me)}</div>
          ${S.ruolo === 'persona' ? '<div class="muted" style="margin-top:6px;font-size:13.5px">Sei entrato con il tuo PIN personale.</div>'
            : `<div class="actions"><button class="btn light" data-a="cambiaNome">${S.ruolo === 'admin' ? 'Opera per un altro condomino' : 'Cambia nome'}</button></div>`}</div>
        <h2>Notifiche</h2>
        <div class="card">${NATIVO ? (S.notif === 'on'
            ? `<div>🔔 Attivi: alle ${ora()} della sera prima ${S.tutti === 'on' ? 'di ogni raccolta il telefono ti dice cosa si espone e di chi è il turno' : 'di ogni tuo turno il telefono ti avvisa'}, anche ad app chiusa.</div>
               <label class="spunta"><input type="checkbox" data-a="tutti" ${S.tutti === 'on' ? 'checked' : ''}> Avvisami per ogni raccolta, anche quando non tocca a me</label>
               <div class="actions"><button class="btn light" data-a="provaNotifica">Prova notifica</button><button class="btn light" data-a="spegniNotifiche">Disattiva</button></div>`
            : `<div>Ricevi un avviso sul telefono la sera prima della raccolta.</div><div class="actions"><button class="btn" data-a="notifiche">Attiva promemoria</button></div>`)
          : !appId ? '<div class="muted">Le notifiche sul telefono non sono ancora state attivate dall\'amministratore. Continuerai a ricevere i messaggi del bot Telegram.</div>'
          : `<div>${S.notif === 'on' ? '🔔 Attive: riceverai un avviso quando tocca a te e quando qualcuno chiede uno scambio.' : 'Ricevi un avviso sul telefono quando tocca a te.'}</div>
            ${isIOS() && !standalone() ? '<div class="muted" style="margin-top:6px">Su iPhone le notifiche funzionano solo dopo aver aggiunto l\'app alla schermata Home.</div>' : ''}
            <div class="actions"><button class="btn" data-a="notifiche">${S.notif === 'on' ? 'Riattiva / aggiorna' : 'Attiva notifiche'}</button></div>`}</div>
        ${S.ruolo === 'persona' && !S.adminPin ? '' : `<h2>Amministratore</h2>
        <div class="card">${S.adminPin
          ? `<div>Puoi inviare avvisi a tutti i condomini che hanno l'app.</div><div class="actions"><button class="btn" data-a="admin">📣 Scrivi un avviso</button></div>`
          : `<div class="muted">Riservato a chi gestisce il programma: serve il PIN amministratore.</div><div class="actions"><button class="btn light" data-a="admin">Accedi come amministratore</button></div>`}</div>`}
        <h2>App</h2>
        <div class="card"><div class="muted">${standalone() ? 'App installata ✔' : istruzioniInstall()}</div>
          <div class="actions">${S.installEvt ? '<button class="btn" data-a="installa">Installa</button>' : ''}
          <button class="btn light" data-a="ricarica">Aggiorna dati</button>
          <button class="btn light" data-a="esci">Esci</button></div></div>
        <h2>Informazioni</h2>
        <div class="card about"><img src="img/mark.svg" alt="">
          <div><b>Turni Rifiuti</b> è un programma ideato e realizzato da <b>${AUTORE}</b> per i condomini del Leaf.
          <div class="muted" style="margin-top:6px">Versione ${VERSIONE} · © 2026 ${AUTORE}. Tutti i diritti riservati.</div></div></div>
      </div></div>`;
    }
    if (S.sheet === 'admin') {
      const attivi = S.dati.avvisi || [];
      if (!S.adminPin) {
        return `<div class="sheet-bg" data-a="chiudi"><div class="sheet" data-stop><div class="grab"></div>
          <h2 style="margin-top:0">Area amministratore</h2>
          <div class="card"><p class="muted" style="margin-top:0">Inserisci il PIN amministratore (6 cifre). Lo trovi nel registro di setup() dell'Apps Script.</p>
          <input class="campo" id="adminPin" inputmode="numeric" maxlength="8" placeholder="PIN amministratore">
          <div class="actions"><button class="btn" data-a="entraAdmin" ${S.busy ? 'disabled' : ''}>Accedi</button><button class="btn light" data-a="chiudi">Annulla</button></div></div></div></div>`;
      }
      return `<div class="sheet-bg" data-a="chiudi"><div class="sheet" data-stop><div class="grab"></div>
        <h2 style="margin-top:0">Avviso a tutti</h2>
        <div class="card">
          <input class="campo" id="avTitolo" maxlength="60" placeholder="Titolo (es. Raccolta spostata)" value="${esc(S.bozza.titolo)}">
          <textarea class="campo" id="avTesto" rows="5" maxlength="1000" placeholder="Testo dell'avviso">${esc(S.bozza.testo)}</textarea>
          <div class="muted" style="font-size:13.5px">Arriva come notifica a chi ha l'app Android (entro circa 15 minuti) e compare in Home per tutti.</div>
          <div class="actions"><button class="btn warn" data-a="inviaAvviso" ${S.busy ? 'disabled' : ''}>📣 Invia a tutti</button><button class="btn light" data-a="chiudi">Chiudi</button></div>
        </div>
        ${attivi.length ? '<h2>Avvisi pubblicati</h2><div class="list">' + attivi.map(a => `<div class="row"><div class="rmain">
          <div class="rname"><b>${esc(a.titolo)}</b> <span class="muted">· ${esc(a.data)}</span></div>
          <div class="muted" style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.testo)}</div></div>
          <button class="btn light" style="padding:8px 12px;font-size:13.5px" data-a="ritiraAvviso" data-id="${a.id}" ${S.busy ? 'disabled' : ''}>Ritira</button></div>`).join('') + '</div>' : ''}
        <div class="actions"><button class="btn light" data-a="esciAdmin">Esci dall'area amministratore</button></div>
      </div></div>`;
    }
    if (S.sheet && S.sheet.tipo === 'chiedi') {
      const c = S.dati.calendario.find(x => x.data === S.sheet.data);
      return `<div class="sheet-bg" data-a="chiudi"><div class="sheet" data-stop><div class="grab"></div>
        <h2 style="margin-top:0">Chiedi uno scambio</h2>
        <div class="card"><div class="big-date" style="font-size:22px">${esc(maiusc(dataLunga(c.data)))}</div>${chips(c.tipi)}
        <p class="muted">Tutti vedranno la richiesta. Chi la accetta fa questo turno e tu farai il suo prossimo turno. Finché nessuno accetta, il turno resta tuo.</p>
        <div class="actions"><button class="btn warn" data-a="confermaChiedi" data-d="${c.data}" ${S.busy ? 'disabled' : ''}>Pubblica richiesta</button>
        <button class="btn light" data-a="chiudi">Annulla</button></div></div></div></div>`;
    }
    return '';
  }

  /* ---------------- onboarding ---------------- */
  const credito = () => '<div class="credit">Programma realizzato da <b>Enrico Barina</b></div>';
  function vistaAccesso() {
    return `<div class="login">
      <img class="logo-big" src="img/logo.svg" alt="LEAF">
      <div class="tag">Turni rifiuti · ${esc(CFG.NOME_CONDOMINIO || 'Condominio')}</div>
      <div class="sp"></div>
      <div class="panel">
        <p>Inserisci il tuo PIN personale, quello che ti è stato mandato in privato.</p>
        <input class="pin" id="pin" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="••••">
        <div class="err" id="err"></div>
        <button class="btn block" data-a="entra" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Verifico…' : 'Entra'}</button>
        ${credito()}
      </div></div>`;
  }
  function vistaNome() {
    return `<div class="center">
      <div class="mini-brand"><img src="img/logo.svg" alt="LEAF"></div>
      ${S.ruolo === 'admin' ? '<h1>Per chi vuoi operare?</h1><div class="muted">Sei entrato come amministratore: scegli il condomino. Potrai cambiarlo dal profilo.</div>'
        : '<h1>Chi sei?</h1><div class="muted">Scegli il tuo nome nell\'elenco dei turni. Potrai cambiarlo dal profilo.</div>'}
      <div class="names">${S.dati.condomini.map(c => `<button data-a="scegli" data-n="${esc(c.nome)}">${esc(c.nome)}${c.palazzina ? `<small>Edificio ${esc(c.palazzina)}</small>` : ''}</button>`).join('')}</div>
      ${credito()}</div>`;
  }

  /* ---------------- render ---------------- */
  function render() {
    if (S.dati && !DEMO) S.dati.oggi = oggiLocale();
    if (!S.pin || !S.dati) { $app.innerHTML = S.pin && !S.dati ? '<div class="spin"></div>' : vistaAccesso(); return; }
    if (!S.me || !S.dati.condomini.some(c => c.nome === S.me)) { $app.innerHTML = vistaNome(); return; }
    const v = { home: vistaHome, cal: vistaCalendario, cla: vistaClassifica, sca: vistaScambi }[S.tab]();
    $app.innerHTML = header() + '<main>' + v + firma() + '</main>' + nav() + sheetHtml();
  }

  /* ---------------- eventi ---------------- */
  document.addEventListener('click', async e => {
    const stop = e.target.closest('[data-stop]');
    const el = e.target.closest('[data-a],[data-tab]');
    if (!el || (stop && !stop.contains(el))) return;
    if (el.classList.contains('sheet-bg') && e.target !== el) return;
    if (el.dataset.tab) { S.tab = el.dataset.tab; window.scrollTo(0, 0); return render(); }
    const a = el.dataset.a, d = el.dataset.d;
    switch (a) {
      case 'entra': return entra();
      case 'scegli':
        S.me = el.dataset.n; mem.set('me', S.me); notifiche.tag();
        if (NATIVO && S.notif === 'on') { window.Android.chiediPermessoNotifiche(); promemoria(); }
        return render();
      case 'tutti': S.tutti = S.tutti === 'on' ? 'off' : 'on'; mem.set('tutti', S.tutti); promemoria(); toast(S.tutti === 'on' ? 'Ti avviseremo per ogni raccolta' : 'Ti avviseremo solo per i tuoi turni'); return render();
      case 'provaNotifica': if (NATIVO) window.Android.provaNotifica(); return;
      case 'spegniNotifiche': S.notif = 'off'; mem.set('notif', 'off'); promemoria(); toast('Promemoria disattivati'); return render();
      case 'profilo': S.sheet = 'profilo'; return render();
      case 'chiudi': S.sheet = null; return render();
      case 'cambiaNome': S.me = ''; S.sheet = null; return render();
      case 'esci': return esci();
      case 'ricarica': S.sheet = null; toast('Aggiorno…'); return aggiorna();
      case 'soloMiei': S.soloMiei = !S.soloMiei; return render();
      case 'passati': S.passati = !S.passati; return render();
      case 'fatto': return esegui({ azione: 'fatto', data: d }, 'Grazie! Turno segnato come fatto ✅');
      case 'chiedi': S.sheet = { tipo: 'chiedi', data: d }; return render();
      case 'confermaChiedi': return esegui({ azione: 'chiediScambio', data: d }, 'Richiesta pubblicata');
      case 'accetta': return esegui({ azione: 'accettaScambio', id: el.dataset.id }, 'Fatto! Il turno ora è tuo');
      case 'annulla': return esegui({ azione: 'annullaScambio', id: el.dataset.id }, 'Richiesta annullata');
      case 'notifiche': return notifiche.attiva();
      case 'installa': if (S.installEvt) { S.installEvt.prompt(); S.installEvt = null; } return render();
      case 'noInstall': mem.set('noInstall', true); return render();
      case 'letto': S.letto = Math.max(S.letto, Number(el.dataset.id)); mem.set('letto', S.letto); return render();
      case 'admin': S.sheet = 'admin'; return render();
      case 'entraAdmin': {
        const pin = (document.getElementById('adminPin').value || '').trim();
        if (!pin) return;
        S.busy = true; render();
        try { await invia({ azione: 'verificaAdmin', adminPin: pin }); S.adminPin = pin; mem.set('adminPin', pin); toast('Accesso amministratore riuscito'); }
        catch (e) { toast(e.message); }
        S.busy = false; return render();
      }
      case 'esciAdmin': S.adminPin = ''; mem.del('adminPin'); S.sheet = null; return render();
      case 'inviaAvviso': {
        S.bozza = { titolo: document.getElementById('avTitolo').value.trim(), testo: document.getElementById('avTesto').value.trim() };
        if (!S.bozza.testo) return toast('Scrivi il testo dell\'avviso');
        await esegui({ azione: 'inviaAvviso', adminPin: S.adminPin, titolo: S.bozza.titolo, testo: S.bozza.testo }, 'Avviso inviato a tutti 📣');
        if (!S.sheet) { S.bozza = { titolo: '', testo: '' }; S.letto = Math.max(S.letto, ...(S.dati.avvisi || []).map(a => a.id)); mem.set('letto', S.letto); render(); }
        return;
      }
      case 'ritiraAvviso': await esegui({ azione: 'ritiraAvviso', adminPin: S.adminPin, id: el.dataset.id }, 'Avviso ritirato'); S.sheet = 'admin'; return render();
    }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pin') entra(); });

  async function entra() {
    const input = document.getElementById('pin');
    const pin = (input && input.value || '').trim();
    if (!pin) return;
    S.busy = true; render();
    try {
      const d = await carica(pin);
      S.pin = pin; S.dati = d; applicaIdentita(d); S.errAgg = ""; S.aggiornato = Date.now(); mem.set("aggiornato", S.aggiornato); mem.set('pin', pin); mem.set('cache', d);
      configuraNativo();
    } catch (e) {
      S.busy = false; render();
      document.getElementById('err').textContent = /PIN/.test(e.message) ? 'PIN non corretto' : 'Connessione non riuscita: ' + e.message;
      return;
    }
    S.busy = false; render();
  }
  function esci() {
    ['pin', 'me', 'cache', 'ruolo', 'adminPin'].forEach(mem.del);
    S.pin = DEMO ? 'demo' : ''; S.me = ''; S.dati = null; S.sheet = null; S.ruolo = ''; S.adminPin = '';
    if (DEMO) aggiorna(); else render();
  }

  /* ---------------- installazione ---------------- */
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => NATIVO || window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function istruzioniInstall() {
    if (isIOS()) return 'Su iPhone: apri questa pagina con Safari, tocca il pulsante Condividi (il quadrato con la freccia) e poi “Aggiungi alla schermata Home”.';
    if (S.installEvt) return 'Tocca “Installa”: l\'app comparirà tra le altre, con la sua icona.';
    return 'Su Android: apri il menu ⋮ di Chrome e scegli “Installa app” oppure “Aggiungi a schermata Home”.';
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); S.installEvt = e; render(); });
  window.addEventListener('appinstalled', () => { S.installEvt = null; toast('App installata 🎉'); render(); });

  /* ---------------- notifiche (OneSignal) ---------------- */
  const base = location.pathname.replace(/[^/]*$/, '');
  const notifiche = {
    caricato: false,
    prepara(appId) {
      if (this.caricato || DEMO || NATIVO) return;
      this.caricato = true;
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      const s = document.createElement('script');
      s.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
      s.defer = true;
      document.head.appendChild(s);
      window.OneSignalDeferred.push(async OneSignal => {
        await OneSignal.init({
          appId: appId,
          serviceWorkerPath: base.replace(/^\//, '') + 'sw.js',
          serviceWorkerParam: { scope: base },
          allowLocalhostAsSecureOrigin: true
        });
        if (S.me && OneSignal.Notifications.permission) OneSignal.User.addTag('nome', S.me);
      });
    },
    async attiva() {
      if (NATIVO) {
        window.Android.chiediPermessoNotifiche();
        S.notif = 'on'; mem.set('notif', 'on'); promemoria();
        toast('Promemoria attivati 🔔'); return render();
      }
      if (DEMO) { S.notif = 'on'; mem.set('notif', 'on'); toast('In demo le notifiche sono simulate'); return render(); }
      if (!window.OneSignalDeferred) return toast('Notifiche non disponibili');
      window.OneSignalDeferred.push(async OneSignal => {
        try {
          await OneSignal.Notifications.requestPermission();
          if (OneSignal.Notifications.permission) {
            OneSignal.User.addTag('nome', S.me);
            S.notif = 'on'; mem.set('notif', 'on');
            toast('Notifiche attivate 🔔');
          } else {
            toast('Permesso negato: abilitalo dalle impostazioni del telefono');
          }
        } catch (e) { toast('Errore notifiche: ' + e.message); }
        render();
      });
    },
    tag() {
      if (DEMO || !window.OneSignalDeferred) return;
      window.OneSignalDeferred.push(OneSignal => { if (OneSignal.Notifications.permission) OneSignal.User.addTag('nome', S.me); });
    }
  };

  /* ---------------- modalità demo (senza foglio) ---------------- */
  const demo = {
    stato: null,
    dati() {
      if (!this.stato) this.stato = JSON.parse(JSON.stringify(window.DEMO_DATA));
      return Promise.resolve(JSON.parse(JSON.stringify(this.stato)));
    },
    azione(b) {
      const d = this.stato, me = S.me;
      const c = d.calendario.find(x => x.data === b.data);
      const err = m => Promise.reject(new Error(m));
      if (b.azione === 'fatto') {
        if (!c || giorniTra(d.oggi, c.data) > 1) return err('Si può segnare dalla sera prima della raccolta');
        c.fattoDa = me;
        if (!c.inviato) { c.inviato = true; }
      } else if (b.azione === 'chiediScambio') {
        if (!c || c.assegnato !== me) return err('Questo turno non è tuo');
        c.scambioAperto = true;
        d.scambi.push({ id: 'd' + Date.now(), data: c.data, richiedente: me, stato: 'aperto', accettatoDa: '', dataRestituita: '' });
      } else if (b.azione === 'verificaAdmin') {
        if (!/^\d{4,8}$/.test(b.adminPin || '')) return err('PIN amministratore errato (in demo va bene qualsiasi numero)');
      } else if (b.azione === 'inviaAvviso') {
        const n = new Date(), z = x => String(x).padStart(2, '0');
        d.avvisi = d.avvisi || [];
        d.avvisi.unshift({ id: Date.now(), data: d.oggi + ' ' + z(n.getHours()) + ':' + z(n.getMinutes()), titolo: b.titolo || 'Avviso', testo: b.testo, autore: AUTORE });
      } else if (b.azione === 'ritiraAvviso') {
        d.avvisi = (d.avvisi || []).filter(a => String(a.id) !== String(b.id));
      } else if (b.azione === 'accettaScambio' || b.azione === 'annullaScambio') {
        const s = d.scambi.find(x => x.id === b.id);
        const t = d.calendario.find(x => x.data === s.data);
        t.scambioAperto = false;
        if (b.azione === 'annullaScambio') s.stato = 'annullato';
        else {
          const mio = d.calendario.find(x => x.data >= d.oggi && x.data !== s.data && x.assegnato === me && !x.inviato);
          t.assegnato = me;
          if (mio) {
            mio.assegnato = s.richiedente; s.dataRestituita = mio.data;
            const rec = d.scambi.find(x => x.stato === 'aperto' && x.data === mio.data && x.richiedente === me);
            if (rec) { rec.stato = 'accettato'; rec.accettatoDa = s.richiedente; rec.dataRestituita = s.data; mio.scambioAperto = false; }
          }
          s.stato = 'accettato'; s.accettatoDa = me;
        }
      }
      // ricalcola la classifica
      const cont = {};
      d.calendario.forEach(x => { if (x.data <= d.oggi || x.fattoDa) { const chi = x.fattoDa || (x.inviato ? x.assegnato : ''); if (chi) cont[chi] = (cont[chi] || 0) + 1; } });
      d.classifica.forEach(r => {
        r.turni = cont[r.nome] || 0;
        const p = d.calendario.find(x => x.data >= d.oggi && x.assegnato === r.nome && !x.fattoDa);
        r.prossimo = p ? p.data : '';
      });
      d.classifica.sort((a, b2) => b2.turni - a.turni || a.nome.localeCompare(b2.nome));
      return this.dati();
    }
  };
  // In demo, simula una richiesta di scambio di un altro condomino
  if (DEMO && window.DEMO_DATA && !window.DEMO_DATA._pronto) {
    const D = window.DEMO_DATA;
    const f = D.calendario.filter(c => c.data > D.oggi && !c.inviato);
    if (f[2]) { f[2].scambioAperto = true; D.scambi.push({ id: 'demo1', data: f[2].data, richiedente: f[2].assegnato, stato: 'aperto', accettatoDa: '', dataRestituita: '' }); }
    D.avvisi = [{ id: Date.now() - 3600000, data: D.oggi + ' 09:30', titolo: 'Benvenuti nella nuova app',
      testo: 'Da oggi trovate qui il calendario della raccolta, i vostri turni e gli scambi. Il bot Telegram continua a funzionare come sempre.', autore: AUTORE }];
    D._pronto = true;
  }

  /* ---------------- promemoria nativi (solo app Android) ---------------- */
  function ora() { const h = CFG.PROMEMORIA_ORA == null ? 18 : CFG.PROMEMORIA_ORA; return h + ':00'; }
  function configuraNativo() {
    if (!NATIVO || DEMO || !S.pin || !window.Android.configura) return;
    const ids = ((S.dati && S.dati.avvisi) || []).map(a => a.id);
    try { window.Android.configura(CFG.API_URL, S.pin, String(ids.length ? Math.max(...ids) : 0)); } catch (e) {}
  }
  function promemoria() {
    if (!NATIVO) return;
    let lista = [];
    if (S.notif === 'on' && S.dati && S.me) {
      const h = CFG.PROMEMORIA_ORA == null ? 18 : CFG.PROMEMORIA_ORA;
      const prima = CFG.PROMEMORIA_GIORNI_PRIMA == null ? 1 : CFG.PROMEMORIA_GIORNI_PRIMA;
      const quando = prima === 1 ? 'Domani' : prima === 0 ? 'Oggi' : 'Tra ' + prima + ' giorni';
      const tipi = c => c.tipi.map(t => etichetta(t).toLowerCase()).join(' + ');
      lista = S.dati.calendario
        .filter(c => c.data >= S.dati.oggi && !c.fattoDa && (S.tutti === 'on' || c.assegnato === S.me))
        .slice(0, 40)
        .map(c => {
          const d = toD(c.data); d.setDate(d.getDate() - prima); d.setHours(h, 0, 0, 0);
          return c.assegnato === S.me
            ? { quando: d.getTime(), titolo: quando + ' tocca a te 🗑️', testo: 'Stasera esponi: ' + tipi(c) }
            : { quando: d.getTime(), titolo: quando + ': ' + tipi(c), testo: 'Turno di ' + (c.assegnato || '—') };
        });
    }
    try { window.Android.programma(JSON.stringify(lista)); } catch (e) {}
  }
  window.__indietro = function () {
    if (S.sheet) { S.sheet = null; render(); return true; }
    if (S.tab !== 'home' && S.pin && S.me) { S.tab = 'home'; render(); return true; }
    return false;
  };
  window.__riprendi = function () { tentativo = 0; setTimeout(aggiornaAuto, 700); };

  /* ---------------- avvio ---------------- */
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { scope: base }).catch(() => {});
  }
  if (DEMO) S.dati = null;
  render();
  if (S.pin && !S.dati) aggiorna(false); else if (S.pin) aggiornaAuto();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { tentativo = 0; setTimeout(aggiornaAuto, 700); } });
  window.addEventListener('online', () => { tentativo = 0; setTimeout(aggiornaAuto, 1500); });
  setInterval(() => { if (!document.hidden && !timerAgg) aggiornaAuto(); }, 5 * 60 * 1000);
})();

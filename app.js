/* Semesterplaner – Oberfläche. Läuft in der Mac-App, im Browser und auf dem iPhone. */
{
const K = Kern, $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mac = window.webkit?.messageHandlers?.semesterplaner || null;
// Eigenständige Web-App (web-bauen.sh): iPhone/iPad erkennen und ob sie vom Home-Bildschirm läuft
const webapp = !!document.querySelector('link[rel=manifest]') && !mac;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const installiert = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const V_ARTEN = ['Vorlesung', 'Seminar', 'Übung', 'Tutorium', 'Praktikum', 'Sonstige'];
const P_ARTEN = Object.keys(K.PHASEN);
const WICHTIG_TEXT = { 1: 'Nebensache', 2: 'eher unwichtig', 3: 'normal', 4: 'wichtig', 5: 'entscheidend' };
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

// ---------- Zustand ----------
let Z = { v: 1, aktiv: null, semester: [] };
let ansicht = 'heute', woche = K.montag(K.heute()), dlg = null, vorher = null, toastUhr, gesperrt = false;
const sem = () => Z.semester.find(s => s.id === Z.aktiv) || Z.semester[0] || null;
const ref = (s, id) => s.pruefungen.find(p => p.id === id) || s.veranstaltungen.find(v => v.id === id);

// ---------- Hell- und Dunkelmodus (je Gerät, nicht Teil der Semesterdaten) ----------
const Design = {
  wert: 'hell', dunkel: matchMedia('(prefers-color-scheme: dark)'),
  lade() {
    let w; try { w = mac ? window.DESIGN : localStorage.getItem('semesterplaner-design'); } catch {}
    if (['hell', 'dunkel', 'auto'].includes(w)) this.wert = w;
    this.dunkel.addEventListener('change', () => this.wende()); this.wende();
  },
  setze(w) {
    this.wert = w; this.wende();
    if (mac) mac.postMessage(JSON.stringify({ t: 'design', wert: w })); else try { localStorage.setItem('semesterplaner-design', w); } catch {}
  },
  wende() {
    const d = this.wert === 'dunkel' || (this.wert === 'auto' && this.dunkel.matches);
    document.documentElement.dataset.design = d ? 'dunkel' : 'hell';
    $('meta[name=theme-color]')?.setAttribute('content', d ? '#26382b' : '#d3eecb');
  },
};
Design.lade();

// ---------- Datumstexte ----------
const teile = n => { const d = new Date(n * 864e5); return { t: d.getUTCDate(), m: d.getUTCMonth(), j: d.getUTCFullYear() }; };
const kurz = n => { const d = teile(n); return `${d.t}.${d.m + 1}.`; };
const mittel = n => `${K.TAGE[K.wt(n)].slice(0, 2)}, ${kurz(n)}`;
const lang = n => { const d = teile(n); return `${K.TAGE[K.wt(n)]}, ${d.t}. ${MONATE[d.m]}`; };
const voll = n => { const d = teile(n); return `${d.t}. ${MONATE[d.m]} ${d.j}`; };
const std = K.stunden;
const mehr = (n, eins, viele) => `${n} ${n === 1 ? eins : viele}`;

// ---------- Speichern: Mac-Datei, Claude-Datenbank oder Browser ----------
const Speicher = {
  db: null, pfad: '', art: 'browser', stand: new Map(), kette: Promise.resolve(), offen: 0,
  async laden() {
    if (mac) {
      this.art = 'mac';
      if (!window.DATEN) return null;
      try { return JSON.parse(window.DATEN); } catch { mac.postMessage(JSON.stringify({ t: 'defekt' })); melde('Die gespeicherten Daten waren beschädigt. Eine Kopie liegt im Datenordner.'); return null; }
    }
    if (window.claude?.use) {
      const frist = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('Zeitüberschreitung')), ms))]);
      const [db, user] = await Promise.all([frist(window.claude.use('db'), 65000).catch(() => null), frist(window.claude.use('user'), 65000).catch(() => null)]);
      const id = user && await user.id();
      if (db && id) { this.db = db; this.pfad = 'data/users/' + id; this.art = 'db'; return await this.ausDb(); }
    }
    try { return JSON.parse(localStorage.getItem('semesterplaner') || 'null'); } catch { return null; }
  },
  async ausDb() {
    const snap = await Promise.race([this.db.collection(this.pfad).get(), new Promise((_, r) => setTimeout(() => r(new Error('Zeitüberschreitung')), 12000))]);
    const l = snap.docs.map(d => d.data()).filter(d => d?.json);
    this.stand = new Map(l.map(d => [d.id, d.json]));
    const semester = l.map(d => JSON.parse(d.json)).sort((a, b) => a.von < b.von ? -1 : 1);
    let aktiv = null; try { aktiv = localStorage.getItem('semesterplaner-aktiv'); } catch {}
    return semester.length ? { v: 1, semester, aktiv: semester.some(s => s.id === aktiv) ? aktiv : semester.at(-1).id } : null;
  },
  sichern() {
    if (this.art === 'mac') return mac.postMessage(JSON.stringify({ t: 'speichern', json: JSON.stringify(Z) }));
    if (this.art === 'db') {
      try { localStorage.setItem('semesterplaner-aktiv', Z.aktiv || ''); } catch {}
      const da = new Set();
      for (const s of Z.semester) { da.add(s.id); const json = JSON.stringify(s); if (this.stand.get(s.id) !== json) { this.stand.set(s.id, json); this.auftrag(() => this.db.doc(`${this.pfad}/${s.id}`).set({ id: s.id, json }), s.id); } }
      for (const id of [...this.stand.keys()]) if (!da.has(id)) { this.stand.delete(id); this.auftrag(() => this.db.doc(`${this.pfad}/${id}`).delete(), id); }
      return;
    }
    try { localStorage.setItem('semesterplaner', JSON.stringify(Z)); } catch { melde('Dieser Browser kann nichts speichern. Sichere deine Daten als Datei.'); }
  },
  auftrag(f, id) {
    this.offen++;
    this.kette = this.kette.then(f).catch(() => { this.stand.delete(id); melde('Speichern fehlgeschlagen. Die nächste Änderung versucht es erneut.'); }).finally(() => this.offen--);
  },
};

/** Jede Datenänderung läuft hier durch: sichern, zeichnen, auf Wunsch rückgängig machbar. */
function aendere(f, { plan = true, zurueck = null } = {}) {
  const alt = JSON.stringify(Z);
  f();
  const s = sem(); if (plan && s?.bloecke.length) s.veraltet = true;
  Speicher.sichern(); zeichne();
  if (zurueck) { vorher = alt; melde(zurueck, 'Rückgängig', 'rueckgaengig'); }
}
function melde(text, knopf, aktion) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(text)}</span>` + (knopf ? `<button data-a="${aktion}">${esc(knopf)}</button>` : '');
  t.classList.add('da'); clearTimeout(toastUhr); toastUhr = setTimeout(() => t.classList.remove('da'), knopf ? 8000 : 4500);
}

// ---------- Vorlagen ----------
function semesterVorschlag() {
  const d = new Date(), m = d.getMonth(), j = d.getFullYear();
  const nter = (jahr, monat, n) => { let t = Date.UTC(jahr, monat, 1) / 864e5; t += (7 - K.wt(t)) % 7; return t + 7 * (n - 1); };
  if (m >= 2 && m <= 7) return { name: `Sommersemester ${j}`, von: K.iso(nter(j, 3, 2)), bis: K.iso(nter(j, 6, 3) + 4) };
  const a = m >= 8 ? j : j - 1;
  return { name: `Wintersemester ${a}/${String(a + 1).slice(2)}`, von: K.iso(nter(a, 9, 2)), bis: K.iso(nter(a + 1, 1, 1) + 4) };
}
const neuesSemester = x => ({
  id: K.neueId(), veranstaltungen: [], pruefungen: [], frei: [], bloecke: [], warnungen: [], veraltet: false, pause: 15,
  mittag: { an: true, von: '12:30', bis: '13:30' },
  zeiten: [0, 1, 2, 3, 4, 5, 6].map(i => ({ an: i < 6, von: i < 5 ? '09:00' : '10:00', bis: i < 5 ? '19:00' : '16:00', max: 0 })), fassung: 2,
  export: { veranstaltungen: true, pruefungen: true, bloecke: true, erinnern: 10, pruefungErinnern: true }, ...x,
});
/** Ältere Daten: Die frühere Voreinstellung von 4 bzw. 3 Stunden war nie bewusst gewählt und entfällt. */
function auffrischen(s) {
  if (s.fassung) return;
  s.fassung = 2;
  if (s.zeiten.every((z, i) => z.max === (i < 5 ? 4 : 3))) { for (const z of s.zeiten) z.max = 0; if (s.bloecke.length) s.veraltet = true; }
}
const neuerTermin = s => ({ id: K.neueId(), rhythmus: 'w', tag: 0, datum: s.von, von: '10:00', bis: '12:00', ort: '' });
const neu = {
  veranstaltung: s => ({ id: K.neueId(), titel: '', art: 'Vorlesung', person: '', nachbereitung: 1, termine: [neuerTermin(s)] }),
  pruefung: s => ({ id: K.neueId(), titel: '', art: 'Klausur', vid: '', datum: '', zeit: '', dauer: 120, ort: '', wichtig: 3, intens: 2, verlauf: 'steigend', beginn: '', ziel: null }),
  frei: () => ({ id: K.neueId(), titel: '', von: '', bis: '', termine: true, lernen: true }),
};
function beispiel() {
  const h = K.heute(), v = { von: K.iso(K.montag(h) - 42), bis: K.iso(K.montag(h) + 46) }, s = neuesSemester({ name: 'Beispielsemester', ...v });
  for (const j of [+v.von.slice(0, 4), +v.bis.slice(0, 4)]) if (v.von < `${j}-12-24` && v.bis > `${j}-12-24` && !s.frei.length) s.frei.push({ id: K.neueId(), titel: 'Weihnachtspause', von: `${j}-12-24`, bis: `${j + 1}-01-06`, termine: true, lernen: false }, { id: K.neueId(), titel: 'Weihnachten', von: `${j}-12-24`, bis: `${j}-12-26`, termine: true, lernen: true });
  const V = (titel, art, person, nachbereitung, ...t) => { const x = { id: K.neueId(), titel, art, person, nachbereitung, termine: t.map(([tag, von, bis, ort]) => ({ ...neuerTermin(s), tag, von, bis, ort })) }; s.veranstaltungen.push(x); return x; };
  const a = V('Statistik I', 'Vorlesung', '', 1.5, [0, '10:15', '11:45', 'Hörsaal 2'], [2, '10:15', '11:45', 'Hörsaal 2']);
  const b = V('Einführung in die Soziologie', 'Vorlesung', '', 1, [1, '14:15', '15:45', 'Hörsaal 5']);
  const c = V('Qualitative Methoden', 'Seminar', '', 1, [3, '12:15', '13:45', 'Raum 114']);
  V('Übung zur Statistik', 'Übung', '', 0, [4, '08:30', '10:00', 'PC-Pool']); V('Nebenjob', 'Sonstige', '', 0, [4, '14:00', '18:00', '']);
  const P = (titel, art, vid, tage, zeit, dauer, x) => s.pruefungen.push({ ...neu.pruefung(s), titel, art, vid, datum: K.iso(h + tage), zeit, dauer, ...x });
  P('Statistik I', 'Klausur', a.id, K.montag(h) - h + 51, '10:00', 120, { wichtig: 5, intens: 3, verlauf: 'steigend' });
  P('Einführung in die Soziologie', 'Klausur', b.id, K.montag(h) - h + 57, '14:00', 90, { wichtig: 3, intens: 2 });
  P('Interviewstudie', 'Hausarbeit', c.id, K.montag(h) - h + 74, '', 0, { wichtig: 4, intens: 2, verlauf: 'gleich' });
  P('Leitfadeninterviews', 'Referat', c.id, K.montag(h) - h + 24, '12:15', 30, { wichtig: 2, intens: 1, verlauf: 'endspurt', beginn: K.iso(h) });
  return s;
}

// ---------- Bausteine ----------
const icon = {
  heute: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4"/>',
  veranstaltungen: '<path d="M4 5.5C7 4.5 10 5 12 7c2-2 5-2.500 8-1.500V18c-3-1-6-.5-8 1.500C10 17.500 7 17 4 18zM12 7v12.500"/>',
  pruefungen: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 14l2 2 4-4"/>',
  lernzeiten: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.500 2"/>',
  einstellungen: '<path d="M4 7h9m5 0h2M4 17h2m5 0h9"/><circle cx="15.500" cy="7" r="2.500"/><circle cx="8.500" cy="17" r="2.500"/>',
  plan: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4M8 14h3m2 3h3"/>',
};
const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const haken = svg('<path d="m5 13 4.500 4.500L19 7"/>');
const wahl = (id, opts, wert, attr) => `<select id="${id}" ${attr}>${opts.map(([w, t]) => `<option value="${esc(w)}"${String(w) === String(wert ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const seg = (name, opts, wert, attr, label, k = '') => `<div class="seg ${k}" role="radiogroup" aria-label="${esc(label)}">${opts.map(([w, t]) => `<label><input type="radio" id="${name}-${w}" name="${name}" value="${w}" ${attr}${String(w) === String(wert) ? ' checked' : ''}>${esc(t)}</label>`).join('')}</div>`;
/** Schieberegler; STUFEN[art] nennt das Wort zu jeder Stufe, beginnend bei 1. */
const STUFEN = { wichtig: Object.values(WICHTIG_TEXT), intens: Object.values(K.INTENSITAET).map(x => x.name) };
const schieber = (id, art, wert, attr, label) => {
  const t = STUFEN[art], n = t.length;
  return `<div class="schieber" style="--f:${(wert - 1) / (n - 1)}"><span class="stufen">${t.map((_, i) => `<i${i < wert ? ' class="an"' : ''}></i>`).join('')}</span><input type="range" id="${id}" min="1" max="${n}" step="1" value="${wert}" data-stufen="${art}" ${attr} aria-label="${label}" aria-valuetext="${t[wert - 1]}"></div>`;
};
const stufenwert = (id, art, wert) => `<output id="${id}-wert" for="${id}">${STUFEN[art][wert - 1]}</output>`;
const enden = art => `<div class="enden" aria-hidden="true"><span>${STUFEN[art][0]}</span><span>${STUFEN[art].at(-1)}</span></div>`;
const WAHL_V = Object.entries(K.VERLAUF).map(([w, x]) => [w, x.name]);
const plus = (art, text) => `<div class="plusreihe"><button class="plus" data-a="neu" data-art="${art}" aria-label="${text}" title="${text}">${svg('<path d="M12 5v14M5 12h14"/>')}</button></div>`;
const kopf = (titel, text, knoepfe = '') => `<header class="kopf"><div><h1>${titel}</h1>${text ? `<p>${text}</p>` : ''}</div><div class="reihe">${knoepfe}</div></header>`;

const terminText = (s, t) => {
  const z = `${t.von}–${t.bis}${t.ort ? ', ' + t.ort : ''}`;
  if (t.rhythmus === 'einmal') return `${mittel(K.tag(t.datum))} ${z}`;
  return `${t.rhythmus === '2w' ? 'Alle 2 Wochen ' + K.TAGE[K.wt(K.tag(t.datum))].toLowerCase() + 's' : K.TAGE[t.tag] + 's'} ${z}`;
};

function zeileHtml(s, d, e) {
  const zeit = e.von == null ? 'ganz-<br>tägig' : e.bis > e.von ? `${K.uhr(e.von)}<br>${K.uhr(e.bis)}` : `bis<br>${K.uhr(e.von)}`;
  if (e.typ === 'b') {
    const b = e.b, r = ref(s, b.ref);
    return `<li class="zeile b${b.erledigt ? ' fertig' : ''}"><time>${zeit}</time><button class="auf" data-a="block" data-id="${b.id}"><b>${esc(r?.titel)}</b><small>${esc(b.phase)}</small></button><button class="ok" id="ok-${b.id}" data-a="erledigt" data-id="${b.id}" aria-pressed="${b.erledigt}" aria-label="${esc(r?.titel)} erledigt">${haken}</button></li>`;
  }
  const p = e.typ === 'p', art = p && K.ABGABE.has(e.ref.art) ? 'Abgabe ' + e.ref.art : e.ref.art === 'Sonstige' ? (p ? 'Prüfung' : 'Termin') : e.ref.art, ort = p ? e.ref.ort : e.termin.ort;
  return `<li class="zeile ${e.typ}"><time>${zeit}</time><button class="auf" data-a="bearbeiten" data-art="${p ? 'pruefung' : 'veranstaltung'}" data-id="${e.ref.id}"><b>${esc(e.ref.titel)}</b><small>${esc([art, ort].filter(Boolean).join(', '))}</small></button></li>`;
}
const amTag = (s, f, d) => [...(f.get(d) || []), ...s.bloecke.filter(b => K.tag(b.datum) === d).map(b => ({ typ: 'b', b, von: b.von, bis: b.von + b.dauer }))].sort((a, b) => (a.von ?? -1) - (b.von ?? -1));

/** Titelbild: eine Woche, in der sich Lernblöcke um feste Termine legen. */
function bild() {
  const t = [[[0, 60, 'g'], [72, 34, 'l'], [150, 48, 'l']], [[24, 36, 'l'], [84, 66, 'g'], [162, 58, 'l']], [[0, 60, 'g'], [72, 50, 'l'], [146, 40, 'g']], [[12, 52, 'l'], [88, 60, 'g'], [160, 76, 'l']], [[0, 72, 'l'], [84, 72, 'l'], [180, 56, 'p']]];
  const f = { g: 'var(--g3)', l: 'var(--l3)', p: 'var(--violett)' };
  return `<svg viewBox="0 0 420 300" role="img" aria-label="Wochenplan mit Terminen, Lernblöcken und einer Prüfung"><rect width="420" height="300" rx="24" fill="var(--weiss)"/><path d="M0 24A24 24 0 0 1 24 0H396A24 24 0 0 1 420 24V36H0z" fill="var(--g2)"/>${t.map((s, i) => s.map(([y, h, a]) => `<rect x="${18 + i * 78}" y="${50 + y}" width="70" height="${h}" rx="11" fill="${f[a]}"/>`).join('')).join('')}<path d="m356 258 9 9 17-18" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

// ---------- Einführung beim ersten Öffnen ----------
const Intro = {
  seite: 0,                                  // 0 = nicht sichtbar
  gesehen() { try { return !!(mac ? window.INTRO : localStorage.getItem('semesterplaner-intro')); } catch { return false; } },
  merke() { if (mac) { window.INTRO = 'ja'; mac.postMessage(JSON.stringify({ t: 'intro' })); } else try { localStorage.setItem('semesterplaner-intro', 'ja'); } catch {} },
  gehe(n) {
    if (n < 1) return;
    if (n > this.seiten.length) { this.seite = 0; this.merke(); } else this.seite = n;
    zeichne(); $('main').scrollTop = 0;
  },
  seiten: [
    () => ['Willkommen beim Semesterplaner', 'Schön, dass du da bist! Hier bringst du Veranstaltungen, Prüfungen und Lernzeit in einen gemeinsamen Plan. Wie das geht, zeigen dir die nächsten Seiten.', logo()],
    () => ['Plane dein Semester', 'Trage Veranstaltungen und Prüfungen ein und gewichte, was dir wichtig ist. Daraus entsteht ein Lernplan, der in deine freien Zeiten passt und sich in deinen Kalender übernehmen lässt.', bild()],
    () => ['Veranstaltungen erstellen', `Öffne „${innerWidth <= 800 ? 'Termine' : 'Veranstaltungen'}“ und wähle das runde Plus. Trage Titel, Wochentag und Uhrzeit ein. Auch Job oder Sport gehören hierher, denn in diesen Zeiten wird nichts zum Lernen eingeplant.`,
      `<div class="karte"><span class="art">Vorlesung</span><h3>Statistik I</h3><ul><li>Montags 10:15–11:45, Hörsaal 2</li><li>Mittwochs 10:15–11:45, Hörsaal 2</li></ul><small>1 Std. 30 Min. Vor- und Nachbereitung pro Woche</small></div>${plus('veranstaltung', 'Veranstaltung hinzufügen')}`],
    () => ['Prüfungen erstellen', 'Auch unter „Prüfungen“ legst du mit dem Plus einen Eintrag an. Mit den Schiebereglern bestimmst du, wie wichtig die Prüfung ist und wie intensiv du dafür lernen willst. Wichtige Prüfungen bekommen mehr Lernzeit.',
      `<div class="pruefung"><div class="titel"><h3>Statistik I</h3><p>Klausur am Mi, 10.2., 10:00 Uhr</p></div><div class="regler">${[['wichtig', 'Wichtigkeit', 5], ['intens', 'Intensität', 3]].map(([k, t, w]) => `<div class="rz"><span>${t}</span>${stufenwert('intro-' + k, k, w)}${schieber('intro-' + k, k, w, '', t)}</div>`).join('')}</div></div>`],
    () => ['Lernzeiten einstellen', 'Unter „Lernzeiten“ legst du für jeden Wochentag fest, von wann bis wann du lernen willst. Dein Lernplan füllt diese Zeit aus, Pausenzeiten inbegriffen. Wird dir das zu viel, setzt du eine Tagesgrenze. Pausen und freie Tage trägst du dort auch ein.',
      `<ul class="introzeiten">${[['Montag', '09:00 – 19:00', 'ganz'], ['Dienstag', '09:00 – 19:00', 'ganz'], ['Samstag', '10:00 – 16:00', 'bis 3 Std.'], ['Sonntag', 'frei', '']].map(([a, b, c]) => `<li class="${c ? '' : 'aus'}"><b>${a}</b><span>${b}</span><span>${c}</span></li>`).join('')}</ul>`],
    () => ['In den Kalender exportieren', 'Unter „Lernplan“ erstellst du deinen Plan und wählst danach „In Kalender exportieren“. Du bekommst eine .ics-Datei, die du in Apple Kalender, Google Kalender oder Outlook öffnen kannst.',
      `<div class="introexport"><span class="knopf haupt">In Kalender exportieren</span>${svg('<path d="M12 4v15m-6-6 6 6 6-6"/>')}<ul class="tagliste"><li class="zeile b"><time>09:00<br>10:30</time><div><b>Statistik I</b><small>Stoff erarbeiten</small></div></li><li class="zeile v"><time>14:15<br>15:45</time><div><b>Einführung in die Soziologie</b><small>Vorlesung, Hörsaal 5</small></div></li></ul></div>`],
  ],
  html() {
    const n = this.seite, von = this.seiten.length, [titel, text, zeigt] = this.seiten[n - 1]();
    return `<header><button class="knopf" data-a="intro" data-n="${von + 1}">${n < von ? 'Überspringen' : 'Schließen'}</button></header>
      <main data-z="intro-${n}" aria-live="polite">${n === 1 ? safariHinweis() : ''}<div class="introseite"><div class="introbild" inert aria-hidden="true">${zeigt}</div><div class="introtext"><h1>${titel}</h1><p>${text}</p></div></div></main>
      <footer><div class="reihe">${n > 1 ? `<button class="knopf" id="intro-zurueck" data-a="intro" data-n="${n - 1}">Zurück</button>` : ''}<button class="knopf haupt" id="intro-weiter" data-a="intro" data-n="${n + 1}">${n === 1 ? 'Einführung starten' : n < von ? 'Weiter' : 'Loslegen'}</button></div>
      <div class="fortschritt" role="progressbar" aria-label="Fortschritt der Einführung" aria-valuemin="1" aria-valuemax="${von}" aria-valuenow="${n}" aria-valuetext="Seite ${n} von ${von}"><div>${this.seiten.map((_, i) => `<i${i < n ? ' class="an"' : ''}></i>`).join('')}</div><span>${n} von ${von}</span></div></footer>`;
  },
};
/** Das App-Symbol (wie mac/icon.svg) für die Begrüßung. */
const logo = () => `<svg class="logo" viewBox="0 0 180 180"><rect width="180" height="180" rx="40" fill="#cdeac4"/><rect x="38" y="41" width="104" height="101" rx="18" fill="#fff"/><path d="M60 35v14M120 35v14" stroke="#25512a" stroke-width="8" stroke-linecap="round"/><g fill="#a9d99c"><rect x="48" y="63" width="25" height="28" rx="6"/><rect x="107" y="63" width="25" height="32" rx="6"/><rect x="78" y="108" width="25" height="24" rx="6"/></g><g fill="#bda9ea"><rect x="78" y="63" width="25" height="40" rx="6"/><rect x="48" y="96" width="25" height="36" rx="6"/></g><rect x="107" y="100" width="25" height="32" rx="6" fill="#6a4fc2"/><path d="m113 116 5 5 9-10" fill="none" stroke="#fff" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const safariHinweis = () => webapp && ios && !installiert ? `<div class="hinweis"><span><b>Zuerst auf den Home-Bildschirm legen:</b> Tippe in Safari auf „Teilen“ und dann auf „Zum Home-Bildschirm“. Öffne den Semesterplaner danach nur noch über sein Symbol. Was du hier in Safari einträgst, erscheint dort nicht.</span></div>` : '';

// ---------- Ansichten ----------
const A = {
  start: () => `<div class="leer willkommen"><div><h1>Lege dein Semester an</h1>
    <p>Name und Vorlesungszeit genügen für den Anfang. Oder sieh dir zuerst ein ausgefülltes Beispiel an.</p>
    <div class="reihe"><button class="knopf haupt" data-a="semester-neu">Semester anlegen</button><button class="knopf" data-a="beispiel">Beispiel ansehen</button><button class="knopf" data-a="laden">Plan laden</button></div></div>${bild()}</div>`,

  heute(s) {
    const h = K.heute(), f = K.feste(s), heute = amTag(s, f, h), bl = heute.filter(e => e.typ === 'b');
    const offen = s.pruefungen.filter(p => p.datum && K.tag(p.datum) >= h).sort((a, b) => a.datum < b.datum ? -1 : 1);
    const text = bl.length ? `${mehr(bl.length, 'Lernblock', 'Lernblöcke')} mit zusammen ${std(bl.reduce((x, e) => x + e.b.dauer, 0))}` : s.bloecke.length ? 'Heute sind keine Lernblöcke geplant.' : 'Noch kein Lernplan erstellt.';
    const st = [['veranstaltungen', s.veranstaltungen.length, 'Veranstaltungen eintragen', mehr(s.veranstaltungen.length, 'Veranstaltung', 'Veranstaltungen')], ['pruefungen', s.pruefungen.length, 'Prüfungen gewichten', mehr(s.pruefungen.length, 'Prüfung', 'Prüfungen')], ['plan', s.bloecke.length, 'Lernplan erstellen', mehr(s.bloecke.length, 'Lernblock', 'Lernblöcke')]];
    const morgen = amTag(s, f, h + 1);
    return kopf(lang(h), text) + (st.every(x => x[1]) ? '' : `<div class="schritte">${st.map(([z, n, t, d]) => `<button class="${n ? 'getan' : ''}" data-a="gehe" data-z="${z}"><b>${t}</b><span>${n ? d + ' eingetragen' : 'Noch offen'}</span></button>`).join('')}</div>`)
      + `<div class="zwei"><section><h2>Heute</h2><ul class="tagliste">${heute.map(e => zeileHtml(s, h, e)).join('') || '<li class="leise">Nichts eingetragen.</li>'}</ul>
        <h2>Morgen</h2><ul class="tagliste">${morgen.map(e => zeileHtml(s, h + 1, e)).join('') || '<li class="leise">Nichts eingetragen.</li>'}</ul></section>
        <section class="countdown"><h2>Nächste Prüfungen</h2>${offen.length ? `<ol>${offen.map(p => {
          const l = s.bloecke.filter(b => b.ref === p.id), g = l.reduce((x, b) => x + b.dauer, 0), e = l.filter(b => b.erledigt).reduce((x, b) => x + b.dauer, 0), t = K.tag(p.datum) - h;
          return `<li><div class="zahl">${t}<small>${t === 1 ? 'Tag' : 'Tage'}</small></div><div><h3>${esc(p.titel)}</h3><small>${K.ABGABE.has(p.art) ? 'Abgabe' : esc(p.art)} am ${mittel(K.tag(p.datum))}${p.zeit ? ', ' + p.zeit + ' Uhr' : ''}</small>${g ? `<div class="balken"><i style="width:${Math.round(100 * e / g)}%"></i></div><small>${std(e)} von ${std(g)} erledigt</small>` : ''}</div></li>`;
        }).join('')}</ol>` : '<p class="leise">Keine Prüfung mehr offen.</p>'}</section></div>`;
  },

  veranstaltungen(s) {
    const k = K.konflikte(s, K.heute());
    return kopf('Veranstaltungen', 'Vorlesungen, Seminare und alles andere mit festem Termin, auch Job oder Sport. In diesen Zeiten wird nichts zum Lernen eingeplant.')
      + (k.length ? `<div class="hinweis"><ul>${k.map(x => `<li>„${esc(x.a)}“ und „${esc(x.b)}“ überschneiden sich ${x.anzahl > 1 ? `an ${x.anzahl} Tagen, zuerst am ${lang(x.tag)}` : `am ${lang(x.tag)}`}.</li>`).join('')}</ul></div>` : '')
      + (s.veranstaltungen.length ? `<div class="karten">${s.veranstaltungen.map(v => `<button class="karte" data-a="bearbeiten" data-art="veranstaltung" data-id="${v.id}"><span class="art">${esc(v.art === 'Sonstige' ? 'Sonstiger Termin' : v.art)}${v.person ? ', ' + esc(v.person) : ''}</span><h3>${esc(v.titel)}</h3><ul>${v.termine.map(t => `<li>${esc(terminText(s, t))}</li>`).join('')}</ul>${v.nachbereitung ? `<small>${std(v.nachbereitung * 60)} Vor- und Nachbereitung pro Woche</small>` : ''}</button>`).join('')}</div>`
        : `<div class="leer"><h2>Noch keine Veranstaltungen</h2><p>Beginne mit den Terminen, die jede Woche feststehen. Mit dem Plus legst du den ersten an.</p></div>`)
      + plus('veranstaltung', 'Veranstaltung hinzufügen');
  },

  pruefungen(s) {
    const h = K.heute(), knopf = plus('pruefung', 'Prüfung hinzufügen');
    if (!s.pruefungen.length) return kopf('Prüfungen', '') + `<div class="leer"><h2>Noch keine Prüfungen</h2><p>Trage Klausuren, Hausarbeiten, Referate und mündliche Prüfungen ein. Danach legst du fest, wie wichtig sie sind und wie intensiv du dafür lernen willst. Mit dem Plus legst du die erste an.</p></div>` + knopf;
    const plan = K.planen(s), min = new Map();
    for (const b of plan.bloecke) if (b.art === 'p' && K.tag(b.datum) >= h) min.set(b.ref, (min.get(b.ref) || 0) + b.dauer);
    const ges = [...min.values()].reduce((a, b) => a + b, 0), l = [...s.pruefungen].sort((a, b) => a.datum < b.datum ? -1 : 1);
    return kopf('Prüfungen', 'Wichtigkeit bestimmt, wie viel deiner Lernzeit eine Prüfung bekommt. Intensität bestimmt, wie lang die Blöcke sind, und erhöht den Anteil ebenfalls. Die Anteile ändern sich sofort mit.')
      + l.map(p => {
        const d = K.tag(p.datum), m = min.get(p.id) || 0, a = ges ? Math.round(100 * m / ges) : 0, v = s.veranstaltungen.find(x => x.id === p.vid);
        const wann = `${K.ABGABE.has(p.art) ? p.art + ', Abgabe' : p.art === 'Sonstige' ? 'Prüfung' : p.art} am ${mittel(d)}${p.zeit ? ', ' + p.zeit + ' Uhr' : ''}`;
        return `<article class="pruefung${d < h ? ' vorbei' : ''}"><div class="titel"><button data-a="bearbeiten" data-art="pruefung" data-id="${p.id}"><h3>${esc(p.titel)}</h3></button><p>${esc(wann)}${v && v.titel !== p.titel ? '<br>zu ' + esc(v.titel) : ''}</p>
          ${d <= h ? '<p>Vorbei</p>' : `<div class="anteil"><b>${std(m)}</b><span>${a} % der Lernzeit</span></div><div class="balken"><i style="width:${a}%"></i></div>`}</div>
          <div class="regler">${[['wichtig', 'Wichtigkeit'], ['intens', 'Intensität']].map(([k, t]) => `<div class="rz"><span>${t}</span>${stufenwert(`${k}-${p.id}`, k, p[k])}${schieber(`${k}-${p.id}`, k, p[k], `data-c="regler" data-k="${k}" data-id="${p.id}"`, t)}</div>`).join('')}
          <div class="rz ohne"><span>Verlauf</span>${seg('v-' + p.id, WAHL_V, p.verlauf, `data-c="regler" data-k="verlauf" data-id="${p.id}"`, 'Verlauf')}</div>
          <div><button class="knopf" data-a="bearbeiten" data-art="pruefung" data-id="${p.id}">Bearbeiten</button></div></div></article>`;
      }).join('') + knopf;
  },

  lernzeiten(s) {
    const maxW = [[0, 'Keine'], ...Array.from({ length: 24 }, (_, i) => [(i + 1) / 2, String((i + 1) / 2).replace('.', ',') + ' Std.'])];
    const sum = s.zeiten.reduce((x, z) => x + (z.an ? Math.min(z.max * 60 || 1440, K.min(z.bis) - K.min(z.von)) : 0), 0);
    return kopf('Lernzeiten', 'Wann du lernen willst. Der Lernplan füllt diese Zeiten ganz aus.')
      + `<section class="block"><h2>Tägliche Lernzeit (Pausenzeiten inbegriffen)</h2><p>Zusammen ${std(sum)} pro Woche. Darin sind die Pausen zwischen den Lernblöcken und die Mittagspause enthalten, Termine gehen noch ab. Willst du an einem Tag weniger lernen, setze eine Tagesgrenze. Sie zählt nur die reine Lernzeit ohne Pausen.</p>${s.zeiten.map((z, i) => `<div class="wtag${z.an ? '' : ' aus'}"><label class="haken"><input type="checkbox" id="z-an-${i}" data-c="zeit" data-i="${i}" data-k="an"${z.an ? ' checked' : ''}>${K.TAGE[i]}</label>
        ${z.an ? `<input type="time" step="900" id="z-von-${i}" data-c="zeit" data-i="${i}" data-k="von" value="${z.von}" aria-label="${K.TAGE[i]} von"><span>–</span><input type="time" step="900" id="z-bis-${i}" data-c="zeit" data-i="${i}" data-k="bis" value="${z.bis}" aria-label="${K.TAGE[i]} bis"><label class="mitlabel">Tagesgrenze ${wahl('z-max-' + i, maxW, z.max, `data-c="zeit" data-i="${i}" data-k="max"`)}</label>` : ''}</div>`).join('')}</section>
      <section class="block"><h2>Pausen</h2><p></p><div class="felder schmal"><label class="feld"><span>Zwischen Lernblöcken</span>${wahl('pause', [[0, 'Keine'], [15, '15 Minuten'], [30, '30 Minuten'], [45, '45 Minuten']], s.pause, 'data-c="pause"')}</label>
        <div class="feld"><span>Mittagspause</span><label class="haken"><input type="checkbox" id="m-an" data-c="mittag" data-k="an"${s.mittag.an ? ' checked' : ''}>Freihalten</label></div>
        ${s.mittag.an ? `<label class="feld kurz"><span>Von</span><input type="time" step="900" id="m-von" data-c="mittag" data-k="von" value="${s.mittag.von}"></label><label class="feld kurz"><span>Bis</span><input type="time" step="900" id="m-bis" data-c="mittag" data-k="bis" value="${s.mittag.bis}"></label>` : ''}</div></section>
      <section class="block"><h2>Ferien und freie Tage</h2><p>Für jeden Zeitraum entscheidest du, ob Veranstaltungen ausfallen und ob du lernfrei haben willst.</p><div class="freiliste">${[...s.frei].sort((a, b) => a.von < b.von ? -1 : 1).map(f => `<button data-a="bearbeiten" data-art="frei" data-id="${f.id}"><b>${esc(f.titel)}</b><span>${mittel(K.tag(f.von))} – ${mittel(K.tag(f.bis))}</span><span class="leise">${[f.termine && 'keine Veranstaltungen', f.lernen ? 'lernfrei' : 'Lernen möglich'].filter(Boolean).join(', ')}</span></button>`).join('')}</div><button class="knopf" data-a="neu" data-art="frei">Zeitraum hinzufügen</button></section>`;
  },

  einstellungen(s) {
    return kopf('Einstellungen', '')
      + `<section class="block"><h2>Darstellung</h2><p>Gilt nur für dieses Gerät.</p><div class="designwahl">${seg('design', [['hell', 'Hell'], ['dunkel', 'Dunkel'], ['auto', 'Automatisch']], Design.wert, 'data-c="design"', 'Darstellung')}</div>${Design.wert === 'auto' ? '<p class="nachsatz">Richtet sich nach der Einstellung deines Geräts.</p>' : ''}</section>
      <section class="block" id="daten"><h2>Semester und Daten</h2><p>${esc(s.name)}, Vorlesungszeit vom ${voll(K.tag(s.von))} bis ${voll(K.tag(s.bis))}. ${{ mac: 'Alles wird automatisch auf diesem Mac gespeichert.', db: 'Alles wird automatisch privat in deinem Claude-Konto gespeichert.', browser: installiert ? 'Alles wird automatisch nur auf diesem Gerät gespeichert.' : 'Alles wird nur in diesem Browser gespeichert.' }[Speicher.art]} Mit einem gespeicherten Plan überträgst du deine Daten auf ein anderes Gerät.</p>
        <div class="reihe"><button class="knopf" data-a="semester-aendern">Semester bearbeiten</button><button class="knopf" data-a="semester-neu">Neues Semester</button><button class="knopf" data-a="sichern">Plan speichern</button><button class="knopf" data-a="laden">Plan laden</button></div></section>
      <section class="block"><h2>Einführung</h2><p>Zeigt noch einmal Schritt für Schritt, wie der Semesterplaner funktioniert.</p><button class="knopf" data-a="intro" data-n="1">Einführung ansehen</button></section>
      <section class="block"><h2>Plan löschen</h2><p>Entfernt „${esc(s.name)}“ mit allen Veranstaltungen, Prüfungen, Lernzeiten und Lernblöcken.${Z.semester.length > 1 ? ' Deine anderen Semester bleiben erhalten.' : ''}</p><button class="knopf weg rand" data-a="plan-loeschen">Plan löschen</button></section>`;
  },

  plan(s) {
    const h = K.heute(), hatPlan = s.bloecke.length;
    const knoepfe = `<button class="knopf ${!hatPlan || s.veraltet ? 'haupt' : ''}" data-a="planen">${hatPlan ? 'Neu planen' : 'Lernplan erstellen'}</button>` + (hatPlan ? `<button class="knopf ${s.veraltet ? '' : 'haupt'}" data-a="export">In Kalender exportieren</button>` : '');
    if (!hatPlan && !s.veranstaltungen.length && !s.pruefungen.length) return kopf('Lernplan', '') + `<div class="leer"><h2>Hier entsteht dein Lernplan</h2><p>Dafür braucht es mindestens eine Prüfung oder eine Veranstaltung mit Nachbereitung.</p><button class="knopf haupt" data-a="gehe" data-z="pruefungen">Zu den Prüfungen</button></div>`;
    const kommend = s.bloecke.filter(b => K.tag(b.datum) >= h).reduce((x, b) => x + b.dauer, 0);
    let aus = kopf('Lernplan', hatPlan ? `${std(kommend)} Lernzeit liegen vor dir. ${innerWidth > 800 ? "Ziehe Blöcke an eine andere Stelle oder klicke sie an, um sie zu ändern." : "Tippe einen Block an, um ihn zu ändern."}` : 'Deine Termine stehen. Jetzt fehlen nur noch die Lernblöcke.', knoepfe);
    if (s.veraltet) aus += '<div class="hinweis"><span>Seit der letzten Planung hat sich etwas geändert. „Neu planen“ verteilt offene Blöcke neu; Abgehaktes und selbst Verschobenes bleibt.</span></div>';
    else if (s.warnungen?.length) aus += `<div class="hinweis"><ul>${s.warnungen.map(w => `<li>${esc(w.text)}</li>`).join('')}</ul></div>`;
    return aus + band(s, h) + wochenansicht(s, h);
  },
};

function band(s, h) {
  const tage = [K.tag(s.von), K.tag(s.bis), ...s.pruefungen.filter(p => p.datum).map(p => K.tag(p.datum)), ...(s.bloecke.length ? [K.tag(s.bloecke[0].datum), K.tag(s.bloecke.at(-1).datum)] : [])];
  const a = K.montag(Math.min(...tage)), b = K.montag(Math.max(...tage)), w = new Map();
  for (const x of s.bloecke) { const m = K.montag(K.tag(x.datum)); w.set(m, (w.get(m) || 0) + x.dauer); }
  const top = Math.max(600, ...w.values());
  let aus = '<div class="band" role="group" aria-label="Lernzeit pro Woche">';
  for (let m = a; m <= b; m += 7) {
    const min = w.get(m) || 0, p = s.pruefungen.filter(p => p.datum && K.montag(K.tag(p.datum)) === m), t = `Woche ab ${kurz(m)}: ${std(min)} Lernen${p.length ? ', ' + p.map(x => x.titel).join(', ') : ''}`;
    aus += `<button data-a="woche" data-w="${m}" title="${esc(t)}" aria-label="${esc(t)}"${m === woche ? ' aria-current="true"' : ''} class="${m === K.montag(h) ? 'jetzt' : ''}"><span class="pkt">${p.map(() => '<i></i>').join('')}</span><span class="saeule" style="--h:${Math.round(100 * min / top)}%"></span><span class="lbl">${K.kw(m)}</span></button>`;
  }
  return aus + '</div>';
}

/** Verteilt gleichzeitige Einträge nebeneinander. */
function spuren(l) {
  l.sort((a, b) => a.von - b.von || b.bis - a.bis);
  let gruppe = [], ende = -1; const fertig = () => { const n = Math.max(0, ...gruppe.map(e => e.spur)) + 1; for (const e of gruppe) e.n = n; gruppe = []; };
  for (const e of l) {
    if (e.von >= ende) fertig();
    const belegt = new Set(gruppe.filter(g => g.bis > e.von).map(g => g.spur)); e.spur = 0; while (belegt.has(e.spur)) e.spur++;
    gruppe.push(e); ende = Math.max(ende, e.bis);
  }
  fertig(); return l;
}

function wochenansicht(s, h) {
  const f = K.feste(s), tage = [0, 1, 2, 3, 4, 5, 6].map(i => woche + i), daten = tage.map(d => amTag(s, f, d));
  const alle = daten.flat().filter(e => e.von != null), a = Math.floor(Math.min(9 * 60, ...alle.map(e => e.von)) / 60), b = Math.ceil(Math.max(18 * 60, ...alle.map(e => Math.max(e.bis, e.von + 30))) / 60);
  const std_ = 50, hoehe = (b - a) * std_, y = m => (m - a * 60) / 60 * std_, spanne = teile(woche).m === teile(woche + 6).m ? `${teile(woche).t}. – ${voll(woche + 6)}` : `${kurz(woche)} – ${voll(woche + 6)}`;
  let aus = `<div class="wochenkopf"><h2>KW ${K.kw(woche)}, ${spanne}</h2>
    <div class="reihe"><button class="knopf rund" data-a="woche" data-w="${woche - 7}" aria-label="Vorige Woche">‹</button><button class="knopf" data-a="woche" data-w="${K.montag(h)}">Heute</button><button class="knopf rund" data-a="woche" data-w="${woche + 7}" aria-label="Nächste Woche">›</button><button class="knopf" data-a="block-neu">Lernblock hinzufügen</button></div></div>`;
  aus += `<div class="woche" style="--hoehe:${hoehe}px;--std:${std_}px" data-ab="${a * 60}" data-std="${std_}"><div class="th"></div>${tage.map((d, i) => `<div class="th${d === h ? ' heute' : ''}">${K.TAGE[i].slice(0, 2)}<b>${teile(d).t}</b>${daten[i].filter(e => e.von == null).map(e => `<button data-a="bearbeiten" data-art="pruefung" data-id="${e.ref.id}">${K.ABGABE.has(e.ref.art) ? 'Abgabe: ' : ''}${esc(e.ref.titel)}</button>`).join('')}</div>`).join('')}
    <div class="stunden">${Array.from({ length: b - a }, (_, i) => `<span style="top:${i * std_}px">${a + i}</span>`).join('')}</div>
    ${tage.map((d, i) => `<div class="spalte${K.istFrei(s, d, 'lernen') ? ' frei' : ''}" data-tag="${d}">${d === h && K.jetzt() > a * 60 && K.jetzt() < b * 60 ? `<div class="jetztlinie" style="top:${y(K.jetzt())}px"></div>` : ''}${spuren(daten[i].filter(e => e.von != null).map(e => ({ ...e, bis: Math.max(e.bis, e.von + 30) }))).map(e => {
      const r = e.typ === 'b' ? ref(s, e.b.ref) : e.ref, hh = y(e.bis) - y(e.von), ort = e.typ === 'v' ? e.termin.ort : e.typ === 'p' ? e.ref.ort : e.b.phase;
      return `<button class="ev ${e.typ}${e.b?.erledigt ? ' fertig' : ''}${e.b?.fest ? ' fest' : ''}" style="top:${y(e.von)}px;height:${hh}px;left:calc(${100 * e.spur / e.n}% + 1px);width:calc(${100 / e.n}% - 2px)" ${e.typ === 'b' ? `data-a="block" data-id="${e.b.id}"` : `data-a="bearbeiten" data-art="${e.typ === 'p' ? 'pruefung' : 'veranstaltung'}" data-id="${r.id}"`} title="${esc(`${K.uhr(e.von)}–${K.uhr(e.bis)} ${r?.titel}${ort ? ', ' + ort : ''}`)}"><b>${esc(r?.titel)}</b>${ort ? `<span>${esc(ort)}</span>` : ''}</button>`;
    }).join('')}</div>`).join('')}</div>`;
  return aus + `<div class="legende"><span style="--f:var(--g2)">Veranstaltung</span><span style="--f:var(--l3)">Lernen</span><span style="--f:var(--violett)">Prüfung</span><span style="--f:var(--weiss);--r:var(--violett)">Umrandet: von dir festgelegt</span></div><div class="agenda">${tage.map((d, i) => daten[i].length ? `<h3>${d === h ? 'Heute, ' : ''}${lang(d)}</h3><ul class="tagliste">${daten[i].map(e => zeileHtml(s, d, e)).join('')}</ul>` : '').join('') || '<p class="leise">In dieser Woche ist nichts eingetragen.</p>'}</div>`;
}

const NAV = [['heute', 'Heute'], ['veranstaltungen', 'Veranstaltungen', 'Termine'], ['pruefungen', 'Prüfungen'], ['lernzeiten', 'Lernzeiten'], ['plan', 'Lernplan'], ['einstellungen', 'Einstellungen']];
function zeichne() {
  const s = sem(), fokus = document.activeElement?.id, m = $('main'), oben = m?.scrollTop || 0, links = $('.band')?.scrollLeft, gleich = m?.dataset.z === ansicht;
  if (s && !Z.aktiv) Z.aktiv = s.id;
  const schmal = innerWidth <= 800;
  $('#app').className = Intro.seite ? 'intro' : '';
  $('#app').innerHTML = Intro.seite ? Intro.html() : `<aside class="leiste"><div class="marke">Semesterplaner</div>
    ${s ? `<label>${wahl('semwahl', [...Z.semester.map(x => [x.id, x.name]), ['neu', 'Neues Semester …']], s.id, 'data-c="semester" aria-label="Semester"')}</label>
    <nav aria-label="Bereiche">${NAV.map(([z, t, k]) => `<button id="nav-${z}" data-a="gehe" data-z="${z}"${z === ansicht ? ' aria-current="page"' : ''}>${svg(icon[z])}${schmal && k ? k : t}${s[z] ? `<i>${s[z].length || ''}</i>` : ''}</button>`).join('')}</nav>
    <div class="unten"><button data-a="sichern">Plan speichern</button><button data-a="laden">Plan laden</button></div>` : ''}</aside>
    <main data-z="${ansicht}">${safariHinweis()}${s ? A[ansicht](s) : A.start()}</main>`;
  if (gleich) { $('main').scrollTop = oben; if (links != null && $('.band')) $('.band').scrollLeft = links; }
  if (!gleich || links == null) { const b = $('.band'), c = b?.querySelector('[aria-current]'); if (c) b.scrollLeft = c.offsetLeft - b.clientWidth / 2; }
  if (fokus && !dlg) document.getElementById(fokus)?.focus({ preventScroll: true });
}

// ---------- Dialoge: D ist der bearbeitete Entwurf, Eingaben mit data-f schreiben direkt hinein ----------
const feld = (label, inhalt, hilfe = '', k = '') => `<label class="feld ${k}${/type="(date|time|number)"/.test(inhalt) ? ' kurz' : ''}"><span>${label}</span>${inhalt}${hilfe ? `<small>${hilfe}</small>` : ''}</label>`;
const ein = (f, wert, attr = '') => `<input id="d-${f.replace(/\./g, '-')}" data-f="${f}" value="${esc(wert ?? '')}" ${attr}>`;
const F = {
  semester: D => [dlg.neu ? 'Semester anlegen' : 'Semester bearbeiten', `<div class="felder">${feld('Name', ein('name', D.name, 'autocomplete="off"'), '', 'breit')}${feld('Vorlesungszeit von', ein('von', D.von, 'type="date"'))}${feld('Vorlesungszeit bis', ein('bis', D.bis, 'type="date"'))}</div><p class="leise">Die genauen Tage unterscheiden sich je nach Hochschule. Prüfungen dürfen auch danach liegen.</p>
    ${dlg.neu && D.von.slice(5) > '08' ? `<label class="haken"><input type="checkbox" id="d-weihnacht" data-f="weihnacht"${D.weihnacht ? ' checked' : ''}>Vom 24.12. bis 6.1. keine Veranstaltungen (Lernen bleibt möglich)</label>` : ''}`],

  veranstaltung: D => [dlg.neu ? 'Veranstaltung hinzufügen' : 'Veranstaltung bearbeiten', `<div class="felder">${feld('Titel', ein('titel', D.titel, 'autocomplete="off" placeholder="z. B. Statistik I"'), '', 'breit')}${feld('Art', wahl('d-art', V_ARTEN.map(a => [a, a]), D.art, 'data-f="art"'))}${feld('Dozent/in', ein('person', D.person, 'autocomplete="off" placeholder="optional"'))}</div>
    <h3>Termine</h3>${D.termine.map((t, i) => `<div class="termin">${feld('Rhythmus', wahl(`d-r-${i}`, [['w', 'Wöchentlich'], ['2w', 'Alle 2 Wochen'], ['einmal', 'Einmalig']], t.rhythmus, `data-f="termine.${i}.rhythmus" data-neu`), '', 'halb')}
      ${t.rhythmus === 'w' ? feld('Wochentag', wahl(`d-t-${i}`, K.TAGE.map((x, k) => [k, x]), t.tag, `data-f="termine.${i}.tag" data-zahl`), '', 'halb') : feld(t.rhythmus === '2w' ? 'Erster Termin' : 'Datum', ein(`termine.${i}.datum`, t.datum, 'type="date"'), '', 'halb')}
      ${feld('Von', ein(`termine.${i}.von`, t.von, 'type="time"'))}${feld('Bis', ein(`termine.${i}.bis`, t.bis, 'type="time"'))}${feld('Raum', ein(`termine.${i}.ort`, t.ort, 'autocomplete="off" placeholder="optional"'), '', 'ganz')}
      ${D.termine.length > 1 ? `<button type="button" class="knopf weg voll" data-a="termin-weg" data-i="${i}">Termin entfernen</button>` : ''}</div>`).join('')}
    <div><button type="button" class="knopf gruen" data-a="termin-neu">Weiterer Termin</button></div>
    ${feld('Vor- und Nachbereitung pro Woche', wahl('d-nach', [0, .5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8].map(x => [x, x ? String(x).replace('.', ',') + ' Std.' : 'Keine']), D.nachbereitung, 'data-f="nachbereitung" data-zahl'), 'Wird in den Tagen nach der Veranstaltung eingeplant.')}`],

  pruefung(D) {
    const i = K.INTENSITAET[D.intens], abg = K.ABGABE.has(D.art), s = sem();
    return [dlg.neu ? 'Prüfung hinzufügen' : 'Prüfung bearbeiten', `<div class="felder">${feld('Titel', ein('titel', D.titel, 'autocomplete="off" placeholder="z. B. Statistik I"'), '', 'breit')}${feld('Art', wahl('d-art', P_ARTEN.map(a => [a, a]), D.art, 'data-f="art" data-neu'))}${feld('Gehört zu', wahl('d-vid', [['', 'Keiner Veranstaltung'], ...s.veranstaltungen.map(v => [v.id, v.titel])], D.vid, 'data-f="vid"'))}
      ${feld(abg ? 'Abgabe am' : 'Datum', ein('datum', D.datum, 'type="date" data-neu'))}${feld('Uhrzeit', ein('zeit', D.zeit, 'type="time"'), 'optional')}${abg ? '' : feld('Dauer in Minuten', ein('dauer', D.dauer, 'type="number" min="5" max="600" step="5" data-zahl'))}${feld('Ort', ein('ort', D.ort, 'autocomplete="off" placeholder="optional"'))}</div>
      <div class="gewicht"><div class="feld"><span>Wichtigkeit: ${stufenwert('d-wichtig', 'wichtig', D.wichtig)}</span>${schieber('d-wichtig', 'wichtig', D.wichtig, 'data-f="wichtig" data-zahl data-neu', 'Wichtigkeit')}${enden('wichtig')}<small>Je wichtiger, desto mehr deiner Lernzeit bekommt diese Prüfung.</small></div>
      <div class="feld"><span>Intensität: ${stufenwert('d-intens', 'intens', D.intens)}</span>${schieber('d-intens', 'intens', D.intens, 'data-f="intens" data-zahl data-neu', 'Intensität')}${enden('intens')}<small>Blöcke von meist ${i.block} Minuten. Je intensiver, desto größer der Anteil an deiner Lernzeit.</small></div>
      <div class="feld"><span>Verlauf</span>${seg('d-verlauf', WAHL_V, D.verlauf, 'data-f="verlauf" data-neu', 'Verlauf')}<small>${{ gleich: 'Von Anfang an gleich stark.', steigend: 'Ruhig anfangen, zur Prüfung hin mehr.', endspurt: 'Anfangs wenig, kurz vor der Prüfung sehr viel.' }[D.verlauf]} Wirkt, wenn sich mehrere Prüfungen die Lernzeit teilen.</small></div></div>
      <div class="felder">${feld('Lernbeginn', ein('beginn', D.beginn, 'type="date"'), 'Leer: 6 Wochen vorher, bei freier Zeit früher')}${feld('Zielstunden', ein('ziel', D.ziel, 'type="number" min="1" max="999" step="1" data-zahl placeholder="automatisch"'), 'Leer: füllt deine Lernzeit nach Gewichtung')}</div>`];
  },

  frei: D => [dlg.neu ? 'Freien Zeitraum hinzufügen' : 'Freien Zeitraum bearbeiten', `<div class="felder">${feld('Bezeichnung', ein('titel', D.titel, 'autocomplete="off" placeholder="z. B. Urlaub"'), '', 'breit')}${feld('Erster Tag', ein('von', D.von, 'type="date"'))}${feld('Letzter Tag', ein('bis', D.bis, 'type="date"'))}</div>
    <div><label class="haken"><input type="checkbox" id="d-termine" data-f="termine"${D.termine ? ' checked' : ''}>Veranstaltungen fallen aus</label><label class="haken"><input type="checkbox" id="d-lernen" data-f="lernen"${D.lernen ? ' checked' : ''}>Lernfrei, keine Lernblöcke einplanen</label></div>`],

  block(D) {
    const s = sem(), gruppen = [...s.pruefungen.map(p => [p.id, `${p.titel} (${p.art})`]), ...s.veranstaltungen.map(v => [v.id, `${v.titel} (Nachbereitung)`])];
    return [dlg.neu ? 'Lernblock hinzufügen' : esc(ref(s, D.ref)?.titel || 'Lernblock'), `${dlg.neu ? feld('Wofür', wahl('d-ref', gruppen, D.ref, 'data-f="ref"')) : `<p class="leise">${esc(D.phase)}</p>`}
      <div class="felder">${feld('Datum', ein('datum', D.datum, 'type="date"'))}${feld('Beginn', ein('zeit', D.zeit, 'type="time"'))}${feld('Dauer', wahl('d-dauer', [...new Set([15, 30, 45, 60, 75, 90, 105, 120, 150, 180, D.dauer])].sort((a, b) => a - b).map(x => [x, x + ' Minuten']), D.dauer, 'data-f="dauer" data-zahl'))}</div>
      <label class="haken"><input type="checkbox" id="d-erledigt" data-f="erledigt"${D.erledigt ? ' checked' : ''}>Erledigt</label><label class="haken"><input type="checkbox" id="d-fest" data-f="fest"${D.fest ? ' checked' : ''}>Beim Neuplanen an dieser Stelle lassen</label>`];
  },

  export(D) {
    const s = sem(), kreuz = (k, t) => `<label class="haken"><input type="checkbox" id="d-${k}" data-f="${k}" data-neu${D[k] ? ' checked' : ''}>${t}</label>`;
    const n = K.ics(s, { ...D, ab: K.heute() }).anzahl; dlg.leer = !n;
    return ['In Kalender exportieren', `<div>${kreuz('bloecke', 'Lernblöcke ab heute')}${kreuz('veranstaltungen', 'Veranstaltungen als Serientermine')}${kreuz('pruefungen', 'Prüfungen und Abgaben')}</div>
      <div class="felder">${feld('Erinnerung vor Lernblöcken', wahl('d-erinnern', [[0, 'Keine'], [5, '5 Minuten'], [10, '10 Minuten'], [15, '15 Minuten'], [30, '30 Minuten']], D.erinnern, 'data-f="erinnern" data-zahl'))}</div>
      ${kreuz('pruefungErinnern', 'Eine Woche und einen Tag vor Prüfungen erinnern')}
      ${s.veraltet ? '<p class="fehler">Der Plan ist nicht auf dem neuesten Stand. Plane am besten zuerst neu.</p>' : ''}
      <p class="leise">Die Datei enthält ${mehr(n, 'Kalendereintrag', 'Kalendereinträge')}. Tipp: Wähle beim Import einen eigenen Kalender, etwa „Studium“. Wenn du später neu planst, löschst du nur diesen und importierst frisch, ohne doppelte Termine.</p>`];
  },
  loeschen: () => ['Plan löschen', `<p><b>Bist du dir sicher, dass du diesen Semesterplan löschen möchtest?</b></p><p class="leise">„${esc(sem().name)}“ wird mit allen Veranstaltungen, Prüfungen und Lernblöcken gelöscht.</p>`],
};
const FUSS = {
  export: () => `<button type="button" class="knopf" data-a="zu">Abbrechen</button><span class="platz"></span>${mac ? '<button type="button" class="knopf" data-a="ics-datei">Als .ics-Datei sichern</button><button class="knopf haupt">In Kalender öffnen</button>' : '<button class="knopf haupt">.ics-Datei sichern</button>'}`,
  loeschen: () => '<button type="button" class="knopf" data-a="zu">Abbrechen</button><span class="platz"></span><button class="knopf gefahr">Plan löschen</button>',
};

function oeffne(art, D, istNeu = false) { dlg = { art, D: JSON.parse(JSON.stringify(D)), neu: istNeu, fehler: '' }; zeichneDlg(); }
function zeichneDlg() {
  const el = $('#dlg');
  if (!dlg) { if (el.open) el.close(); el.innerHTML = ''; return; }
  const fokus = el.contains(document.activeElement) ? document.activeElement.id : null, oben = el.querySelector('.inhalt')?.scrollTop || 0;
  const [titel, inhalt] = F[dlg.art](dlg.D), weg = !dlg.neu && ['veranstaltung', 'pruefung', 'frei', 'block', 'semester'].includes(dlg.art);
  el.innerHTML = `<form novalidate><header><h2 id="dlg-titel">${titel}</h2></header><div class="inhalt">${dlg.fehler ? `<p class="fehler" role="alert">${esc(dlg.fehler)}</p>` : ''}${inhalt}</div><footer>${FUSS[dlg.art] ? FUSS[dlg.art]() : `${weg ? '<button type="button" class="knopf weg" data-a="entfernen">Löschen</button>' : ''}<span class="platz"></span><button type="button" class="knopf" data-a="zu">Abbrechen</button><button class="knopf haupt">Sichern</button>`}</footer></form>`;
  if (!el.open) el.showModal();
  el.querySelector('.inhalt').scrollTop = dlg.fehler ? 0 : oben;
  (fokus ? document.getElementById(fokus) : dlg.neu ? el.querySelector('input') : null)?.focus({ preventScroll: true });
}

const PRUEFE = {
  semester: D => !D.name.trim() ? 'Gib dem Semester einen Namen.' : !D.von || !D.bis ? 'Trage Beginn und Ende der Vorlesungszeit ein.' : D.von >= D.bis ? 'Das Ende muss nach dem Beginn liegen.' : K.tag(D.bis) - K.tag(D.von) > 400 ? 'Die Vorlesungszeit darf höchstens ein Jahr dauern.' : '',
  veranstaltung: D => !D.titel.trim() ? 'Gib der Veranstaltung einen Titel.' : D.termine.some(t => !t.von || !t.bis) ? 'Trage für jeden Termin Beginn und Ende ein.' : D.termine.some(t => t.von >= t.bis) ? 'Ein Termin endet vor seinem Beginn.' : D.termine.some(t => t.rhythmus !== 'w' && !t.datum) ? 'Bei einem Termin fehlt das Datum.' : '',
  pruefung: D => !D.titel.trim() ? 'Gib der Prüfung einen Titel.' : !D.datum ? 'Trage das Datum ein.' : D.beginn && D.beginn >= D.datum ? 'Der Lernbeginn muss vor der Prüfung liegen.' : D.ziel != null && !(D.ziel > 0) ? 'Die Zielstunden müssen größer als 0 sein.' : !K.ABGABE.has(D.art) && !(D.dauer > 0) ? 'Trage eine Dauer ein.' : '',
  frei: D => !D.von || !D.bis ? 'Trage den ersten und letzten Tag ein.' : D.von > D.bis ? 'Der letzte Tag liegt vor dem ersten.' : '',
  block: D => !D.ref ? 'Lege zuerst eine Prüfung oder Veranstaltung an.' : !D.datum || !D.zeit ? 'Trage Datum und Beginn ein.' : K.min(D.zeit) + D.dauer > 1440 ? 'Der Block muss vor Mitternacht enden.' : '',
};
const LISTE = { veranstaltung: 'veranstaltungen', pruefung: 'pruefungen', frei: 'frei' };

function absenden() {
  const { art, D, neu: istNeu } = dlg;
  if (art === 'export') return exportiere(mac ? 'kalender' : 'sichern');
  if (art === 'loeschen') { const id = Z.aktiv; schliesse(); return aendere(() => { Z.semester = Z.semester.filter(s => s.id !== id); Z.aktiv = Z.semester.at(-1)?.id || null; ansicht = 'heute'; }, { plan: false, zurueck: 'Plan gelöscht' }); }
  if ((dlg.fehler = PRUEFE[art](D))) return zeichneDlg();
  schliesse();
  if (art === 'semester') {
    if (!istNeu) return aendere(() => Object.assign(sem(), { name: D.name.trim(), von: D.von, bis: D.bis }));
    const j = D.von.slice(0, 4), s = neuesSemester({ name: D.name.trim(), von: D.von, bis: D.bis });
    if (D.weihnacht && D.von.slice(5) > '08') s.frei.push({ id: K.neueId(), titel: 'Weihnachtspause', von: `${j}-12-24`, bis: `${+j + 1}-01-06`, termine: true, lernen: false });
    return aendere(() => { Z.semester.push(s); Z.aktiv = s.id; ansicht = 'veranstaltungen'; }, { plan: false });
  }
  if (art === 'block') return aendere(() => {
    const s = sem(), alt = s.bloecke.find(b => b.id === D.id), von = K.min(D.zeit), b = { id: D.id, datum: D.datum, von, dauer: D.dauer, ref: D.ref, art: s.pruefungen.some(p => p.id === D.ref) ? 'p' : 'v', phase: D.phase || 'Vor- und nachbereiten', erledigt: D.erledigt, fest: D.fest || (!!alt && (alt.datum !== D.datum || alt.von !== von || alt.dauer !== D.dauer)) };
    s.bloecke = [...s.bloecke.filter(x => x.id !== D.id), b]; ordne(s);
  }, { plan: false });
  aendere(() => {
    if (art !== 'veranstaltung' || D.titel) D.titel = D.titel.trim() || 'Freie Tage';
    const s = sem(), l = s[LISTE[art]], i = l.findIndex(x => x.id === D.id);
    if (i < 0) l.push(D); else l[i] = D;
  });
}
const ordne = s => { s.bloecke.sort((a, b) => a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.von - b.von); K.phasen(s, s.bloecke); };
const schliesse = () => { dlg = null; zeichneDlg(); };

// ---------- Dateien ----------
async function datei(name, inhalt, typ, modus) {
  if (mac) return mac.postMessage(JSON.stringify({ t: 'datei', name, inhalt, modus }));
  if (window.claude?.use) {
    const d = await window.claude.use('downloads');
    if (d) { try { await d.save({ filename: name, data: new Blob([inhalt], { type: typ }) }); } catch { melde('Die Datei wurde nicht gesichert.'); } return; }
  }
  // Auf iPhone und iPad führt der Weg über das Teilen-Menü (In Dateien sichern, Mail, AirDrop …)
  if (ios && navigator.canShare) {
    const f = new File([inhalt], name, { type: typ });
    if (navigator.canShare({ files: [f] })) { try { await navigator.share({ files: [f] }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([inhalt], { type: typ })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const dateiname = s => s.replace(/[\/\\:*?"<>|]+/g, '-').trim() || 'Semester';
function exportiere(modus) {
  const s = sem(), D = dlg.D, r = K.ics(s, { ...D, ab: K.heute() });
  if (!r.anzahl) { dlg.fehler = 'Wähle mindestens eine Art von Einträgen aus.'; return zeichneDlg(); }
  schliesse(); aendere(() => { s.export = D; }, { plan: false });
  datei(`${dateiname(s.name)}.ics`, r.text, 'text/calendar', modus);
}
function einspielen(text) {
  let n; try { n = JSON.parse(text); } catch {}
  const gut = s => s && typeof s.id === 'string' && /^[\w-]+$/.test(s.id) && typeof s.name === 'string' && /^\d{4}-\d\d-\d\d$/.test(s.von) && /^\d{4}-\d\d-\d\d$/.test(s.bis) && ['veranstaltungen', 'pruefungen', 'frei', 'bloecke', 'zeiten'].every(k => Array.isArray(s[k])) && s.zeiten.length === 7
    && !/"(id|vid|ref|von|bis|datum|zeit|beginn)":"[^"]*[^\w:"-][^"]*"/.test(JSON.stringify([s.veranstaltungen, s.pruefungen, s.frei, s.bloecke, s.zeiten, s.mittag]))
    && s.pruefungen.every(p => K.INTENSITAET[p.intens] && K.VERLAUF[p.verlauf] && WICHTIG_TEXT[p.wichtig]) && s.veranstaltungen.every(v => Array.isArray(v.termine));
  if (!Array.isArray(n?.semester) || !n.semester.length || !n.semester.every(gut)) return melde('Das ist kein Plan aus dem Semesterplaner.');
  n.semester.forEach(auffrischen);
  Intro.seite = 0; Intro.merke();
  aendere(() => { const ids = new Set(n.semester.map(s => s.id)); Z.semester = [...Z.semester.filter(s => !ids.has(s.id)), ...n.semester.map(s => neuesSemester(s))]; Z.aktiv = ids.has(n.aktiv) ? n.aktiv : n.semester[0].id; ansicht = 'heute'; }, { plan: false, zurueck: `${mehr(n.semester.length, 'Semester', 'Semester')} geladen` });
}
window.Semesterplaner = { geladen: einspielen, melde };   // wird von der Mac-App aufgerufen

// ---------- Aktionen ----------
const T = {
  gehe: d => { ansicht = d.z; zeichne(); $('main').scrollTop = 0; },
  intro: d => Intro.gehe(+d.n),
  woche: d => { woche = +d.w; zeichne(); },
  neu: d => oeffne(d.art, neu[d.art](sem()), true),
  bearbeiten: d => oeffne(d.art, sem()[LISTE[d.art]].find(x => x.id === d.id)),
  block: d => { const b = sem().bloecke.find(x => x.id === d.id); oeffne('block', { ...b, zeit: K.uhr(b.von) }); },
  'block-neu': () => { const s = sem(), h = K.heute(); oeffne('block', { id: K.neueId(), ref: s.pruefungen[0]?.id || s.veranstaltungen[0]?.id, datum: K.iso(h >= woche && h < woche + 7 ? h : woche), zeit: '16:00', dauer: 60, erledigt: false, fest: true }, true); },
  erledigt: d => aendere(() => { const b = sem().bloecke.find(x => x.id === d.id); b.erledigt = !b.erledigt; }, { plan: false }),
  zu: schliesse,
  entfernen: () => {
    const { art, D } = dlg;
    if (art === 'semester') return oeffne('loeschen', {});
    schliesse();
    if (art === 'block') return aendere(() => { const s = sem(); s.bloecke = s.bloecke.filter(b => b.id !== D.id); ordne(s); }, { plan: false, zurueck: 'Lernblock gelöscht' });
    aendere(() => { const s = sem(); s[LISTE[art]] = s[LISTE[art]].filter(x => x.id !== D.id); s.bloecke = s.bloecke.filter(b => b.ref !== D.id); for (const p of s.pruefungen) if (p.vid === D.id) p.vid = ''; }, { zurueck: `„${D.titel}“ gelöscht` });
  },
  'termin-neu': () => { dlg.D.termine.push({ ...neuerTermin(sem()), tag: Math.min(4, dlg.D.termine.at(-1).tag + 1) }); zeichneDlg(); },
  'termin-weg': d => { dlg.D.termine.splice(+d.i, 1); zeichneDlg(); },
  'plan-loeschen': () => oeffne('loeschen', {}),
  'semester-neu': () => oeffne('semester', { ...semesterVorschlag(), weihnacht: true }, true),
  'semester-aendern': () => { const { name, von, bis } = sem(); oeffne('semester', { name, von, bis }); },
  beispiel: () => aendere(() => { const s = beispiel(), r = K.planen(s); s.bloecke = r.bloecke; s.warnungen = r.warnungen; Z.semester.push(s); Z.aktiv = s.id; ansicht = 'plan'; }, { plan: false }),
  planen: () => {
    let n = 0;
    aendere(() => { const s = sem(), r = K.planen(s); s.bloecke = r.bloecke; s.warnungen = r.warnungen; s.veraltet = false; n = r.bloecke.filter(b => K.tag(b.datum) >= K.heute()).length; const e = r.bloecke.find(b => K.tag(b.datum) >= K.heute()); if (e && !r.bloecke.some(b => K.montag(K.tag(b.datum)) === woche)) woche = K.montag(K.tag(e.datum)); }, { plan: false, zurueck: 'Neu geplant' });
    if (!n) melde('Es gibt nichts zu planen. Trage eine kommende Prüfung ein und prüfe deine Lernzeiten.');
    else melde(`${mehr(n, 'Lernblock', 'Lernblöcke')} geplant`, 'Rückgängig', 'rueckgaengig');
  },
  export: () => oeffne('export', sem().export),
  'ics-datei': () => exportiere('sichern'),
  sichern: () => datei(`Semesterplaner ${K.iso(K.heute())}.json`, JSON.stringify(Z), 'application/json', 'sichern'),
  laden: () => {
    if (mac) return mac.postMessage(JSON.stringify({ t: 'oeffnen' }));
    const i = document.createElement('input'); i.type = 'file'; i.accept = '.json,application/json'; i.onchange = async () => i.files[0] && einspielen(await i.files[0].text()); i.hidden = true; document.body.append(i); i.click(); setTimeout(() => i.remove(), 600000);
  },
  rueckgaengig: () => { if (!vorher) return; Z = JSON.parse(vorher); vorher = null; $('#toast').classList.remove('da'); Speicher.sichern(); zeichne(); },
  nochmal: () => start({}),
};
const C = {   // Änderungen direkt in den Ansichten
  semester: (e, d) => { if (e.value === 'neu') { e.value = Z.aktiv; return T['semester-neu'](); } aendere(() => { Z.aktiv = e.value; }, { plan: false }); },
  regler: (e, d) => aendere(() => { sem().pruefungen.find(p => p.id === d.id)[d.k] = d.k === 'verlauf' ? e.value : +e.value; }),
  zeit: (e, d) => {
    const z = sem().zeiten[+d.i], w = d.k === 'an' ? e.checked : d.k === 'max' ? +e.value : e.value, n = { ...z, [d.k]: w };
    if (!n.von || !n.bis || n.von >= n.bis) { melde('Das Ende muss nach dem Beginn liegen.'); return zeichne(); }
    aendere(() => { Object.assign(z, n); });
  },
  design: e => { Design.setze(e.value); zeichne(); },
  pause: e => aendere(() => { sem().pause = +e.value; }),
  mittag: (e, d) => { const n = { ...sem().mittag, [d.k]: d.k === 'an' ? e.checked : e.value }; if (!n.von || !n.bis || n.von >= n.bis) { melde('Das Ende muss nach dem Beginn liegen.'); return zeichne(); } aendere(() => { sem().mittag = n; }); },
};

document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !gesperrt) T[b.dataset.a](b.dataset); });
document.addEventListener('change', e => {
  const d = e.target.dataset;
  if (d.c) return C[d.c](e.target, d);
  if (d.f && 'neu' in d) zeichneDlg();
});
document.addEventListener('input', e => {
  const r = e.target;
  if (r.dataset.stufen) {   // Regler beim Ziehen mitführen; neu gezeichnet wird erst beim Loslassen
    const t = STUFEN[r.dataset.stufen];
    r.parentElement.style.setProperty('--f', (r.value - 1) / (t.length - 1));
    r.parentElement.querySelectorAll('i').forEach((p, i) => p.classList.toggle('an', i < r.value));
    r.setAttribute('aria-valuetext', document.getElementById(r.id + '-wert').textContent = t[r.value - 1]);
  }
  const el = e.target, f = el.dataset.f; if (!f || !dlg) return;
  const weg = f.split('.'), k = weg.pop(), o = weg.reduce((x, n) => x[n], dlg.D);
  o[k] = el.type === 'checkbox' ? el.checked : 'zahl' in el.dataset ? (el.value === '' ? null : +el.value) : el.value;
});
$('#dlg').addEventListener('submit', e => { e.preventDefault(); absenden(); });
$('#dlg').addEventListener('close', () => { if (dlg && !$('#dlg').open) dlg = null; });
document.addEventListener('keydown', e => {
  if (Intro.seite) { const w = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (w && Intro.seite + w <= Intro.seiten.length) Intro.gehe(Intro.seite + w); return; }
  if (dlg || !sem() || /INPUT|SELECT/.test(e.target.tagName)) return;
  if ((e.metaKey || e.ctrlKey) && e.key === 'z' && vorher) { e.preventDefault(); T.rueckgaengig(); }
  else if (ansicht === 'plan' && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { woche += e.key === 'ArrowLeft' ? -7 : 7; zeichne(); }
});

// In der Einführung am Handy wischen
let wisch = null;
document.addEventListener('touchstart', e => { wisch = Intro.seite && e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true });
document.addEventListener('touchend', e => {
  if (!wisch || !Intro.seite) return;
  const x = e.changedTouches[0].clientX - wisch[0], y = e.changedTouches[0].clientY - wisch[1], n = Intro.seite + (x < 0 ? 1 : -1); wisch = null;
  if (Math.abs(x) > 60 && Math.abs(x) > 2 * Math.abs(y) && n <= Intro.seiten.length) Intro.gehe(n);
});

// Lernblöcke im Wochenkalender ziehen
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('.ev.b'); if (!el || e.button) return;
  const w = el.closest('.woche'), std_ = +w.dataset.std, ab = +w.dataset.ab, b = sem().bloecke.find(x => x.id === el.dataset.id), r = el.getBoundingClientRect(), dy = e.clientY - r.top, x0 = e.clientX, y0 = e.clientY;
  let ziel = null;
  const zieh = m => {
    if (!ziel && Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
    const sp = [...w.querySelectorAll('.spalte')], c = sp.find(s => { const q = s.getBoundingClientRect(); return m.clientX >= q.left && m.clientX < q.right; }) || ziel?.c || el.parentElement;
    const von = Math.max(ab, Math.min(1440 - b.dauer, ab + Math.round((m.clientY - dy - c.getBoundingClientRect().top) / std_ * 4) * 15));
    ziel = { c, von }; if (el.parentElement !== c) c.append(el);
    el.classList.add('zieht'); el.style.cssText = `top:${(von - ab) / 60 * std_}px;height:${b.dauer / 60 * std_}px;left:1px;width:calc(100% - 2px)`;
    el.querySelector('b').textContent = `${K.uhr(von)}–${K.uhr(von + b.dauer)}`;
  };
  const ende = u => {
    removeEventListener('pointermove', zieh); removeEventListener('pointerup', ende); removeEventListener('pointercancel', ende);
    if (!ziel) return;
    gesperrt = true; setTimeout(() => { gesperrt = false; }, 0);       // Klick nach dem Ziehen ignorieren
    if (u.type === 'pointercancel') return zeichne();
    aendere(() => { b.datum = K.iso(+ziel.c.dataset.tag); b.von = ziel.von; b.fest = true; ordne(sem()); }, { plan: false, zurueck: 'Lernblock verschoben' });
  };
  addEventListener('pointermove', zieh); addEventListener('pointerup', ende); addEventListener('pointercancel', ende);
});

let breit = innerWidth > 800;
addEventListener('resize', () => { if (breit !== innerWidth > 800) { breit = !breit; zeichne(); } });
// Nach Mitternacht oder nach Änderungen auf einem anderen Gerät frisch zeichnen
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || dlg || !$('main')) return;
  if (Speicher.art === 'db' && !Speicher.offen) { try { const n = await Speicher.ausDb(); if (n && !Speicher.offen && !dlg) { n.semester.forEach(auffrischen); Z = n; } } catch {} }
  zeichne();
});

async function start(alt = {}) {
  if (webapp) navigator.storage?.persist?.().catch(() => {});
  if (mac) document.documentElement.style.setProperty('--oben', '26px');
  try { const n = await Speicher.laden(); if (n?.semester) { n.semester.forEach(auffrischen); Z = n; } }
  catch { $('#app').innerHTML = '<div class="laden"><h2>Deine Daten sind gerade nicht erreichbar</h2><p>Prüfe die Internetverbindung.</p><p><button class="knopf haupt" data-a="nochmal">Erneut versuchen</button></p></div>'; return; }
  if (A[alt.ansicht]) ansicht = alt.ansicht; if (alt.woche) woche = alt.woche;
  if (alt.intro) Intro.seite = alt.intro;
  else if (Z.semester.length) { if (!Intro.gesehen()) Intro.merke(); }   // wer schon plant, braucht keine Begrüßung
  else if (!Intro.gesehen()) Intro.seite = 1;
  zeichne();
  if (alt.dlg && F[alt.dlg.art] && sem()) { dlg = alt.dlg; zeichneDlg(); }
}
window.claude?.hot?.snapshot?.(() => ({ ansicht, woche, dlg, intro: Intro.seite }));
if (window.claude?.hot?.ready) window.claude.hot.ready(d => start(d || {})); else start(window.claude?.hot?.data || {});
}

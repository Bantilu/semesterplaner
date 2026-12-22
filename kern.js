/* Semesterplaner – Kern: Kalenderrechnung, Lernplan, .ics-Export.
   Kein Zugriff auf die Oberfläche, damit alles einzeln testbar bleibt.
   Tage sind ganze Zahlen (Tage seit 1970), Uhrzeiten sind Minuten seit Mitternacht. */
var Kern = (() => {
  const TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

  const INTENSITAET = {
    1: { name: 'Locker', block: 45, proTag: 60 },
    2: { name: 'Normal', block: 60, proTag: 100 },
    3: { name: 'Intensiv', block: 90, proTag: 150 },
    4: { name: 'Sehr intensiv', block: 90, proTag: 210 },
  };
  const WICHTIG = { 1: 0.5, 2: 0.75, 3: 1, 4: 1.4, 5: 1.8 };
  const VERLAUF = {
    gleich: { name: 'Gleichmäßig', f: () => 0.7 },
    steigend: { name: 'Ansteigend', f: t => 0.4 + 0.6 * t },
    endspurt: { name: 'Endspurt', f: t => 0.2 + 0.9 * t * t },
  };
  // Anteile der Lernzeit: [bis 60 %, bis 85 %, Rest]
  const PHASEN = {
    'Klausur': ['Stoff erarbeiten', 'Üben', 'Wiederholen'],
    'Mündliche Prüfung': ['Stoff erarbeiten', 'Abfragen lassen', 'Wiederholen'],
    'Hausarbeit': ['Recherchieren und gliedern', 'Schreiben', 'Überarbeiten'],
    'Seminararbeit': ['Recherchieren und gliedern', 'Schreiben', 'Überarbeiten'],
    'Referat': ['Recherchieren', 'Ausarbeiten', 'Vortrag proben'],
    'Sonstige': ['Vorbereiten', 'Vertiefen', 'Abschließen'],
  };
  const GRENZEN = { 'Hausarbeit': [0.35, 0.8], 'Seminararbeit': [0.35, 0.8], 'Referat': [0.4, 0.8] };
  const ABGABE = new Set(['Hausarbeit', 'Seminararbeit']);

  // ---------- Kalenderrechnung ----------
  const tag = s => { const [j, m, d] = s.split('-').map(Number); return Date.UTC(j, m - 1, d) / 864e5; };
  const iso = n => new Date(n * 864e5).toISOString().slice(0, 10);
  const wt = n => (((n + 3) % 7) + 7) % 7;               // 0 = Montag
  const montag = n => n - wt(n);
  const min = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const uhr = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  const heute = (d = new Date()) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  const jetzt = (d = new Date()) => d.getHours() * 60 + d.getMinutes();
  const kw = n => { const do_ = montag(n) + 3; const j = new Date(do_ * 864e5).getUTCFullYear(); return Math.floor((do_ - Date.UTC(j, 0, 1) / 864e5) / 7) + 1; };
  const neueId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

  const istFrei = (sem, d, feld) => sem.frei.some(f => f[feld] && f.von && f.bis && tag(f.von) <= d && d <= tag(f.bis));

  /** Alle Tage, an denen ein Termin wirklich stattfindet (freie Zeiträume ausgenommen). */
  function vorkommen(sem, t) {
    if (t.rhythmus === 'einmal') return t.datum ? [tag(t.datum)] : [];
    const bis = tag(sem.bis), schritt = t.rhythmus === '2w' ? 14 : 7, liste = [];
    let d;
    if (t.rhythmus === '2w') { if (!t.datum) return []; d = tag(t.datum); }
    else { d = tag(sem.von); d += (t.tag - wt(d) + 7) % 7; }
    for (; d <= bis; d += schritt) if (!istFrei(sem, d, 'termine')) liste.push(d);
    return liste;
  }

  /** Map Tag → feste Termine (Veranstaltungen und Prüfungen). */
  function feste(sem) {
    const m = new Map(), leg = (d, e) => (m.get(d) || m.set(d, []).get(d)).push(e);
    for (const v of sem.veranstaltungen) for (const t of v.termine)
      for (const d of vorkommen(sem, t)) leg(d, { typ: 'v', ref: v, termin: t, von: min(t.von), bis: min(t.bis) });
    for (const p of sem.pruefungen) if (p.datum) {
      const von = p.zeit ? min(p.zeit) : null;
      const bis = von == null ? null : ABGABE.has(p.art) ? von : Math.min(1439, von + (p.dauer || 90));
      leg(tag(p.datum), { typ: 'p', ref: p, von, bis });
    }
    for (const l of m.values()) l.sort((a, b) => (a.von ?? -1) - (b.von ?? -1));
    return m;
  }

  /** Überschneidungen zwischen festen Terminen, je Paar nur einmal gemeldet. */
  function konflikte(sem, ab) {
    const gesehen = new Map();
    for (const [d, l] of [...feste(sem)].sort((a, b) => a[0] - b[0])) {
      if (d < ab) continue;
      const z = l.filter(e => e.von != null && e.bis > e.von);
      for (let i = 0; i < z.length; i++) for (let k = i + 1; k < z.length; k++)
        if (z[k].von < z[i].bis && z[i].von < z[k].bis && z[i].ref.vid !== z[k].ref.id && z[k].ref.vid !== z[i].ref.id) {   // Referat im eigenen Seminar ist kein Konflikt
          const key = [z[i], z[k]].map(e => e.ref.id + (e.termin?.id || '')).sort().join('|');
          const g = gesehen.get(key);
          if (g) g.anzahl++; else gesehen.set(key, { a: z[i].ref.titel, b: z[k].ref.titel, tag: d, anzahl: 1 });
        }
    }
    return [...gesehen.values()];
  }

  // ---------- Lernplan ----------
  const auf15 = x => Math.round(x / 15) * 15;

  /** Freie Lernfenster eines Tages: Lernzeit minus alles, was belegt ist. */
  function fenster(sem, d, belegt, ab, kuerzestes = 30) {
    const z = sem.zeiten[wt(d)];
    if (!z.an || istFrei(sem, d, 'lernen')) return [];
    let frei = [[Math.max(min(z.von), Math.ceil(ab / 15) * 15), min(z.bis)]];
    for (const [a, b] of belegt)
      frei = frei.flatMap(([x, y]) => (b <= x || a >= y) ? [[x, y]] : [[x, a], [b, y]]);
    return frei.map(([x, y]) => [Math.ceil(x / 15) * 15, Math.floor(y / 15) * 15]).filter(([x, y]) => y - x >= kuerzestes);
  }

  /** Berechnet den Lernplan. Vergangene, abgehakte und fixierte Blöcke bleiben unverändert.
      Das Zeitfenster jedes Tages (oder seine Tagesgrenze zeiten[].max, 0 = keine) wird ausgeschöpft, solange eine Prüfung ohne feste Zielstunden ansteht;
      Wichtigkeit, Intensität und Verlauf entscheiden, wie sie sich auf die Prüfungen verteilt. */
  function planen(sem, h = heute(), jetztMin = jetzt()) {
    const fest = feste(sem), pause = sem.pause ?? 15, warnungen = [];
    const refs = new Set([...sem.veranstaltungen, ...sem.pruefungen].map(x => x.id));
    const behalten = sem.bloecke.filter(b => {
      const d = tag(b.datum);
      return refs.has(b.ref) && (b.erledigt || b.fest || d < h || (d === h && b.von < jetztMin));
    });
    const zaehlt = b => b.erledigt || (b.fest && tag(b.datum) >= h);
    const neu = [], proTagBehalten = new Map();
    for (const b of behalten) { const d = tag(b.datum); (proTagBehalten.get(d) || proTagBehalten.set(d, []).get(d)).push(b); }

    // Prüfungen vorbereiten
    const ps = sem.pruefungen.filter(p => p.datum && tag(p.datum) > h).map(p => {
      const ende = tag(p.datum), beginn = Math.min(p.beginn ? tag(p.beginn) : ende - 42, ende - 1), int = INTENSITAET[p.intens];
      const angerechnet = behalten.filter(b => b.ref === p.id && zaehlt(b)).reduce((s, b) => s + b.dauer, 0);
      return {
        p, ende, beginn, frueh: !p.beginn, block: int.block, konto: 0, w: WICHTIG[p.wichtig],
        offen: p.ziel ? p.ziel * 60 - angerechnet : Infinity,
        bedarf: d => int.proTag * WICHTIG[p.wichtig] * VERLAUF[p.verlauf].f(Math.max(0, d - beginn) / Math.max(1, ende - 1 - beginn)),
      };
    });
    const start = h;
    let letzter = ps.reduce((m, x) => Math.max(m, x.ende - 1), start - 1);
    if (sem.veranstaltungen.some(v => v.nachbereitung > 0)) letzter = Math.max(letzter, tag(sem.bis) + 6);

    // Freie Fenster und Tagesbudget
    const tage = [];
    for (let d = start; d <= letzter; d++) {
      const belegt = [];
      let ganztags = false;
      for (const e of fest.get(d) || []) {
        if (e.typ === 'p' && !ABGABE.has(e.ref.art)) {
          if (e.von == null) ganztags = true; else belegt.push([0, e.bis + 60]);   // vor einer Prüfung nichts anderes lernen
        } else if (e.typ === 'v') belegt.push([e.von - 15, e.bis + 15]);
      }
      if (sem.mittag?.an) belegt.push([min(sem.mittag.von), min(sem.mittag.bis)]);
      const da = proTagBehalten.get(d) || [];
      for (const b of da) belegt.push([b.von - pause, b.von + b.dauer + pause]);
      const roh = ganztags ? [] : fenster(sem, d, belegt, d === h ? jetztMin : 0, 15), slots = roh.filter(([a, b]) => b - a >= 30);
      const summe = slots.reduce((s, [a, b]) => s + b - a, 0);
      const budget = Math.max(0, Math.min((sem.zeiten[wt(d)].max || 24) * 60 - da.reduce((s, b) => s + b.dauer, 0), summe));
      tage.push({ d, slots, roh, budget, voll: budget < 30, neu: [] });
    }

    function lege(t, ref, art, laenge, ab = 0, auchKurz = false) {
      for (let i = 0; i < t.slots.length; i++) {
        const [x, y] = t.slots[i], von = Math.max(x, Math.ceil(ab / 15) * 15);
        // Zu kurze Lücken zunächst nur nehmen, wenn mindestens 2/3 des Blocks hineinpassen.
        if (y - von < (auchKurz ? 30 : Math.max(30, laenge * 2 / 3))) continue;
        const dauer = Math.min(laenge, y - von);
        t.slots.splice(i, 1, ...[[x, Math.floor((von - pause) / 15) * 15], [Math.ceil((von + dauer + pause) / 15) * 15, y]].filter(([a, b]) => b - a >= 30));
        t.budget -= dauer;
        const b = { id: neueId(), datum: iso(t.d), von, dauer, ref, art, phase: art === 'v' ? 'Vor- und nachbereiten' : '', erledigt: false, fest: false };
        neu.push(b); t.neu.push(b);
        return dauer;
      }
      return 0;
    }

    /** Hängt 15 Minuten an einen Block des Tages an, wenn dahinter Platz ist und die Pause erhalten bleibt. */
    function verlaengere(t, x) {
      const b = t.neu.find(b => b.ref === x.p.id && b.dauer < 120 && t.roh.some(([a, e]) => a <= b.von && b.von + b.dauer + 15 <= e)
        && t.neu.every(n => n.von <= b.von || n.von >= b.von + b.dauer + 15 + pause));
      if (!b) return false;
      b.dauer += 15; t.budget -= 15; x.konto -= 15; return true;
    }

    // Nachbereitung: Wochenstunden auf die Termine der Woche verteilen, je höchstens 6 Tage später
    const nach = [];
    for (const v of sem.veranstaltungen) if (v.nachbereitung > 0) {
      const wochen = new Map();
      for (const t of v.termine) for (const d of vorkommen(sem, t)) {
        const w = montag(d); (wochen.get(w) || wochen.set(w, []).get(w)).push({ d, bis: min(t.bis) });
      }
      for (const l of wochen.values()) {
        l.sort((a, b) => a.d - b.d || a.bis - b.bis);
        const ges = v.nachbereitung * 60, n = ges / l.length < 30 ? 1 : l.length;
        let rest = ges;
        for (let i = 0; i < n; i++) {
          const teil = i === n - 1 ? rest : auf15(ges / n); rest -= teil;
          if (l[i].d + 6 >= h) nach.push({ v, ab: l[i].d, abMin: l[i].bis + 15, bis: l[i].d + 6, offen: teil });
        }
      }
      // bereits fixierte oder erledigte Nachbereitung anrechnen
      for (const b of behalten) if (b.ref === v.id && zaehlt(b)) {
        const d = tag(b.datum), n = nach.find(n => n.v === v && n.ab <= d && d <= n.bis && n.offen > 0);
        if (n) n.offen -= b.dauer;
      }
    }
    nach.sort((a, b) => a.bis - b.bis);

    let ungenutzt = 0;
    for (const t of tage) {
      const aktiv = ps.filter(x => x.beginn <= t.d && t.d < x.ende && x.offen >= 15);
      // Wer die übrige Zeit des Tages bekommt: laufende Prüfungen ohne Zielstunden, sonst schon früher als geplant die nächsten
      let fuell = aktiv.filter(x => x.offen === Infinity);
      if (!fuell.length) fuell = ps.filter(x => x.frueh && t.d < x.beginn && x.offen === Infinity);

      // 1. Vor- und Nachbereitung, höchstens die Hälfte des Tages, sobald Prüfungen anstehen
      let nachRest = aktiv.length ? Math.max(30, t.budget / 2) : t.budget;
      for (const n of nach) {
        if (n.offen < 15 || n.ab > t.d || n.bis < t.d || t.budget < 30 || nachRest < 30) continue;
        const l = Math.min(Math.max(30, Math.min(90, n.offen)), Math.floor(Math.min(t.budget, nachRest) / 15) * 15);
        const g = lege(t, n.v.id, 'v', l, n.ab === t.d ? n.abMin : 0);
        n.offen -= g; nachRest -= g;
      }

      // 2. Lernzeit der Prüfungen nach Wichtigkeit, Intensität und Verlauf aufteilen
      const teile = aktiv.map(x => {
        if (x.offen === Infinity) { const b = x.bedarf(t.d); return { x, soll: b, g: b }; }
        let summe = 0;
        for (const u of tage) if (u.d >= t.d && u.d < x.ende && !u.voll) summe += x.bedarf(u.d);
        const soll = t.voll || !summe ? 0 : x.offen * x.bedarf(t.d) / summe;
        return { x, soll, g: soll * x.w };
      });
      let topf = t.budget, rest = teile.filter(a => a.soll > 0);
      while (rest.length && topf > 0.01) {
        const g = rest.reduce((s, a) => s + a.g, 0), satt = rest.filter(a => a.soll <= topf * a.g / g);
        if (!satt.length) { for (const a of rest) a.x.konto += topf * a.g / g; topf = 0; break; }
        for (const a of satt) { a.x.konto += a.soll; topf -= a.soll; }
        rest = rest.filter(a => !satt.includes(a));
      }
      if (topf > 0.01) { const g = fuell.reduce((s, x) => s + x.bedarf(t.d), 0); for (const x of fuell) x.konto += topf * x.bedarf(t.d) / g; }
      let zuletzt = null; const gesperrt = new Set();
      while (t.budget >= 30) {
        const k = [...new Set([...aktiv, ...fuell])].filter(x => !gesperrt.has(x) && x.offen >= 15 && x.konto >= Math.min(x.block, x.offen) / 2)
          .sort((a, b) => (a === zuletzt) - (b === zuletzt) || b.konto / b.block - a.konto / a.block)[0];
        if (!k) break;
        const wunsch = Math.min(k.block, Math.max(30, Math.ceil(k.offen / 15) * 15), Math.floor(t.budget / 15) * 15);
        const g = lege(t, k.p.id, 'p', wunsch);
        if (!g) { gesperrt.add(k); continue; }
        k.konto -= g; k.offen -= g; zuletzt = k;
      }
      // 3. Restliche Zeit füllen: erst weitere Blöcke, auch in kleinen Lücken, dann vorhandene verlängern.
      //    Wer dabei mehr bekommt, als ihm zusteht, gleicht es über sein Konto an den nächsten Tagen aus.
      const dran = () => [...fuell].sort((a, b) => (a === zuletzt) - (b === zuletzt) || b.konto / b.block - a.konto / a.block);
      while (t.budget >= 30 && fuell.length) {
        const k = dran()[0], g = lege(t, k.p.id, 'p', Math.min(k.block, Math.floor(t.budget / 15) * 15), 0, true);
        if (!g) break;
        k.konto -= g; zuletzt = k;
      }
      while (t.budget >= 15 && dran().some(x => verlaengere(t, x)));
      if (!fuell.length && ps.some(x => t.d < x.ende)) ungenutzt += Math.min(Math.max(0, t.budget), t.slots.reduce((s, [a, b]) => s + b - a, 0));
      for (const x of ps) x.konto = Math.max(-2 * x.block, Math.min(x.konto, x.block * 2));
    }

    const bloecke = [...behalten, ...neu].sort((a, b) => a.datum < b.datum ? -1 : a.datum > b.datum ? 1 : a.von - b.von);
    phasen(sem, bloecke);

    for (const x of ps) if (x.p.ziel && x.offen >= 30)
      warnungen.push({ ref: x.p.id, text: `Für „${x.p.titel}“ fehlen noch ${stunden(x.offen)} zum Ziel von ${stunden(x.p.ziel * 60)}. Beginne früher oder erhöhe deine Lernzeit.` });
    for (const x of ps) if (!x.p.ziel && !bloecke.some(b => b.ref === x.p.id && tag(b.datum) >= h))
      warnungen.push({ ref: x.p.id, text: `Für „${x.p.titel}“ ist keine freie Lernzeit mehr übrig.` });
    const grund = ps.filter(x => x.p.ziel || (!x.frueh && x.beginn > h)).map(x => `„${x.p.titel}“`).join(', ');
    if (ungenutzt >= 120 && grund) warnungen.push({ text: `${stunden(ungenutzt)} deiner Lernzeit bleiben frei. Grund sind die eingetragenen Zielstunden oder der Lernbeginn bei ${grund}. Lass diese Felder leer, dann wird die Zeit genutzt.` });
    const nachOffen = nach.filter(n => n.offen >= 30).reduce((s, n) => s + n.offen, 0);
    if (nachOffen) warnungen.push({ text: `${stunden(nachOffen)} Vor- und Nachbereitung passen nicht mehr in deine Lernzeiten.` });
    return { bloecke, warnungen };
  }

  /** Beschriftet die Lernblöcke jeder Prüfung mit ihrer Arbeitsphase. */
  function phasen(sem, bloecke) {
    for (const p of sem.pruefungen) {
      const l = bloecke.filter(b => b.ref === p.id), ges = l.reduce((s, b) => s + b.dauer, 0);
      const [a, b2] = GRENZEN[p.art] || [0.6, 0.85], namen = PHASEN[p.art] || PHASEN.Sonstige;
      let bisher = 0;
      for (const b of l) { const m = (bisher + b.dauer / 2) / ges; b.phase = namen[m < a ? 0 : m < b2 ? 1 : 2]; bisher += b.dauer; }
    }
  }

  /** 105 → „1 Std. 45 Min.“; ab 10 Stunden auf ganze Stunden gerundet. */
  const stunden = m => {
    m = Math.round(m); if (m >= 600) return Math.round(m / 60) + ' Std.';
    const h = Math.floor(m / 60), r = m % 60;
    return h && r ? `${h} Std. ${r} Min.` : r ? `${r} Min.` : `${h} Std.`;
  };

  // ---------- .ics-Export (RFC 5545) ----------
  const MITTELEUROPA = /^(Europe\/(Berlin|Vienna|Zurich|Busingen|Luxembourg|Brussels|Amsterdam|Paris|Rome|Madrid|Copenhagen|Oslo|Stockholm|Prague|Warsaw|Budapest|Vaduz)|CET|MET)$/;
  const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  const bytes = c => { const n = c.codePointAt(0); return n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4; };
  function falten(z) {              // höchstens 75 Bytes je Zeile, nie mitten im Zeichen
    let aus = '', n = 0;
    for (const c of z) { const b = bytes(c); if (n + b > 75) { aus += '\r\n '; n = 1; } aus += c; n += b; }
    return aus;
  }

  /** opt: {veranstaltungen, pruefungen, bloecke: bool, erinnern: Minuten|0, pruefungErinnern: bool, zone, stempel: Date, ab} */
  function ics(sem, opt) {
    const zone = opt.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const mit = MITTELEUROPA.test(zone);     // sonst „schwebende“ Ortszeit, die jeder Kalender lokal deutet
    const dt = (d, m) => iso(d + Math.floor(m / 1440)).replace(/-/g, '') + 'T' + uhr(m % 1440).replace(':', '') + '00';
    const zeit = (n, d, m) => mit ? `${n};TZID=${zone}:${dt(d, m)}` : `${n}:${dt(d, m)}`;
    const stempel = (opt.stempel || new Date()).toISOString().replace(/[-:]|\.\d+/g, '');
    const z = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Semesterplaner//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(sem.name)];
    if (mit) z.push('X-WR-TIMEZONE:' + zone, 'BEGIN:VTIMEZONE', 'TZID:' + zone,
      'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
      'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE');
    let anzahl = 0;
    const eintrag = (uid, titel, zeilen, { ort, text, kat, alarm = [] } = {}) => {
      anzahl++;
      z.push('BEGIN:VEVENT', `UID:${uid}@semesterplaner`, 'DTSTAMP:' + stempel, ...zeilen, 'SUMMARY:' + icsText(titel));
      if (ort) z.push('LOCATION:' + icsText(ort));
      if (text) z.push('DESCRIPTION:' + icsText(text));
      if (kat) z.push('CATEGORIES:' + icsText(kat));
      for (const a of alarm) z.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(titel), 'TRIGGER:' + a, 'END:VALARM');
      z.push('END:VEVENT');
    };

    if (opt.veranstaltungen) for (const v of sem.veranstaltungen) for (const t of v.termine) {
      const l = vorkommen(sem, t); if (!l.length) continue;
      const a = min(t.von), b = min(t.bis), schritt = t.rhythmus === '2w' ? 14 : 7;
      const zeilen = [zeit('DTSTART', l[0], a), zeit('DTEND', l[0], b)];
      if (l.length > 1) {
        const ende = l[l.length - 1];
        // UNTIL steht bei Zeiten mit Zeitzone in UTC; Tagesende deckt den letzten Termin sicher ab.
        zeilen.push(`RRULE:FREQ=WEEKLY${schritt === 14 ? ';INTERVAL=2' : ''};UNTIL=${iso(ende).replace(/-/g, '')}T235959${mit ? 'Z' : ''}`);
        const da = new Set(l);
        for (let d = l[0]; d <= ende; d += schritt) if (!da.has(d)) zeilen.push(zeit('EXDATE', d, a));
      }
      eintrag(`${v.id}-${t.id}`, `${v.titel}`, zeilen, { ort: t.ort, text: [v.art, v.person].filter(Boolean).join('\n'), kat: v.art });
    }
    if (opt.pruefungen) for (const p of sem.pruefungen) if (p.datum) {
      const d = tag(p.datum), abgabe = ABGABE.has(p.art);
      const zeilen = p.zeit
        ? [zeit('DTSTART', d, min(p.zeit)), zeit('DTEND', d, min(p.zeit) + (abgabe ? 15 : p.dauer || 90))]
        : ['DTSTART;VALUE=DATE:' + iso(d).replace(/-/g, ''), 'DTEND;VALUE=DATE:' + iso(d + 1).replace(/-/g, '')];
      eintrag(p.id, `${abgabe ? 'Abgabe' : p.art === 'Sonstige' ? 'Prüfung' : p.art}: ${p.titel}`, zeilen, { ort: p.ort, kat: 'Prüfung', alarm: opt.pruefungErinnern ? ['-P7D', '-P1D'] : [] });
    }
    if (opt.bloecke) for (const b of sem.bloecke) {
      const d = tag(b.datum); if (opt.ab != null && d < opt.ab) continue;
      const r = [...sem.pruefungen, ...sem.veranstaltungen].find(x => x.id === b.ref); if (!r) continue;
      eintrag(b.id, `Lernen: ${r.titel}`, [zeit('DTSTART', d, b.von), zeit('DTEND', d, b.von + b.dauer)], { text: b.phase, kat: 'Lernen', alarm: opt.erinnern ? [`-PT${opt.erinnern}M`] : [] });
    }
    z.push('END:VCALENDAR');
    return { text: z.map(falten).join('\r\n') + '\r\n', anzahl };
  }

  return { TAGE, INTENSITAET, VERLAUF, PHASEN, ABGABE, tag, iso, wt, montag, min, uhr, heute, jetzt, kw, neueId, istFrei, vorkommen, feste, konflikte, planen, phasen, stunden, ics };
})();

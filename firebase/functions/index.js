// Turni e Ferie — invio notifiche push (Firebase Cloud Messaging)
// L'app scrive gli avvisi in "coda" (o "test_coda" dall'ambiente di test): qui si inviano e si cancellano.
// Le comunicazioni ("com" / "test_com") si inviano ai destinatari e si salva chi le ha ricevute (campo ok).
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { setGlobalOptions } = require("firebase-functions/v2");
const admin = require("firebase-admin");
admin.initializeApp();
const db = admin.firestore();

// REGIONE: deve corrispondere alla posizione del database Firestore
// (Console Firebase → Firestore → in alto la "posizione"): eur3 → "europe-west1"; europe-west12 → "europe-west12"
const REGIONE = "europe-west12"; // Torino, come il database
setGlobalOptions({ region: REGIONE, maxInstances: 5 });

const APP = "https://ergo-code1.github.io/";
const chunks = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

// token dei dispositivi delle persone indicate: Map token → riferimento documento e pid
async function tokenDi(pfx, pids) {
  const m = new Map();
  for (const c of chunks([...new Set(pids)].filter(x => typeof x === "number"), 30)) {
    const sn = await db.collection(pfx + "tok").where("pid", "in", c).get();
    sn.forEach(d => (d.get("t") || []).forEach(t => m.set(t, { ref: d.ref, pid: d.get("pid") })));
  }
  return m;
}

// invia e restituisce l'insieme dei pid raggiunti da almeno un dispositivo; toglie i token scaduti
async function invia(pfx, pids, titolo, testo, url, tag) {
  const tk = await tokenDi(pfx, pids), ok = new Set(), link = String(url || "").startsWith(APP) ? url : APP;
  for (const c of chunks([...tk.keys()], 500)) {
    const r = await admin.messaging().sendEachForMulticast({
      tokens: c,
      notification: { title: String(titolo).slice(0, 100), body: String(testo || "").slice(0, 240) },
      webpush: { notification: { tag: tag || undefined, renotify: !!tag }, fcmOptions: { link } },
    });
    r.responses.forEach((x, i) => {
      const t = c[i], info = tk.get(t);
      if (x.success) ok.add(info.pid);
      else if (["messaging/registration-token-not-registered", "messaging/invalid-registration-token", "messaging/invalid-argument"].includes(x.error && x.error.code))
        info.ref.update({ t: admin.firestore.FieldValue.arrayRemove(t) }).catch(() => {});
    });
  }
  return ok;
}

async function daCoda(pfx, ev) {
  const d = ev.data && ev.data.data();
  if (!d) return;
  try {
    const to = Array.isArray(d.to) ? d.to.slice(0, 300) : [];
    if (to.length) await invia(pfx, to, d.tit || "Turni e Ferie", d.txt, d.url, d.k === "mod" ? "mod" : undefined);
  } finally {
    await ev.data.ref.delete().catch(() => {});
  }
}
async function daCom(pfx, ev) {
  const d = ev.data && ev.data.data();
  if (!d) return;
  const rc = Array.isArray(d.rc) ? d.rc : [];
  const testo = d.txt ? d.txt : d.f ? "Allegato: " + d.f.n : "";
  // np: notifiche spente dall'amministratore → la comunicazione resta nell'app ma senza avviso sul telefono
  const ok = rc.length && !d.np ? await invia(pfx, rc, "📢 " + (d.tit || "Comunicazione"), testo, d.url) : new Set();
  await ev.data.ref.update({ ok: [...ok], inv: admin.firestore.FieldValue.serverTimestamp() });
}

exports.codaTest = onDocumentCreated("test_coda/{id}", ev => daCoda("test_", ev));
exports.comTest = onDocumentCreated("test_com/{id}", ev => daCom("test_", ev));
// app ufficiale: si attivano solo quando l'app ufficiale comincia a scrivere in coda/com
exports.coda = onDocumentCreated("coda/{id}", ev => daCoda("", ev));
exports.com = onDocumentCreated("com/{id}", ev => daCom("", ev));

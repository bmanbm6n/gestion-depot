// Fonctionnement hors ligne : on garde les fichiers de l'application en cache.
// Le nom du cache contient le dossier (scope) : la copie de test et la vraie application ne s'effacent pas l'une l'autre.
const CACHE = "yb-v25|" + self.registration.scope;
const NOMDB = /\/test\/$/.test(self.registration.scope) ? "gestion-depot-test" : "gestion-depot";
const FICHIERS = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./accueil.jpg"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x =>
    x !== CACHE && (x.endsWith("|" + self.registration.scope) || /^gestion-depot-v\d+$/.test(x))
  ).map(x => caches.delete(x))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  // Réseau d'abord (pour les mises à jour), mais au plus 3 secondes : avec un réseau faible,
  // on ouvre tout de suite la copie gardée dans le téléphone. Le réseau continue en fond et
  // met la copie à jour pour la prochaine ouverture. On ne garde jamais une page d'erreur.
  const reseau = fetch(e.request).then(r => {
    if (r.ok) { const copie = r.clone(); return caches.open(CACHE).then(c => c.put(e.request, copie)).then(() => r, () => r); }
    return r;
  });
  e.waitUntil(reseau.catch(() => {}));
  const secours = () => caches.match(e.request).then(r => r ||
    (e.request.mode === "navigate" ? caches.match("./index.html") : undefined));
  e.respondWith(new Promise(ok => {
    let fini = false;
    const rendre = r => { if (!fini && r) { fini = true; ok(r); } };
    const minuteur = setTimeout(() => { secours().then(rendre); }, 3000);   // sans copie : on attend le réseau
    reseau.then(r => { clearTimeout(minuteur); rendre(r); })
      .catch(() => { clearTimeout(minuteur); secours().then(r => { if (!fini) { fini = true; ok(r || Response.error()); } }); });
  }));
});

// ---------------------------------------------------------------------------
// Sauvegarde Google Drive en arrière-plan (Android / Chrome), même application fermée.
//  - "yb-derniere"  : demandée par l'application quand une opération n'a pas pu partir
//                     (pas d'internet). Chrome la lance dès que le réseau revient.
//  - "yb-periodique": Chrome la lance de temps en temps (il décide quand, souvent 12 h ou plus).
// Le service worker lit les données dans le téléphone (lecture seule) et met à jour le fichier
// du jour « jour_<appareil>_<date>.json » chez le script Google. Il ne modifie jamais les données.
function lireEtat() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open(NOMDB, 1);
    r.onupgradeneeded = () => { r.transaction.abort(); ok(null); };   // pas de données : ne rien créer
    r.onerror = () => ok(null);
    r.onsuccess = () => {
      try {
        const q = r.result.transaction("kv").objectStore("kv").get("etat");
        q.onsuccess = () => { ok(q.result || null); r.result.close(); };
        q.onerror = () => { ok(null); r.result.close(); };
      } catch (e) { ok(null); }
    };
  });
}
async function envoyerDepuisFond(periodique) {
  const S = await lireEtat();
  if (!S || !S.U || !S.cfg || !S.cfg.drive || !S.cfg.drive.url || !S.cfg.drive.cle || S.cfg.autoDrive === false) return;
  if (!periodique && !S.cfg.driveAttente) return;
  const app = S.cfg.drive.appareil || "Téléphone";
  const d = new Date(), p2 = n => String(n).padStart(2, "0");
  const nom = "jour_" + app.replace(/[^A-Za-z0-9À-ÿ-]+/g, "_") + "_" + d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + ".json";
  const corps = { cle: S.cfg.drive.cle, action: "sauvegarde", remplacer: true, nom, appareil: app, appareilId: S.cfg.drive.id, type: "fond" };
  const txt = JSON.stringify(S);
  corps.contenu = txt;
  if ((S.cfg.pontV || 0) >= 3 && typeof CompressionStream === "function") {
    try {
      const o = new Uint8Array(await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
      let bin = ""; for (let i = 0; i < o.length; i += 32768) bin += String.fromCharCode.apply(null, o.subarray(i, i + 32768));
      corps.gz = btoa(bin); delete corps.contenu;
    } catch (e) {}
  }
  const r = await fetch(S.cfg.drive.url, {
    method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(corps)
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.erreur || "refusé");
}
self.addEventListener("sync", e => {
  if (e.tag === "yb-derniere") e.waitUntil(envoyerDepuisFond(false));   // en cas d'échec, Chrome réessaie plus tard
});
self.addEventListener("periodicsync", e => {
  if (e.tag === "yb-periodique") e.waitUntil(envoyerDepuisFond(true).catch(() => {}));
});

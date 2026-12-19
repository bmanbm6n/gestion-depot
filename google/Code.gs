/**
 * PONT GOOGLE YO BEIDY
 * =====================
 * Ce script tourne gratuitement dans VOTRE compte Google.
 *  - Il reçoit les sauvegardes de l'application Yo Beidy (PC, en ligne, APK)
 *    et les range dans votre Google Drive, dossier « Yo Beidy Sauvegardes ».
 *  - Chaque jour vers 10 h (heure du Mali), il vous envoie un e-mail Gmail
 *    (et un SMS par Orange Mali si configuré) avec les clients qui doivent
 *    encore de l'argent (crédits).
 *
 * INSTALLATION : voir le fichier INSTALLATION-GOOGLE.txt
 *   1) Coller ce code dans script.google.com (nouveau projet), enregistrer.
 *   2) Choisir la fonction « installer » puis « Exécuter », autoriser.
 *   3) Déployer > Nouveau déploiement > Application Web
 *      (Exécuter en tant que : Moi ; Accès : Tout le monde).
 *   4) Copier l'URL de l'application Web et la CLÉ (reçue par e-mail)
 *      dans Yo Beidy > Paramètres > Google Drive.
 */

// Destinataire des rappels (modifiable ici)
var VERSION_PONT = 5;   // 3 : un fichier par appareil et par jour (jour_…), données compressées ; 4 : deux appareils ne peuvent plus avoir le même nom
                        // 5 : appareils sans sauvegarde depuis 7 jours ignorés, e-mail « tout va bien » le lundi, fonction oublierAppareils
var EMAIL_DESTINATAIRE = 'VOTRE_EMAIL@gmail.com';   // <- votre adresse Gmail (non publiée sur GitHub)
// Numéro qui reçoit le SMS de rappel des crédits
var TELEPHONE_PATRON = '+223 XX XX XX XX';   // <- votre numéro (non publié sur GitHub)

// ---- SMS par Orange Mali (API « SMS Mali » de developer.orange.com) ----
// Coller ici l'« Authorization header » de votre application Orange (commence par « Basic »).
// Laisser vide pour ne pas envoyer de SMS.
var ORANGE_AUTHORIZATION = '';
// Numéro d'envoi Orange pour le Mali (indiqué dans votre espace Orange Developer).
var ORANGE_NUMERO_ENVOI = '2230000';

var NOM_DOSSIER = 'Yo Beidy Sauvegardes';
var FICHIER_CREDITS = 'credits_etat.json';
var JOURS_GARDER_AUTO = 30;      // anciennes sauvegardes « auto_ » : corbeille après 30 jours
var JOURS_GARDER_JOUR = 90;      // fichiers du jour « jour_ » : corbeille après 90 jours (mettre 0 pour tout garder)
var FUSEAU = 'Africa/Bamako';
var HEURE_RAPPEL = 10;
// Un appareil qui n'a rien envoyé depuis ce nombre de jours (ancien téléphone, appareil de test)
// n'est plus compté dans le rappel des crédits.
var JOURS_APPAREIL_ACTIF = 7;
// Le lundi, s'il n'y a aucun crédit, un court e-mail « tout va bien » confirme que le rappel marche.
var EMAIL_LUNDI_SANS_CREDIT = true;
// Appareils à retirer pour de bon : écrire leurs noms ici, puis exécuter la fonction « oublierAppareils ».
var APPAREILS_A_OUBLIER = ['AUTRE-NOM', 'PC-TEST'];

// ------------------------------------------------------------------ installation
function installer() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('CLE')) {
    p.setProperty('CLE', Utilities.getUuid().replace(/-/g, '').slice(0, 16).toUpperCase());
  }
  var email = EMAIL_DESTINATAIRE || Session.getEffectiveUser().getEmail();
  p.setProperty('EMAIL', email);
  var dossier = dossier_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'rappelQuotidien') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('rappelQuotidien').timeBased().atHour(HEURE_RAPPEL).everyDays(1)
    .inTimezone(FUSEAU).create();
  MailApp.sendEmail(email, 'Yo Beidy : pont Google installé',
    'Le pont Google Yo Beidy est installé.\n\n' +
    'CLÉ à copier dans Yo Beidy > Paramètres > Google Drive :\n\n    ' + p.getProperty('CLE') + '\n\n' +
    'Dossier des sauvegardes dans votre Drive : « ' + NOM_DOSSIER + ' »\n' +
    'Rappel des crédits : chaque jour vers ' + HEURE_RAPPEL + ' h.\n\n' +
    'Étape suivante : Déployer > Nouveau déploiement > Application Web, puis copier l\'URL dans Yo Beidy.');
  Logger.log('Installation terminée. CLÉ : ' + p.getProperty('CLE') + ' (envoyée aussi à ' + email + ')');
  Logger.log('Dossier Drive : ' + dossier.getUrl());
}

/** Pour vérifier l'e-mail des crédits tout de suite (sans attendre 10 h). */
function testerRappel() {
  var n = rappelQuotidien();
  if (n) {
    Logger.log('E-mail de rappel envoyé : ' + n + ' crédit(s).');
    return;
  }
  // Aucun crédit reçu pour l'instant : on envoie quand même un e-mail de test,
  // pour vérifier que Gmail fonctionne.
  var p = PropertiesService.getScriptProperties();
  var email = EMAIL_DESTINATAIRE || p.getProperty('EMAIL') || Session.getEffectiveUser().getEmail();
  var tout = lireCredits_(), appareils = Object.keys(tout);
  var detail = appareils.length
    ? 'Appareils qui ont déjà envoyé leurs crédits : ' + appareils.join(', ') + '. Aucun crédit en cours chez eux.'
    : 'Aucun appareil n\'a encore envoyé de sauvegarde. Dans Yo Beidy : Paramètres > Google Drive et rappels, ' +
      'collez l\'adresse du script et la clé, puis « Enregistrer » et « Sauvegarder ».';
  MailApp.sendEmail({
    to: email,
    subject: 'Yo Beidy : test du rappel des crédits',
    htmlBody: '<div style="font-family:Arial,sans-serif"><h3>Le rappel par e-mail fonctionne.</h3>' +
      '<p>Aucun crédit à encaisser pour le moment, donc pas de liste aujourd\'hui.</p><p>' + esc_(detail) + '</p>' +
      '<p>Chaque jour vers ' + HEURE_RAPPEL + ' h, vous recevrez la liste des clients qui doivent encore de l\'argent.</p></div>'
  });
  Logger.log('Aucun crédit en cours. E-mail de TEST envoyé à ' + email + '. ' + detail);
}

// ------------------------------------------------------------------ réception
function doGet() {
  return repondre_({ ok: true, service: 'Yo Beidy', version: VERSION_PONT });
}

function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    var p = PropertiesService.getScriptProperties();
    var cle = p.getProperty('CLE');
    if (!cle || String(d.cle || '').trim().toUpperCase() !== cle) {
      return repondre_({ ok: false, erreur: 'Clé incorrecte' });
    }
    if (d.action === 'test') {
      return repondre_({ ok: true, email: p.getProperty('EMAIL') || '', version: VERSION_PONT });
    }
    if (d.action === 'sauvegarde') {
      var verrou = LockService.getScriptLock();
      verrou.waitLock(25000);
      try {
        var refus = nomDejaPris_(p, String(d.appareil || 'Appareil'), d.appareilId);
        if (refus) return repondre_({ ok: false, erreur: refus });
        var dossier = dossier_();
        var nom = String(d.nom || 'sauvegarde.json').replace(/[\\\/:*?"<>|]/g, '_');
        var contenu = d.gz
          ? Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(d.gz), 'application/x-gzip')).getDataAsString('UTF-8')
          : String(d.contenu || '');
        var etat = JSON.parse(contenu);   // refuse un contenu abîmé AVANT de toucher au fichier
        var fichier = null;
        if (d.remplacer) {
          // « jour_<appareil>_<date> » : un seul fichier par appareil et par jour, mis à jour à chaque envoi
          var existants = dossier.getFilesByName(nom);
          if (existants.hasNext()) {
            fichier = existants.next();
            if (moinsDeDonnees_(fichier, etat)) {
              // Sécurité : l'appareil envoie MOINS d'opérations que le fichier du jour
              // (données effacées ou appareil réinitialisé ?). L'ancien fichier est gardé sous un
              // autre nom (« …_avant_HHmmss ») et le fichier du jour repart des nouvelles données :
              // les envois suivants de la journée le mettent à jour normalement.
              fichier.setName(nom.replace(/\.json$/, '') + '_avant_' + Utilities.formatDate(new Date(), FUSEAU, 'HHmmss') + '.json');
              fichier = null;
            } else if (contenu.length < 9000000) fichier.setContent(contenu);
            else { fichier.setTrashed(true); fichier = null; }
            while (existants.hasNext()) existants.next().setTrashed(true);
          }
        }
        if (!fichier) fichier = dossier.createFile(nom, contenu, 'application/json');
        enregistrerCredits_(String(d.appareil || 'Appareil'), etat);
        // ménage des vieux fichiers : une fois par jour suffit (pas à chaque vente)
        var auj = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
        if (p.getProperty('NETTOYAGE') !== auj) { nettoyer_(dossier); p.setProperty('NETTOYAGE', auj); }
        return repondre_({ ok: true, fichier: nom, id: fichier.getId(), version: VERSION_PONT });
      } finally {
        verrou.releaseLock();
      }
    }
    return repondre_({ ok: false, erreur: 'Action inconnue' });
  } catch (err) {
    return repondre_({ ok: false, erreur: String(err) });
  }
}

// ------------------------------------------------------------------ rappel de 10 h
function rappelQuotidien() {
  var p = PropertiesService.getScriptProperties();
  var email = EMAIL_DESTINATAIRE || p.getProperty('EMAIL') || Session.getEffectiveUser().getEmail();
  var tout = appareilsActifs_(lireCredits_());
  var aujourdhui = Utilities.formatDate(new Date(), FUSEAU, 'yyyy-MM-dd');
  var lignes = [], total = 0, retard = 0;
  Object.keys(tout).forEach(function (appareil) {
    var bloc = tout[appareil] || {};
    (bloc.credits || []).forEach(function (k) {
      var j = joursEntre_(aujourdhui, k.echeance);
      total += k.reste;
      if (j < 0) retard += k.reste;
      lignes.push({ appareil: appareil, depot: bloc.depot || 'Yo Beidy', maj: bloc.maj, k: k, j: j });
    });
  });
  if (!lignes.length) {
    // Aucun crédit : pas d'e-mail chaque jour, mais le lundi un court message confirme que tout marche
    if (EMAIL_LUNDI_SANS_CREDIT && Utilities.formatDate(new Date(), FUSEAU, 'u') === '1') emailToutVaBien_(email, tout);
    return 0;
  }
  lignes.sort(function (a, b) { return a.j - b.j; });

  var depot = lignes[0].depot;
  var html = '<div style="font-family:Arial,sans-serif;color:#14201b">' +
    '<h2 style="color:#0f4c3a;margin:0 0 6px">' + esc_(depot) + ' : crédits à encaisser</h2>' +
    '<p style="margin:0 0 14px">Rappel du ' + formatDate_(aujourdhui) + '. <b>' + lignes.length +
    ' crédit(s)</b>, total restant : <b style="color:#b3261e">' + franc_(total) + '</b>' +
    (retard ? ' (dont <b style="color:#b3261e">' + franc_(retard) + ' en retard</b>)' : '') + '.</p>' +
    '<table cellpadding="7" style="border-collapse:collapse;font-size:14px">' +
    '<tr style="background:#0f4c3a;color:#fff"><th align="left">Client</th><th align="left">Téléphone</th>' +
    '<th align="left">Article</th><th align="right">Total</th><th align="right">Payé</th>' +
    '<th align="right">Reste</th><th align="left">Échéance</th></tr>';
  lignes.forEach(function (l, i) {
    var k = l.k, statut;
    if (l.j < 0) statut = '<b style="color:#b3261e">EN RETARD de ' + (-l.j) + ' j</b>';
    else if (l.j === 0) statut = '<b style="color:#b07a00">AUJOURD\'HUI</b>';
    else statut = 'dans ' + l.j + ' j';
    html += '<tr style="background:' + (i % 2 ? '#f4f6f2' : '#fff') + ';border-bottom:1px solid #dfe5e0">' +
      '<td><b>' + esc_(k.client) + '</b></td><td>' + esc_(k.tel || '') + '</td><td>' + esc_(k.produit || '') + '</td>' +
      '<td align="right">' + franc_(k.total) + '</td><td align="right">' + franc_(k.paye) + '</td>' +
      '<td align="right"><b>' + franc_(k.reste) + '</b></td>' +
      '<td>' + formatDate_(k.echeance) + '<br>' + statut + '</td></tr>';
  });
  html += '</table><p style="font-size:12px;color:#5d6b64;margin-top:14px">Données envoyées par : ' +
    Object.keys(tout).map(function (a) {
      return esc_(a) + ' (dernière sauvegarde : ' + (tout[a].maj ? Utilities.formatDate(new Date(tout[a].maj), FUSEAU, 'dd/MM/yyyy HH:mm') : '?') + ')';
    }).join(', ') +
    '.<br>Pour enregistrer un paiement : Yo Beidy > onglet Crédits > Encaisser.</p></div>';

  if (ORANGE_AUTHORIZATION) {
    try { envoyerSMS_(TELEPHONE_PATRON, texteSMS_(depot, lignes, total, retard)); }
    catch (err) { Logger.log('SMS non envoyé : ' + err); }
  }

  MailApp.sendEmail({
    to: email,
    subject: depot + ' : ' + lignes.length + ' crédit(s) à encaisser (' + franc_(total) + ')' + (retard ? ' - RETARDS' : ''),
    htmlBody: html
  });
  return lignes.length;
}

/** Le lundi, sans crédit en cours : confirme que le rappel marche et quand chaque appareil a sauvegardé. */
function emailToutVaBien_(email, tout) {
  var appareils = Object.keys(tout), maintenant = Date.now();
  var liste = appareils.length ? appareils.map(function (a) {
    var maj = tout[a].maj ? new Date(tout[a].maj) : null;
    var vieux = !maj || maintenant - maj.getTime() > 2 * 86400000;
    return '<li>' + esc_(a) + ' : dernière sauvegarde ' + (maj ? Utilities.formatDate(maj, FUSEAU, 'dd/MM/yyyy HH:mm') : '?') +
      (vieux ? ' <b style="color:#b3261e">(plus de 2 jours : ouvrez Yo Beidy sur cet appareil avec internet)</b>' : '') + '</li>';
  }).join('') : '<li><b style="color:#b3261e">Aucun appareil n\'a envoyé de sauvegarde depuis ' + JOURS_APPAREIL_ACTIF + ' jours.</b></li>';
  MailApp.sendEmail({
    to: email,
    subject: 'Yo Beidy : tout va bien, aucun crédit à encaisser',
    htmlBody: '<div style="font-family:Arial,sans-serif;color:#14201b"><h3 style="margin:0 0 8px">Aucun crédit à encaisser cette semaine.</h3>' +
      '<p>Ce message arrive chaque lundi quand personne ne doit d\'argent, pour confirmer que le rappel de ' + HEURE_RAPPEL + ' h fonctionne.</p>' +
      '<p>Appareils :</p><ul>' + liste + '</ul></div>'
  });
}

/** Garde seulement les appareils qui ont envoyé une sauvegarde depuis moins de JOURS_APPAREIL_ACTIF jours. */
function appareilsActifs_(tout) {
  var limite = Date.now() - JOURS_APPAREIL_ACTIF * 86400000, r = {};
  Object.keys(tout).forEach(function (a) {
    var maj = tout[a] && tout[a].maj ? new Date(tout[a].maj).getTime() : 0;
    if (maj >= limite) r[a] = tout[a];
  });
  return r;
}

/**
 * À exécuter à la main (choisir « oublierAppareils » puis « Exécuter ») :
 * retire les appareils de APPAREILS_A_OUBLIER du rappel des crédits et libère leur nom.
 * Les fichiers de sauvegarde dans Drive ne sont PAS touchés.
 */
function oublierAppareils() {
  var p = PropertiesService.getScriptProperties();
  var verrou = LockService.getScriptLock();
  verrou.waitLock(25000);
  try {
    var tout = lireCredits_(), faits = [];
    APPAREILS_A_OUBLIER.forEach(function (a) {
      var trouve = false;
      if (tout[a]) { delete tout[a]; trouve = true; }
      if (p.getProperty('APPAREIL_' + a)) { p.deleteProperty('APPAREIL_' + a); trouve = true; }
      if (trouve) faits.push(a);
    });
    fichierCredits_().setContent(JSON.stringify(tout));
    Logger.log(faits.length ? 'Appareils oubliés : ' + faits.join(', ') : 'Aucun de ces appareils n\'était enregistré : ' + APPAREILS_A_OUBLIER.join(', '));
    Logger.log('Appareils restants : ' + (Object.keys(tout).join(', ') || 'aucun'));
  } finally {
    verrou.releaseLock();
  }
}

// ------------------------------------------------------------------ SMS Orange
/** Pour vérifier l'envoi de SMS tout de suite. */
function testerSMS() {
  if (!ORANGE_AUTHORIZATION) throw new Error('Collez d\'abord votre « Authorization header » Orange dans ORANGE_AUTHORIZATION.');
  envoyerSMS_(TELEPHONE_PATRON, 'Yo Beidy : test SMS reussi. Les rappels de credits arriveront chaque jour vers ' + HEURE_RAPPEL + ' h.');
  Logger.log('SMS de test envoyé à ' + TELEPHONE_PATRON);
}

function texteSMS_(depot, lignes, total, retard) {
  var t = depot + ': ' + lignes.length + ' credit(s), reste ' + franc_(total) + (retard ? ' dont ' + franc_(retard) + ' en retard' : '') + '.';
  for (var i = 0; i < lignes.length && t.length < 260; i++) {
    var l = lignes[i];
    t += ' ' + l.k.client + ' ' + franc_(l.k.reste) + (l.j < 0 ? ' (retard ' + (-l.j) + 'j)' : l.j === 0 ? ' (auj.)' : ' (' + formatDate_(l.k.echeance).slice(0, 5) + ')') + ';';
  }
  if (t.length > 300) t = t.slice(0, 297) + '...';
  return t;
}

function jetonOrange_() {
  var cache = CacheService.getScriptCache();
  var jeton = cache.get('ORANGE_TOKEN');
  if (jeton) return jeton;
  var r = UrlFetchApp.fetch('https://api.orange.com/oauth/v3/token', {
    method: 'post', muteHttpExceptions: true,
    headers: { Authorization: ORANGE_AUTHORIZATION.trim(), Accept: 'application/json' },
    payload: { grant_type: 'client_credentials' }
  });
  if (r.getResponseCode() !== 200) throw new Error('Orange (jeton) ' + r.getResponseCode() + ' : ' + r.getContentText());
  var d = JSON.parse(r.getContentText());
  cache.put('ORANGE_TOKEN', d.access_token, Math.max(60, Math.min(21000, (d.expires_in || 3600) - 120)));
  return d.access_token;
}

function envoyerSMS_(numero, texte) {
  var dest = 'tel:+' + String(numero).replace(/[^0-9]/g, '');
  var exp = 'tel:+' + String(ORANGE_NUMERO_ENVOI).replace(/[^0-9]/g, '');
  var r = UrlFetchApp.fetch('https://api.orange.com/smsmessaging/v1/outbound/' + encodeURIComponent(exp) + '/requests', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + jetonOrange_() },
    payload: JSON.stringify({ outboundSMSMessageRequest: {
      address: dest, senderAddress: exp, outboundSMSTextMessage: { message: texte } } })
  });
  if (r.getResponseCode() !== 201 && r.getResponseCode() !== 200) {
    throw new Error('Orange (SMS) ' + r.getResponseCode() + ' : ' + r.getContentText());
  }
}

// ------------------------------------------------------------------ outils
function dossier_() {
  var p = PropertiesService.getScriptProperties();
  var id = p.getProperty('DOSSIER');
  if (id) {
    try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {}
  }
  var it = DriveApp.getFoldersByName(NOM_DOSSIER);
  var dossier = it.hasNext() ? it.next() : DriveApp.createFolder(NOM_DOSSIER);
  p.setProperty('DOSSIER', dossier.getId());
  return dossier;
}

function fichierCredits_() {
  var dossier = dossier_();
  var it = dossier.getFilesByName(FICHIER_CREDITS);
  return it.hasNext() ? it.next() : dossier.createFile(FICHIER_CREDITS, '{}', 'application/json');
}

function lireCredits_() {
  try { return JSON.parse(fichierCredits_().getBlob().getDataAsString()) || {}; } catch (e) { return {}; }
}

/** Garde, pour chaque appareil, la liste des crédits encore ouverts (reste > 0). */
function enregistrerCredits_(appareil, etat) {
  var tout = lireCredits_();
  var ouverts = (etat.K || []).filter(function (k) { return !k.an && reste_(k) > 0.5; }).map(function (k) {
    return { client: k.client || '?', tel: k.tel || '', produit: k.produit || '', total: Number(k.total) || 0,
             paye: paye_(k), reste: reste_(k), echeance: String(k.ech || '').slice(0, 10), date: String(k.d || '').slice(0, 10) };
  });
  tout[appareil] = { depot: (etat.cfg && etat.cfg.nom) || 'Yo Beidy', maj: new Date().toISOString(), credits: ouverts };
  fichierCredits_().setContent(JSON.stringify(tout));
}

/**
 * Deux appareils avec le même nom (ex. deux « Téléphone ») écraseraient le fichier du jour
 * et les crédits l'un de l'autre. Chaque appareil envoie son identifiant : si un AUTRE appareil
 * a utilisé ce nom depuis moins de 30 jours, l'envoi est refusé avec une explication.
 */
function nomDejaPris_(p, appareil, id) {
  if (!id) return '';   // ancienne version de l'application : pas de vérification
  var cle = 'APPAREIL_' + appareil, maintenant = Date.now(), connu = null;
  try { connu = JSON.parse(p.getProperty(cle) || 'null'); } catch (e) {}
  if (connu && connu.id !== id && maintenant - connu.t < 30 * 86400000) {
    return 'Le nom d\'appareil « ' + appareil + ' » est déjà utilisé par un autre appareil. ' +
      'Dans Yo Beidy > Paramètres > Google Drive, donnez un autre nom à cet appareil, puis Enregistrer.';
  }
  if (!connu || connu.id !== id || maintenant - connu.t > 3600000) {
    p.setProperty(cle, JSON.stringify({ id: id, t: maintenant }));
  }
  return '';
}

function paye_(k) {
  return (k.pay || []).filter(function (x) { return !x.an; }).reduce(function (s, x) { return s + (Number(x.m) || 0); }, 0);
}
function reste_(k) { return Math.max(0, (Number(k.total) || 0) - paye_(k)); }

/** Le nouvel envoi contient-il MOINS d'opérations ou de lignes de journal que le fichier existant ? */
function moinsDeDonnees_(fichier, etat) {
  try {
    var ancien = JSON.parse(fichier.getBlob().getDataAsString('UTF-8'));
    return ((etat.M || []).length < (ancien.M || []).length) || ((etat.J || []).length < (ancien.J || []).length);
  } catch (e) { return false; }
}

/** Met à la corbeille les sauvegardes « auto_ » de plus de 30 jours et les « jour_ » de plus de 90 jours. */
function nettoyer_(dossier) {
  var maintenant = Date.now();
  var limiteAuto = maintenant - JOURS_GARDER_AUTO * 86400000;
  var limiteJour = maintenant - JOURS_GARDER_JOUR * 86400000;
  var it = dossier.getFiles();
  while (it.hasNext()) {
    var f = it.next(), n = f.getName();
    if (n.indexOf('auto_') === 0 && f.getDateCreated().getTime() < limiteAuto) f.setTrashed(true);
    else if (JOURS_GARDER_JOUR > 0 && n.indexOf('jour_') === 0 && f.getLastUpdated().getTime() < limiteJour) f.setTrashed(true);
  }
}

function joursEntre_(a, b) {
  if (!b) return 0;
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
function formatDate_(j) { return j ? j.slice(8, 10) + '/' + j.slice(5, 7) + '/' + j.slice(0, 4) : '?'; }
function franc_(x) { return Math.round(x || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' F'; }
function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function repondre_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

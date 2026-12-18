/* =============================================================================
   Proto Process — Journal des gestes (qui fait quoi)
   Version 1.0 — 18/12/2026 (lot 1 des NC bureau, décision Olivier)

   POURQUOI
   Pour mesurer les écarts de process et demander une fiche ou un 8D à la bonne
   personne, il faut savoir QUI a fait le geste. Jusqu'ici aucune appli ne le notait.

   COMMENT
   - Les initiales sont celles que le tableau de bord a gardées sur le poste
     (localStorage « pp_ma_gestion_qui », même origine protoprocess.github.io).
     Rien à ressaisir. Pas d'initiales = le geste passe quand même, noté « ? ».
   - On écoute les appels d'ÉCRITURE vers n8n (liste GESTES ci-dessous). Après la
     réponse, une ligne part vers le webhook « pp-journal-geste » (workflow
     « PP — Journal des gestes »), table Supabase journal_gestes.
   - Le journal ne bloque jamais rien : appel en tâche de fond, erreur ignorée.
   - Un geste fait par l'appli toute seule (ex. bascule vers un fournisseur
     préféré) se marque en posant window.PP_GESTE_AUTO = true le temps de l'appel.

   APPEL : charger APRÈS pp-acces.js (pour que l'en-tête d'accès soit posé), puis
     window.PP_JOURNAL_APPLI = 'Achats PP'; window.PP_VERSION = APP_VERSION;  (facultatif)
   ========================================================================== */
(function () {
  'use strict';
  var VERSION = '1.0';
  var HOST = 'protoprocess.app.n8n.cloud';
  var URL_JOURNAL = 'https://' + HOST + '/webhook/pp-journal-geste';

  /* webhook -> true (toujours une écriture) ou liste des actions de LECTURE à ignorer */
  var GESTES = {
    'achats-panier': true,
    'achats-resolution': true,
    'achats-substitution': true,
    'achats-sans-solution': true,
    'achats-demande-prix': true,
    'achats-alerte-luminovo': true,
    'achats-ecriture-gsheet': true,
    'achats-en-attente': 'action', /* lecture sans action, écriture avec action */
    'fabstory-note': true,
    'fabstory-question-clore': true
  };
  var LECTURES = ['lire', 'liste', 'lister', 'statut', 'verifier', 'charger', 'get'];

  var ONGLET = Math.random().toString(36).slice(2, 10);

  function qui() {
    try { return (localStorage.getItem('pp_ma_gestion_qui') || '').trim().toUpperCase() || '?'; }
    catch (e) { return '?'; }
  }
  function nomWebhook(url) {
    var m = String(url).match(/\/webhook\/([a-z0-9-]+)/i);
    return m ? m[1] : '';
  }
  function premier(o, cles) {
    for (var i = 0; i < cles.length; i++) {
      var v = o && o[cles[i]];
      if (v !== undefined && v !== null && v !== '' && typeof v !== 'object') return String(v);
    }
    return null;
  }
  function lignesDe(b) {
    var k = ['lignes', 'items', 'rows', 'reprises'];
    for (var i = 0; i < k.length; i++) if (Array.isArray(b[k[i]])) return b[k[i]];
    return null;
  }
  function resumer(b) {
    var l = lignesDe(b) || [];
    var p = l[0] || {};
    var detail = {};
    Object.keys(b).forEach(function (k) {
      var v = b[k];
      if (Array.isArray(v)) {
        detail[k] = v.slice(0, 20).map(function (x) {
          if (!x || typeof x !== 'object') return x;
          var r = {};
          ['so', 'SO', 'mpn', 'MPN', 'ipn', 'fournisseur', 'four', 'ref', 'refFour', 'qte', 'motif', 'ligne', 'statut']
            .forEach(function (c) { if (x[c] !== undefined && x[c] !== '') r[c] = x[c]; });
          return r;
        });
        if (v.length > 20) detail[k + '_total'] = v.length;
      } else if (v === null || typeof v !== 'object') {
        if (!/code|token|cle|key|pass/i.test(k)) detail[k] = v;
      }
    });
    return {
      action: premier(b, ['action']),
      so: premier(b, ['so', 'SO', 'so_cmd']) || premier(p, ['so', 'SO']),
      mpn: premier(b, ['mpn', 'MPN']) || premier(p, ['mpn', 'MPN']),
      fournisseur: premier(b, ['fournisseur', 'four']) || premier(p, ['fournisseur', 'four']),
      motif: premier(b, ['motif']) || premier(p, ['motif']),
      nb_lignes: l.length || null,
      detail: detail
    };
  }

  var _f = window.fetch;
  window.fetch = function (input, init) {
    var url = '';
    try { url = (typeof input === 'string') ? input : ((input && input.url) || ''); } catch (e) {}
    var methode = String((init && init.method) || 'GET').toUpperCase();
    var nom = nomWebhook(url);
    var regle = (url.indexOf(HOST) !== -1 && methode === 'POST' && url !== URL_JOURNAL) ? GESTES[nom] : undefined;
    if (!regle) return _f.apply(this, arguments);

    var corps = {};
    try { corps = JSON.parse((init && init.body) || '{}') || {}; } catch (e) { corps = {}; }
    var r = resumer(corps);
    if (regle === 'action' && !r.action) return _f.apply(this, arguments);
    if (r.action && LECTURES.indexOf(String(r.action).toLowerCase()) !== -1) return _f.apply(this, arguments);

    var auto = window.PP_GESTE_AUTO === true;
    var noter = function (statut) {
      try {
        _f(URL_JOURNAL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json',
                     'X-PP-Auth': (function () { try { return localStorage.getItem('pp_access_code') || ''; } catch (e) { return ''; } })() },
          body: JSON.stringify({
            qui: qui(), appli: window.PP_JOURNAL_APPLI || window.PP_APPLI || document.title.split(' v')[0] || 'inconnue',
            version: window.PP_VERSION || null, geste: nom, action: r.action, auto: auto,
            so: r.so, mpn: r.mpn, fournisseur: r.fournisseur, motif: r.motif,
            nb_lignes: r.nb_lignes, statut_http: statut, onglet: ONGLET,
            detail: Object.assign({ journal: VERSION }, r.detail)
          }),
          keepalive: true
        }).catch(function () {});
      } catch (e) {}
    };
    return _f.apply(this, arguments).then(function (rep) {
      noter(rep ? rep.status : null);
      return rep;
    }, function (err) {
      noter(0);
      throw err;
    });
  };

  window.PPJournal = { version: VERSION, qui: qui };
})();

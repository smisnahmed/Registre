/* Registre autonome — couche de données Supabase.
   Fournit window.claude.use('db' | 'user' | 'assets') avec la même interface que dans Claude,
   pour que l'application reste identique. Cache local + file d'attente hors ligne. */
(function () {
  'use strict';
  const CFG = 'registre.sb', CACHE = 'registre.sbcache', OUT = 'registre.sbout', CUR = 'registre.sbcursor';
  const rd = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d } catch (e) { return d } };
  let quotaWarned = 0;
  const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) { console.warn('cache plein', e); if (Date.now() - quotaWarned > 60000) { quotaWarned = Date.now(); try { const t = document.createElement('div'); t.textContent = 'Stockage plein sur cet appareil : les modifications hors ligne risquent d’être perdues. Reste connecté le temps que tout soit envoyé.'; t.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:9999;background:#d23f28;color:#fff;padding:12px 14px;border-radius:12px;font:600 14px system-ui'; document.body.appendChild(t); setTimeout(() => t.remove(), 8000) } catch (x) { } } } };

  let cfg = rd(CFG, null), client = null, uid = null, email = '';
  try { const m = location.hash.match(/^#sbcfg=([^&]+)/); if (m) { const c = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(m[1]))))); if (c.url && c.key) { cfg = { url: c.url, key: c.key }; wr(CFG, cfg) } history.replaceState(null, '', location.pathname + '#aujourdhui') } } catch (e) { console.warn('lien de configuration illisible', e) }
  const items = new Map(Object.entries(rd(CACHE, {})));   // id -> data
  const out = new Map(Object.entries(rd(OUT, {})));       // id -> {data|null}
  let flushSingle = false; const skipped = new Set();
  let cursor = rd(CUR, null), listeners = [], emitT = null, flushT = null, flushing = false, lastErr = '';

  /* ---------- petite interface (config + connexion) ---------- */
  const css = `#sbov{position:fixed;inset:0;z-index:9999;background:#0b1430e6;display:grid;place-items:center;padding:20px;font:16px/1.4 "Red Hat Text",system-ui,sans-serif}
  #sbov .bx{background:#fff;color:#16203f;border-radius:18px;max-width:400px;width:100%;padding:22px;box-shadow:0 10px 40px #0006}
  #sbov h2{margin:0 0 6px;font:700 22px "Red Hat Display",system-ui,sans-serif}#sbov p{margin:0 0 14px;color:#596489;font-size:14px}
  #sbov label{display:block;margin:10px 0 4px;font-size:13px;color:#596489}#sbov input{width:100%;box-sizing:border-box;min-height:46px;padding:10px 12px;border:1px solid #d3d9ea;border-radius:12px;font:inherit}
  #sbov .row{display:flex;gap:8px;margin-top:16px}#sbov button{flex:1;min-height:46px;border-radius:12px;border:0;font:600 15px "Red Hat Text",system-ui,sans-serif;cursor:pointer}
  #sbov .pr{background:#0d8288;color:#fff}#sbov .gh{background:#eaeef7;color:#16203f}#sbov .er{color:#d23f28;font-size:14px;min-height:20px;margin-top:8px}
  #sbst{position:fixed;left:10px;bottom:calc(74px + env(safe-area-inset-bottom));z-index:50;background:#16203fe6;color:#fff;font:600 12px system-ui,sans-serif;padding:5px 10px;border-radius:999px;pointer-events:none;opacity:0;transition:opacity .3s}#sbst.on{opacity:1}`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  function overlay(html) {
    let o = document.getElementById('sbov'); if (!o) { o = document.createElement('div'); o.id = 'sbov'; document.body.appendChild(o) }
    o.innerHTML = `<div class="bx">${html}</div>`; return o
  }
  const closeOv = () => { const o = document.getElementById('sbov'); if (o) o.remove() };
  const whenBody = () => document.body ? Promise.resolve() : new Promise(r => addEventListener('DOMContentLoaded', r, { once: true }));

  function askCfg() {
    return new Promise(res => {
      const o = overlay(`<h2>Relier ta base</h2><p>Une seule fois par appareil. Le plus simple : colle dans le premier champ le « lien pour un autre appareil » (Réglages › Compte sur un appareil déjà relié). Sinon, dans Supabase : Project Settings › API.</p>
        <label>Project URL ou lien de configuration</label><input id="sbu" placeholder="https://xxxx.supabase.co" inputmode="url" autocomplete="off">
        <label>Clé publique (anon public ou publishable)</label><input id="sbk" placeholder="eyJ… ou sb_publishable_…" autocomplete="off">
        <div class="er" id="sbe"></div><div class="row"><button class="pr" id="sbgo">Continuer</button></div>`);
      o.querySelector('#sbgo').onclick = () => {
        const raw = o.querySelector('#sbu').value.trim(), lm = raw.match(/#sbcfg=([^&\s]+)/);
        if (lm) { try { const c = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(lm[1]))))); if (c.url && c.key) { cfg = { url: c.url, key: c.key }; wr(CFG, cfg); res(); return } } catch (e) { } o.querySelector('#sbe').textContent = 'Lien de configuration illisible : recopie-le en entier.'; return }
        const url = raw.replace(/\/+$/, ''), key = o.querySelector('#sbk').value.trim();
        if (!/^https:\/\/.+/.test(url) || key.length < 30) { o.querySelector('#sbe').textContent = 'Vérifie l’adresse et la clé.'; return }
        if (/^sb_secret_/.test(key) || /service_role/.test(atobSafe(key.split('.')[1] || ''))) { o.querySelector('#sbe').textContent = 'Ceci est la clé secrète (service_role) : utilise la clé « anon public ».'; return }
        o.querySelector('#sbe').textContent = 'Vérification…';
        fetch(url + '/auth/v1/settings', { headers: { apikey: key } }).then(r => {
          if (r.status === 401 || r.status === 403) { o.querySelector('#sbe').textContent = 'Clé refusée par Supabase : copie la clé publique (anon ou publishable).'; return }
          cfg = { url, key }; wr(CFG, cfg); res();
        }).catch(() => { o.querySelector('#sbe').textContent = 'Adresse injoignable. Vérifie l’URL (https://xxxx.supabase.co) et ta connexion.' });
      };
    });
  }
  function atobSafe(s) { try { return atob(s.replace(/-/g, '+').replace(/_/g, '/')) } catch (e) { return '' } }

  function askLogin() {
    return new Promise(res => {
      const o = overlay(`<h2>Registre</h2><p>Connecte-toi à ta base personnelle.</p>
        <label>E-mail</label><input id="sbm" type="email" autocomplete="username">
        <label>Mot de passe</label><input id="sbp" type="password" autocomplete="current-password">
        <div class="er" id="sbe"></div>
        <div class="row"><button class="pr" id="sbin">Se connecter</button><button class="gh" id="sbup">Créer le compte</button></div>
        <p style="margin-top:14px"><a href="#" id="sbcfg" style="color:#596489">Changer de base</a></p>`);
      const E = t => o.querySelector('#sbe').textContent = t, v = () => [o.querySelector('#sbm').value.trim(), o.querySelector('#sbp').value];
      o.querySelector('#sbin').onclick = async () => {
        const [m, p] = v(); if (!m || !p) return E('E-mail et mot de passe requis.');
        E('Connexion…'); const { data, error } = await client.auth.signInWithPassword({ email: m, password: p });
        if (error) return E(error.message === 'Invalid login credentials' ? 'E-mail ou mot de passe incorrect.' : /fetch|network/i.test(error.message) ? 'Base injoignable : vérifie ta connexion, ou l’adresse via « Changer de base ».' : error.message);
        res(data.session);
      };
      o.querySelector('#sbup').onclick = async () => {
        const [m, p] = v(); if (!m || p.length < 8) return E('Mot de passe de 8 caractères au moins.');
        E('Création du compte…'); const { data, error } = await client.auth.signUp({ email: m, password: p });
        if (error) return E(error.message);
        if (data.session) return res(data.session);
        E('Compte créé. Ouvre l’e-mail de confirmation de Supabase, puis reviens ici et connecte-toi.');
      };
      o.querySelector('#sbcfg').onclick = e => { e.preventDefault(); localStorage.removeItem(CFG); location.reload() };
    });
  }

  /* ---------- démarrage ---------- */
  const ready = (async () => {
    await whenBody();
    if (!window.supabase) { throw new Error('supabase-js non chargé') }
    if (!cfg) await askCfg();
    client = window.supabase.createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'registre.auth' } });
    let { data } = await client.auth.getSession(); let session = data.session;
    if (!session) session = await askLogin();
    closeOv();
    uid = session.user.id; email = session.user.email || '';
    if (rd('registre.sbuid', null) !== uid) { items.clear(); out.clear(); cursor = null; wr(CACHE, {}); wr(OUT, {}); wr(CUR, null); wr('registre.sbuid', uid) }
    postToken(session);
    client.auth.onAuthStateChange((ev, s) => { if (s) postToken(s); if (ev === 'SIGNED_OUT') location.reload() });
    window.registreCompte = { email, setupLink: () => location.origin + location.pathname + '#sbcfg=' + encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(cfg))))), signOut: async () => { if (out.size) { await flush(); if (out.size && !confirm(out.size + ' modification(s) pas encore envoyée(s) seront perdues. Se déconnecter quand même ?')) return } try { if (window.caches) await caches.delete('registre-photos') } catch (e) { } await client.auth.signOut(); localStorage.removeItem(CACHE); localStorage.removeItem(OUT); localStorage.removeItem(CUR); location.reload() } };
    return uid;
  })();
  ready.catch(e => { console.error(e); if (/supabase-js/.test(String(e && e.message))) whenBody().then(() => { const o = overlay(`<h2>Connexion nécessaire</h2><p>Au premier lancement sur cet appareil, Registre doit télécharger sa bibliothèque de synchronisation. Vérifie ta connexion internet puis réessaie.</p><div class="row"><button class="pr" id="sbretry">Réessayer</button></div>`); o.querySelector('#sbretry').onclick = () => location.reload() }) });

  function postToken(s) {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'auth', token: s.access_token, url: cfg.url, key: cfg.key });
    if (navigator.serviceWorker) navigator.serviceWorker.ready.then(r => r.active && r.active.postMessage({ type: 'auth', token: s.access_token, url: cfg.url, key: cfg.key }));
  }

  /* ---------- état de synchronisation ---------- */
  let stEl = null;
  function status() {
    if (!stEl) { stEl = document.createElement('div'); stEl.id = 'sbst'; document.body.appendChild(stEl) }
    const n = out.size, off = !navigator.onLine;
    stEl.textContent = off ? `Hors ligne${n ? ' · ' + n + ' en attente' : ''}` : n ? (lastErr ? `Envoi bloqué (${n}) : ${lastErr}` : `Synchronisation · ${n}`) : '';
    stEl.style.maxWidth = '92vw'; stEl.style.whiteSpace = 'normal';
    stEl.classList.toggle('on', off || n > 0);
  }
  addEventListener('online', () => { status(); flush(); pull() });
  addEventListener('offline', status);

  /* ---------- lecture ---------- */
  function emit(fromCache) {
    clearTimeout(emitT);
    emitT = setTimeout(() => {
      const docs = [...items.entries()].map(([id, d]) => ({ id, data: () => d }));
      const snap = { docs, metadata: { fromCache: !!fromCache } };
      listeners.forEach(l => { try { l.next(snap) } catch (e) { console.error(e) } });
    }, fromCache === 'now' ? 0 : 120);
  }
  function apply(row, fromPull) {
    if (!row || !row.id) return false;
    if (fromPull && row.updated_at && (!cursor || row.updated_at > cursor)) cursor = row.updated_at;
    if (out.has(row.id)) { console.info('version distante ignorée : modification locale en attente', row.id); return false }   // la modification locale en attente l'emporte
    if (row.deleted || row.data == null) items.delete(row.id); else items.set(row.id, row.data);
    return true;
  }
  /* jeton de session : le rafraîchir s'il a expiré pendant que l'app dormait */
  async function fresh(force) {
    try {
      const { data } = await client.auth.getSession(), ss = data && data.session;
      if (!force && ss && ss.expires_at && ss.expires_at * 1000 > Date.now() + 60000) return true;
      const r = await client.auth.refreshSession();
      if (r.error || !r.data.session) { lastErr = 'session expirée, reconnecte-toi (Réglages › Compte)'; return false }
      return true;
    } catch (e) { return false }
  }
  const isJwt = e => /jwt|token|401|PGRST30/i.test(String((e && (e.message || e.code)) || e));
  async function pull() {
    if (!client || !uid || !navigator.onLine) return false;
    await fresh();
    let changed = false, from = cursor, fromId = null;
    for (let page = 0; page < 500; page++) {
      let q = client.from('items').select('id,data,deleted,updated_at').eq('user_id', uid).order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(1000);
      if (from && fromId) q = q.or(`updated_at.gt."${from}",and(updated_at.eq."${from}",id.gt."${fromId}")`);
      else if (from) q = q.gte('updated_at', from);
      const { data, error } = await q;
      if (error) { console.warn(error); if (isJwt(error) && page === 0 && await fresh(true)) { page--; continue } return changed }
      data.forEach(r => { if (apply(r, true)) changed = true });
      if (data.length < 1000) break;
      from = data[data.length - 1].updated_at; fromId = data[data.length - 1].id;
    }
    wr(CACHE, Object.fromEntries(items)); wr(CUR, cursor);
    return changed;
  }
  function subscribe() {
    client.channel('items-' + uid).on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: 'user_id=eq.' + uid }, p => {
      if (apply(p.new && p.new.id ? p.new : p.old)) { wr(CACHE, Object.fromEntries(items)); wr(CUR, cursor); emit(false) }
    }).subscribe();
    document.addEventListener('visibilitychange', async () => { if (document.hidden) return; await fresh(); flush(); pull().then(c => c && emit(false)) });
  }

  /* ---------- écriture ---------- */
  function queue(id, data) {
    out.set(id, { data }); wr(OUT, Object.fromEntries(out));
    if (data == null) items.delete(id); else items.set(id, data);
    wr(CACHE, Object.fromEntries(items));
    status(); clearTimeout(flushT); flushT = setTimeout(flush, 300); emit(true);
  }
  async function flush() {
    if (flushing || !client || !uid || !out.size || !navigator.onLine) { status(); return }
    flushing = true; let ok = false, single = flushSingle;
    try {
      await fresh();
      const batch = [...out.entries()].filter(([id]) => !skipped.has(id)).slice(0, single ? 1 : 400);
      if (!batch.length) { lastErr = skipped.size + ' élément(s) refusé(s) par la base'; return }
      const rows = batch.map(([id, o]) => ({ user_id: uid, id, data: o.data, deleted: o.data == null }));
      let { error } = await client.from('items').upsert(rows, { onConflict: 'user_id,id' });
      if (error && isJwt(error) && await fresh(true)) ({ error } = await client.from('items').upsert(rows, { onConflict: 'user_id,id' }));
      if (error && !single && batch.length > 1 && /^(22|23)/.test(String(error.code || ''))) { flushSingle = true; flushing = false; setTimeout(flush, 50); return }
      if (error && single && /^(22|23)/.test(String(error.code || ''))) { console.warn('élément refusé par la base', batch[0][0], error); skipped.add(batch[0][0]); flushSingle = false; error = null }
      else if (error) throw error;
      ok = true;
      lastErr = skipped.size ? skipped.size + ' élément(s) refusé(s) par la base' : '';
      batch.forEach(([id, o]) => { if (out.get(id) === o && !skipped.has(id)) out.delete(id) });
      wr(OUT, Object.fromEntries(out));
    } catch (e) { console.warn('envoi reporté', e); lastErr = String((e && (e.message || e.details || e.code)) || e).slice(0, 140); setTimeout(flush, 15000) }
    finally { flushing = false; status(); if (ok && out.size) setTimeout(flush, 50) }
  }
  setInterval(flush, 30000);

  /* ---------- interface compatible ---------- */
  const db = {
    collection() {
      return {
        doc(id) {
          return {
            set: obj => { queue(id, JSON.parse(JSON.stringify(obj))); return Promise.resolve() },
            delete: () => { queue(id, null); return Promise.resolve() }
          }
        },
        onSnapshot(next, error) {
          listeners.push({ next, error });
          emit('now');
          ready.then(async () => { status(); await pull(); emit(false); subscribe(); flush() }).catch(e => error && error(e));
          return () => { listeners = listeners.filter(l => l.next !== next) };
        }
      }
    }
  };
  const user = { id: async () => ready };
  const assets = {
    async upload(file) {
      await ready;
      const ext = (file.type && file.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const path = `${uid}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error } = await client.storage.from('photos').upload(path, file, { contentType: file.type || 'image/jpeg', upsert: false });
      if (error) throw error;
      return { id: path };
    },
    async delete(id) { await ready; await client.storage.from('photos').remove([id]) }
  };
  window.claude = { use: async name => name === 'db' ? (await ready, db) : name === 'user' ? (await ready, user) : name === 'assets' ? assets : null };

  /* ---------- service worker (hors ligne, photos, mises à jour) ---------- */
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(reg => {
      if (!reg) return;
      reg.addEventListener('updatefound', () => {
        const w = reg.installing; if (!w) return;
        w.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) {
            whenBody().then(() => {
              const b = document.createElement('button');
              b.textContent = 'Nouvelle version disponible · Recharger';
              b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:10px;z-index:9998;border:0;border-radius:999px;padding:10px 16px;background:#0d8288;color:#fff;font:600 14px system-ui,sans-serif;box-shadow:0 4px 16px #0004';
              b.onclick = () => { w.postMessage({ type: 'skip' }); };
              document.body.appendChild(b);
            });
          }
        });
      });
    }).catch(e => console.warn('service worker', e));
    let reloaded = false; const hadCtrl = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtrl && !reloaded) { reloaded = true; location.reload() } });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'needAuth' && client) client.auth.getSession().then(({ data }) => data.session && postToken(data.session)) });
  }
})();

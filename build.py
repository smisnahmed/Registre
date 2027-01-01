"""Construit l'app autonome à partir du fichier Registre (artifact) : python3 build.py <source.html>"""
import sys, re
src = sys.argv[1] if len(sys.argv) > 1 else '/home/claude/registre/index.html'
s = open(src, encoding='utf8').read()

def rep(a, b, n=1):
    global s
    c = s.count(a)
    assert c == n, (c, a[:80])
    s = s.replace(a, b)

# 1. photos servies par le service worker (chemin relatif au site)
rep("const blob=id=>'/_blob/'+encodeURIComponent(id);", "const blob=id=>'_blob/'+id.split('/').map(encodeURIComponent).join('/');")

# 2. manifeste, icônes, supabase-js et couche de données, avant le script de l'app
rep('<title>Registre personnel</title>', '''<title>Registre personnel</title>
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#0d8288">
<link rel="icon" href="icon-192.png">
<link rel="apple-touch-icon" href="icon-192.png">
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="sb.js"></script>''')

# 3. compte dans les réglages
rep("""<h2>Sauvegarde et rappels</h2><p class="mu">${esc(modeTxt())} · ${n} élément${n>1?'s':''}.</p>""", """<h2>Sauvegarde et rappels</h2><p class="mu">${esc(modeTxt())} · ${n} élément${n>1?'s':''}.</p>"""+'${window.registreCompte?`<h3>Compte</h3><p class="hint">Connecté : ${esc(window.registreCompte.email)}</p><div class="fa" style="justify-content:flex-start;gap:8px"><button class="btn sm ghost" data-a="sbLink">Lien pour un autre appareil</button><button class="btn sm ghost" data-a="signOut">Se déconnecter</button></div><p class="hint">Le lien contient l’adresse de ta base et sa clé publique, pas ton mot de passe : envoie-le-toi (e-mail, WhatsApp à toi-même) et ouvre-le sur l’autre appareil.</p>`:\'\'}')
rep(" case'close':close();break;", " case'close':close();break;\n case'sbLink':{const l=window.registreCompte.setupLink();(navigator.share?navigator.share({title:'Registre',url:l}):navigator.clipboard.writeText(l).then(()=>toast('Lien copié'))).catch(()=>{navigator.clipboard&&navigator.clipboard.writeText(l).then(()=>toast('Lien copié'))});break}\n case'signOut':confirmBox('Se déconnecter de cet appareil ? Les données restent dans ta base.','Se déconnecter',()=>window.registreCompte&&window.registreCompte.signOut());break;")

open('index.html', 'w', encoding='utf8').write(s)
print('index.html construit', len(s))

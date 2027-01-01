# Registre personnel

Application personnelle (tâches, dossiers, finances, journal, habitudes, véhicule, ma journée), installable sur Android et sur ordinateur, avec les données dans une base Supabase privée.

## Mise en route (une seule fois)

1. **Base Supabase** : dans le projet Supabase, ouvrir *SQL Editor*, coller le contenu de `schema.sql`, cliquer *Run*.
2. **Connexion par e-mail** : dans *Authentication › Sign In / Providers*, garder *Email* activé. Pour éviter l'e-mail de confirmation, on peut désactiver *Confirm email*.
3. **Ouvrir l'app** : https://smisnahmed.github.io/registre/
   - saisir l'adresse du projet (*Project URL*) et la clé publique *anon* (Project Settings › API) ;
   - créer le compte (e-mail + mot de passe), puis se connecter.
4. **Installer** :
   - Android (Chrome) : menu ⋮ › *Installer l'application* ;
   - ordinateur (Chrome ou Edge) : icône d'installation dans la barre d'adresse.
5. **Reprendre les données** : dans l'ancienne app, Réglages › Sauvegarde complète › Exporter ; dans la nouvelle, Réglages › Importer ce fichier.

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `index.html` | L'application (construite par `build.py` à partir de la version Claude) |
| `sb.js` | Couche de données : Supabase, cache local, file d'attente hors ligne, photos |
| `sw.js` | Service worker : fonctionnement hors ligne, photos privées, mises à jour |
| `manifest.webmanifest`, `icon-*.png` | Installation comme application |
| `schema.sql` | Table, règles de sécurité, temps réel et dossier photos dans Supabase |

La clé *anon* est publique par conception ; les données sont protégées par les règles de sécurité (chaque ligne n'est lisible que par son propriétaire). Ne jamais utiliser la clé *service_role* dans l'app.

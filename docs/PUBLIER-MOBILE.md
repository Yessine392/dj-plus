# Installer DJ + sur ton téléphone et le publier sur les stores

Tout se construit **dans le cloud avec EAS** (Expo Application Services) : pas besoin d'Android Studio ni de Mac/Xcode.
Les commandes se tapent dans un terminal, à la racine du projet (`dj-plus/`), après `npm install`.

## Ce qui est déjà prêt dans le dépôt

| Élément | Où | Détail |
| --- | --- | --- |
| Profils de build | `eas.json` | `development` (appli de dev), `preview` (APK Android à installer directement / iPhone enregistrés), `production` (AAB Play Store + build App Store, numéro de version incrémenté tout seul) |
| Icône officielle | `assets/icon.png` + icônes adaptatives Android | régénérées depuis le logo de `public/icon-512.png` par `python3 scripts/generate-icons.py` |
| Écran de démarrage | plugin `expo-splash-screen` | logo sur fond `#0b0d12` |
| Son en arrière-plan | plugin `react-native-audio-api` + `src/native/backgroundAudio.ts` | iOS : session audio « playback » (le son continue écran verrouillé et avec le bouton silencieux) ; Android : service de premier plan « lecture multimédia » + notification avec lecture/pause |
| Écran toujours allumé | `expo-keep-awake` | tant qu'une platine joue |
| Encoches / barre système | `react-native-safe-area-context` | l'interface ne passe plus sous la barre d'état ni la barre de navigation Android |
| Permissions Android | `app.json` | seulement Internet, notifications, service de lecture, wake lock. Micro, stockage externe et « superposition » sont **bloqués** (rien à justifier sur le Play Store) |
| Chiffrement iOS | `ITSAppUsesNonExemptEncryption = false` | évite la question « export compliance » à chaque envoi |

Identifiants de l'appli : `com.yessine.djplus` (Android et iOS). Une fois publiée sur un store, on ne peut plus le changer : c'est le moment si tu en veux un autre.

## Étape 1 — Compte Expo (gratuit)

1. Crée un compte sur https://expo.dev/signup.
2. Dans le terminal :
   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest init        # relie le projet à ton compte (ajoute projectId dans app.json)
   ```
3. Variables d'environnement des sources (une fois) — sur expo.dev › projet › *Environment variables*, pour les environnements `preview` et `production` :
   - `EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID`
   - `EXPO_PUBLIC_SPOTIFY_CLIENT_ID`
   
   Le secret SoundCloud reste sur Vercel : l'appli passe par `https://dj-plus.vercel.app/api/soundcloud/token` (déjà réglé dans `eas.json`).
4. Adresses de retour à **ajouter** dans les tableaux de bord développeur (en plus de celles du site web) :
   - Spotify : `djplus://spotify`
   - SoundCloud : `djplus://soundcloud`

Le forfait gratuit d'EAS suffit pour commencer (quelques builds par mois, file d'attente plus lente).

## Étape 2 — Essayer sur ton Android tout de suite (sans Play Store)

```bash
npx eas-cli@latest build --profile preview --platform android
```

À la fin, EAS donne un lien et un QR code : ouvre-le sur le téléphone, télécharge l'APK et autorise « installer des applis inconnues ». C'est la façon la plus rapide de tester les fonctions natives (son, arrière-plan, notification).

## Étape 3 — Essayer sur iPhone

Il faut un **compte Apple Developer** (99 $/an, https://developer.apple.com/programs/enroll/ — compte individuel, validation en 1–2 jours).

```bash
npx eas-cli@latest device:create                     # enregistre ton iPhone (lien à ouvrir sur le téléphone)
npx eas-cli@latest build --profile preview --platform ios
```

EAS crée lui-même les certificats et profils (réponds « oui » quand il demande de se connecter à Apple).

## Étape 4 — Publier sur Google Play

1. Compte **Google Play Console** : https://play.google.com/console/signup — 25 $ une seule fois + vérification d'identité.
2. Crée l'appli dans la Console (nom « DJ + », gratuite, catégorie *Musique et audio*) et remplis : politique de confidentialité (une page web suffit), classification du contenu, public cible, sécurité des données (l'appli n'envoie aucune donnée perso à un serveur à nous ; les connexions SoundCloud/Spotify vont directement chez eux).
3. Build + envoi :
   ```bash
   npx eas-cli@latest build --profile production --platform android
   npx eas-cli@latest submit --profile production --platform android
   ```
   Le premier envoi doit être fait **à la main** dans la Console (téléverser le `.aab`) ; ensuite `eas submit` marche, avec une clé de compte de service Google (guide : https://docs.expo.dev/submit/android/).
4. **Compte personnel créé récemment** : Google impose un test fermé avec **au moins 12 testeurs pendant 14 jours d'affilée** avant d'ouvrir la production. Ajoute des amis (adresses Gmail) dans *Tests › Test fermé* dès le premier build.

Les visuels du store (captures, icône 512, bannière) sont dans le kit `kit-dj-plus.zip` des fichiers du projet.

## Étape 5 — Publier sur l'App Store

```bash
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --profile production --platform ios
```

`eas submit` crée la fiche dans App Store Connect si besoin et envoie le build dans **TestFlight** (test sur ton iPhone et jusqu'à 10 000 testeurs). Ensuite, dans App Store Connect : captures d'écran (iPhone 6,9" obligatoire), description, politique de confidentialité, puis *Soumettre pour vérification* (en général 1 à 3 jours).

Point d'attention pour la vérification Apple et Google : l'appli lit des fichiers locaux et des sources officielles (SoundCloud via son API). Ne mets pas « Spotify » ou « Deezer » en avant dans le nom ni les captures : l'appli **importe des playlists** de ces services mais ne lit pas leur musique.

## Ce qui reste propre au web

- Enregistrement du mix, contrôleurs MIDI, glisser-déposer et raccourcis clavier ne marchent que sur la version web pour l'instant (les boutons sont masqués sur téléphone).
- Mettre à jour l'appli = refaire un build `production` et l'envoyer (les mises à jour « over the air » via `expo-updates` ne sont pas encore activées).

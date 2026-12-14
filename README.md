# DJ +

Application DJ mobile (iPhone et Android) en React Native / Expo.

## Fonctions de l'MVP

- **2 decks** avec lecture, pause, **CUE** façon CDJ (pose le cue à l'arrêt, revient au cue en lecture), cue calé sur la grille de beats
- **Tempo** ±8 / ±16 / ±50 %, **key lock** (tempo sans changer la tonalité), **SYNC** (tempo + phase, gère le demi/double tempo)
- **Détection automatique du BPM** et de la grille de beats
- **EQ 3 bandes** (kill à -26 dB), volume par voie, **crossfader** à puissance constante
- **Waveform** de chaque morceau, tap pour se déplacer
- **Bibliothèque** : fichiers du téléphone + morceaux en ligne gardés avec « + » (analysés, utilisables par l'AUTO DJ)
- **En ligne** : une seule recherche sur **Audius** (gratuit, sans compte), **SoundCloud** et **Jamendo**, tendances par genre, BPM et tonalité affichés quand la source les donne
- **Playlists** : import **Spotify**, **Deezer** ou **liste collée** (CSV Exportify/TuneMyMusic/Soundiiz, ou « Artiste - Titre »), chaque titre retrouvé sur les sources en ligne

## Spotify et Deezer

Ni Spotify ni Deezer ne donnent l'audio à une app DJ sans accord partenaire :

- **Spotify** est disponible dans rekordbox, djay, Serato, VirtualDJ, Cross DJ et edjing depuis 2025-2026, via un programme partenaire. L'API publique ne donne que les métadonnées, en mode développeur limité à 5 utilisateurs ; le mode étendu demande une entreprise et une audience importante.
- **Deezer** : l'API publique ne donne que des extraits de 30 s. Un accord passe par Deezer for Business.

L'app importe donc les playlists (titres, artistes, durées, ISRC) et retrouve chaque morceau sur les sources qui donnent l'audio complet (`src/sources/registry.ts`, `matching.ts`) :

| Source | Audio | Ce qu'il faut |
| --- | --- | --- |
| Audius | morceaux entiers | rien (API publique, vérifiée le 10/12/2026) |
| SoundCloud | morceaux entiers | compte développeur (abonnement Artist Pro) + compte SoundCloud de l'utilisateur |
| Jamendo | morceaux entiers (Creative Commons) | `client_id` gratuit |
| Spotify | métadonnées seulement | `client_id` ; en mode développeur, seules **tes propres** playlists sont lisibles (5 testeurs Premium max) |
| Deezer | métadonnées seulement | rien pour les playlists publiques ; sur le web, passe par `api/deezer.js` (Deezer n'autorise pas les appels directs depuis un navigateur) |

La correspondance compare titre, artiste, durée, version (remix ≠ original, mais « Extended Mix » = original) et l'ISRC quand les deux côtés l'ont. Les correspondances sont mémorisées, se corrigent à la main (appui long) et sont recherchées à nouveau quand une nouvelle source est connectée.

Chaque source implémente `OnlineSource` (`src/sources/types.ts`) : brancher Beatport, Tidal ou un vrai flux Spotify/Deezer le jour où un accord existe = un fichier de plus dans `SOURCES`.

## Lancer l'app

```bash
npm install
cp .env.example .env    # renseigner les identifiants SoundCloud / Spotify
npx expo run:ios        # ou: npx expo run:android
```

Le moteur audio (`react-native-audio-api`) est un module natif : l'app ne tourne **pas dans Expo Go**, il faut un build de développement (`npx expo run:*` en local ou `npx eas-cli@latest build --profile development`).

**Installer l'appli sur un téléphone ou la publier sur Google Play / l'App Store** : voir [docs/PUBLIER-MOBILE.md](docs/PUBLIER-MOBILE.md) (profils EAS prêts dans `eas.json`).

## Commandes

- **Hot cues** : pads 1–4 (pose le point s'il est vide, sinon saute dessus ; appui long pour effacer)
- **Boucles** : ⟳1 / ⟳2 / ⟳4 / ⟳8 temps, calées sur la grille ; appuyer à nouveau pour sortir
- **Filtre** : à gauche passe-bas, à droite passe-haut, double tap pour remettre au centre
- **Effets** : ÉCHO calé sur le tempo (1/4, 1/2, 3/4 ou 1 temps) et REVERB, par deck
- **Waveform zoomée** qui défile, avec la grille de beats (trait plein toutes les 4 mesures)
- **VU-mètre** par deck
- **REC** (version web) : enregistre le mix **sans perte** (WAV 16 bits, la qualité du moteur audio), le micro compris. L'enregistrement est écrit sur l'appareil toutes les 2 secondes : un set de 2 heures ne remplit pas la mémoire, et si l'onglet se ferme ou plante, le mix est **récupéré** au lancement suivant
- **MIC** (version web) : parler sur le mix. Réglage du niveau, VU-mètre, **Talkover** (la musique baisse d'environ 9 dB tant que le micro est ouvert) et **HP** (voix aussi dans les haut-parleurs ; coupé par défaut pour éviter l'effet Larsen sur téléphone). La voix est enregistrée avec le mix
- **MIXES** : la liste des mixes enregistrés. Écoute (toucher la waveform ou un morceau de la tracklist pour y aller), renommer (✎), **MP3 320 kbps**, **WAV**, **Partager** (feuille de partage du téléphone : WhatsApp, Instagram, Drive… avec la tracklist en texte ; téléchargement sur ordinateur), **Tracklist horodatée** copiée (format `0:00 Artiste - Titre` : dans une description YouTube elle devient des chapitres, et elle se colle telle quelle sur SoundCloud ou Mixcloud), **fichier CUE**, et pour les réseaux un **visuel** carré (post) ou 9:16 (story) avec la waveform et la tracklist, et un **clip vidéo de 30 s** vertical (platine qui tourne, spectre, morceau en cours) pris à l'endroit écouté ou sur le passage le plus fort du mix. Espace de stockage utilisé affiché en bas
- **Glisser-déposer** (version web) : déposer un fichier à gauche charge le deck A, à droite le deck B
- **Installation** : sur le site, « Ajouter à l'écran d'accueil » installe DJ + comme une app
- **Tonalité automatique** (notation Camelot, ex. `8A` = La mineur) affichée sur chaque deck, avec un indicateur de compatibilité harmonique avec l'autre deck (vert = compatible, orange = montée d'énergie, rouge = dissonant). Sans key lock, la tonalité affichée suit le tempo.
- **BPM plus précis** (recherche fine à 0,05 BPM près) et **correction** : `÷2`, `×2`, **TAP** (taper 4 fois sur le temps)
- **Nudge** ◀ ▶ : maintenir pour ralentir/accélérer de 4 % et recaler les temps à l'oreille
- **Alerte fin de morceau** : le deck clignote en rouge pendant les 30 dernières secondes
- **Bibliothèque sauvegardée** (fichiers conservés après fermeture de l'app ou rechargement de la page), analyse BPM/tonalité en arrière-plan, **recherche** (sans tenir compte des accents), **tri** par date, titre, BPM ou tonalité, filtre **« Mixe avec A/B »** qui propose les morceaux compatibles (tonalité + tempo) avec ce qui joue sur l'autre deck, ✓ sur les morceaux déjà joués, appui long pour retirer un morceau
- **Sampler** 6 pads (horn, sirène, laser, riser, kick, clap) générés par l'app ; appui long pour mettre ton propre son ; volumes **SAMPLER** et **MASTER**
- **AUTO ⇄** : transition automatique du crossfader sur 16 temps
- **Waveform en couleurs** : basses dans la couleur du deck, médiums en ambre, aigus en blanc (on voit d'un coup d'œil où sont le kick, les voix, les charlestons)
- **Volume automatique** : chaque morceau est égalisé au chargement (TRIM·A), le bouton **TRIM** ajuste par-dessus (±12 dB)
- **Beat jump** ◀4 ◀1 1▶ 4▶ (déplace aussi la boucle active), **boucle ½ / ×2**, **Q** quantize (hot cues calés sur le temps, sans casser la phase)
- **BRAKE** : arrêt façon vinyle
- **Indicateur de phase** entre les decks : 4 témoins de temps par deck et une aiguille qui montre l'écart en ms (vert = calés)
- **SET** : historique du set (ordre, heure, BPM, tonalité) et export de la tracklist (copie + fichier .txt sur le web, partage sur téléphone)
- **Fluidité** : seules les waveforms, le temps et les VU-mètres sont redessinés pendant la lecture
- **Pads à modes** : HOT CUE (8 hot cues), BOUCLE (½ à 16 temps, ½ / ×2), ROLL (maintenir : boucle 1/16 à 8 temps, puis retour là où le morceau en serait), SAUT (±½ à ±16 temps)
- **SPIN** : retour arrière façon vinyle (le disque repart en arrière et s'arrête)
- **FLANGER** (balayage sur 2 mesures) et **TRANS** (coupures calées sur le temps) ; **TEMPS FX** règle la durée de l'écho et du TRANS (1/8 à 1 temps)
- **AUTO DJ** : enchaîne tout seul. Il prend d'abord la file d'attente (bouton + dans la bibliothèque), sinon le meilleur morceau pas encore joué (tonalité compatible et tempo proche), le cale sur le temps et fait la transition 16 temps avant la fin. Bouton « Autre ⏭ » pour changer le prochain morceau.
- **Cues mémorisés** : le point de cue et les 8 hot cues sont gardés pour chaque morceau
- **Stems** : bouton « ✂ STEMS » sur chaque deck pour séparer le morceau en **voix / batterie / basse / instruments**. Touche = couper / remettre, appui long = solo. « Toujours » sépare automatiquement chaque morceau chargé. Le bouton **STEMS ✓** à côté d'AUTO fait des **transitions par stems** : la voix sortante part dès le début, la nouvelle voix n'arrive qu'à 70 %, les basses s'échangent d'un coup à mi-chemin, la batterie entrante arrive en premier. Aussi au MIDI (séparer, couper chaque stem). Voir « Stems : comment et limites » plus bas.
- **Mode compact** (⊟) : cache pads, effets et sampler sur les petits écrans
- **Contrôleur MIDI** (version web, Chrome / Edge / Opera) : bouton MIDI, puis « Apprendre » et toucher le bouton ou potard du contrôleur. Lecture, cue, sync, 8 hot cues, boucle, brake, volume, tempo, EQ, filtre, écho, crossfader, master et sampler. La configuration est gardée et le contrôleur se reconnecte tout seul.
- **Clavier (ordinateur)** : deck A `Q` lecture, `W` cue, `A` sync, `1`–`4` hot cues, `E`/`R` nudge ; deck B `P`, `O`, `L`, `7`–`0`, `U`/`I` nudge ; flèches gauche/droite pour le crossfader, flèche bas pour le centrer, flèche haut pour AUTO ; sampler `Z` `X` `C` `V` `B` `N` ; brake `S` (A) et `K` (B)

## Version web

```bash
npm run build:web   # copie le module key lock puis génère dist/
```

La version web utilise la Web Audio API du navigateur.

### Déploiement Vercel

Le dépôt contient `vercel.json` (build `expo export`, dossier `dist/`) et une fonction `api/soundcloud/token.js` qui garde le secret SoundCloud côté serveur. Variables d'environnement à définir dans Vercel :

| Variable | Rôle |
| --- | --- |
| `EXPO_PUBLIC_SOUNDCLOUD_CLIENT_ID` | identifiant de l'app SoundCloud (visible dans l'app) |
| `SOUNDCLOUD_CLIENT_ID` / `SOUNDCLOUD_CLIENT_SECRET` | utilisés uniquement par la fonction serveur |
| `EXPO_PUBLIC_SPOTIFY_CLIENT_ID` | import des playlists Spotify |
| `EXPO_PUBLIC_JAMENDO_CLIENT_ID` | source Jamendo (facultatif) |
| `ANTHROPIC_API_KEY` | compagnon IA : conversation avec Claude, utilisée uniquement par `api/ai.js` (facultatif) |

Audius et Deezer ne demandent aucune variable. `api/deezer.js` relaie l'API publique de Deezer pour la version web (lecture seule, chemins limités).

Adresses de retour à déclarer chez SoundCloud et Spotify : `https://<ton-domaine>.vercel.app/soundcloud` et `https://<ton-domaine>.vercel.app/spotify`.

Sans ces variables, le site fonctionne avec les fichiers importés, Audius, les playlists Deezer et les listes collées.

## Tests

```bash
npm test                              # tests unitaires : BPM, tonalité, waveform, crossfader, MIDI…
npm run typecheck                     # appli + tests unitaires + tests E2E
npm run lint                          # ESLint (npx expo lint)
npm run build:web && npm run test:e2e # tests de bout en bout Playwright (téléphone + ordinateur)
```

Les tests de bout en bout (`e2e/`) tournent sur la version web avec des morceaux WAV générés à la volée : import, analyse BPM/tonalité, lecture, SYNC, hot cues, AUTO DJ, bibliothèque conservée au rechargement. Ils échouent aussi si la page affiche une erreur JavaScript. En local, Playwright a besoin de Chromium : `npx playwright install chromium`.

La CI GitHub Actions (`.github/workflows/ci.yml`) lance tout cela à chaque pull request et à chaque push sur `main`. En cas d'échec des tests E2E, le rapport Playwright (captures, traces) est téléchargeable depuis la page du run.

## Compagnon IA

Bouton **✦ IA** en haut et barre violette sous le crossfader : le compagnon propose le meilleur morceau suivant
(tonalité, tempo, énergie, direction du set), prévoit la transition (fondu, échange de basses, filtre, écho, coupe),
donne des conseils en direct avec un bouton pour corriger, note le set, et pilote un AUTO DJ plus malin.
Il fonctionne hors ligne ; avec `ANTHROPIC_API_KEY` dans Vercel, l'onglet Coach discute librement avec Claude.
Détails : [docs/COMPAGNON-IA.md](docs/COMPAGNON-IA.md).

## Stems : comment et limites

La séparation est faite **sur l'appareil, sans serveur ni téléchargement de modèle**, par traitement du signal (`src/audio/stems.ts`) :
séparation harmonique / percussive par filtres médians sur le spectrogramme (la batterie), bande grave de la partie harmonique (la basse),
extraction du centre stéréo dans le registre de la voix (la voix), et le reste (les instruments). Les quatre stems s'additionnent exactement
au morceau d'origine : tout allumé, on entend le morceau tel quel.

- **Vitesse** : environ 2 s par minute de musique sur un ordinateur récent (navigateur) ; plus lent sur téléphone, surtout dans l'appli native (moteur JavaScript Hermes). Une barre de progression s'affiche et on peut annuler ; le morceau continue de jouer pendant le calcul et passe sur les stems sans coupure.
- **Qualité** : nettement en dessous des stems « IA » de djay / Serato / rekordbox. Les synthés ou claviers placés au centre passent en partie dans la voix, la réverb et les voix très larges en stéréo restent dans les instruments, une basse très percussive peut partir dans la batterie. C'est parfait pour couper une basse ou la batterie pendant une transition, moins pour un a cappella propre.
- **Mémoire** : les stems occupent environ 3 fois le morceau décodé (≈ 300 Mo pour 5 min) ; limite à 15 min par morceau. Ils ne sont pas gardés : il faut recalculer après avoir rechargé le morceau.
- **Processeur** : avec KEY LOCK sur la version web, chaque deck en stems fait tourner 3 time-stretchers au lieu d'un.
- **Évolution prévue** : l'interface `StemSeparator` permet de brancher un vrai modèle neuronal (Demucs / HTDemucs en ONNX via WebGPU sur le web, ou `onnxruntime-react-native` dans l'appli) sans toucher au deck. Ces modèles pèsent 80 à 300 Mo et demandent un téléphone récent, d'où le choix d'une version DSP légère en premier.

## Structure

```
src/audio/      moteur : Deck (chaîne audio), engine (mixer), analysis (BPM, waveform), stems (séparation)
src/ai/         compagnon IA : suggestions, transitions, coach, bilan, commandes, lien avec Claude (api/ai.js)
src/sources/    fichiers locaux, sources en ligne (registry, Audius, SoundCloud, Jamendo), imports (Spotify, Deezer, texte), correspondance
src/ui/         composants : deck, knobs, faders, waveform
src/screens/    mixer, bibliothèque, mixes enregistrés
src/recording/  enregistrement (WAV + récupération), micro, MP3, tracklist/CUE, visuels et clip de partage
```

## Licences tierces

L'export MP3 utilise l'encodeur LAME en JavaScript (`@breezystack/lamejs`, LGPL). Il est chargé à part, uniquement quand on exporte un MP3, et peut être remplacé sans toucher au reste de l'app.

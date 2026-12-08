# DJ +

Application DJ mobile (iPhone et Android) en React Native / Expo.

## Fonctions de l'MVP

- **2 decks** avec lecture, pause, **CUE** façon CDJ (pose le cue à l'arrêt, revient au cue en lecture), cue calé sur la grille de beats
- **Tempo** ±8 / ±16 / ±50 %, **key lock** (tempo sans changer la tonalité), **SYNC** (tempo + phase, gère le demi/double tempo)
- **Détection automatique du BPM** et de la grille de beats
- **EQ 3 bandes** (kill à -26 dB), volume par voie, **crossfader** à puissance constante
- **Waveform** de chaque morceau, tap pour se déplacer
- **Bibliothèque** : fichiers du téléphone, **SoundCloud** (recherche + likes), **playlists Spotify et Deezer** retrouvées sur SoundCloud

## Spotify et Deezer

Ni Spotify ni Deezer ne donnent l'audio à une app DJ sans accord partenaire :

- **Spotify** est disponible dans rekordbox, djay, Serato, VirtualDJ, Cross DJ et edjing depuis 2025-2026, via un programme partenaire. L'API publique ne donne que les métadonnées, en mode développeur limité à 5 utilisateurs ; le mode étendu demande une entreprise et une audience importante.
- **Deezer** : l'API publique ne donne que des extraits de 30 s. Un accord passe par Deezer for Business.

L'app importe donc les playlists (titres, artistes, durées) et retrouve chaque morceau sur SoundCloud (`src/sources/matching.ts`). Les sources sont isolées dans `src/sources/` pour brancher un vrai flux Spotify/Deezer/Beatport/Tidal le jour où un accord existe.

## Lancer l'app

```bash
npm install
cp .env.example .env    # renseigner les identifiants SoundCloud / Spotify
npx expo run:ios        # ou: npx expo run:android
```

Le moteur audio (`react-native-audio-api`) est un module natif : l'app ne tourne **pas dans Expo Go**, il faut un build de développement (`npx expo run:*` en local ou `npx eas-cli@latest build --profile development`).

## Version web

```bash
npx expo export --platform web   # génère dist/
```

La version web utilise la Web Audio API du navigateur. Les fichiers audio importés marchent partout ; la connexion SoundCloud/Spotify demande un hébergement avec ta propre adresse (pour le retour OAuth).

## Tests

```bash
npm test          # BPM, waveform, crossfader, correspondance des morceaux
npm run typecheck
```

## Structure

```
src/audio/      moteur : Deck (chaîne audio), engine (mixer), analysis (BPM, waveform)
src/sources/    fichiers locaux, SoundCloud, Spotify, Deezer, correspondance
src/ui/         composants : deck, knobs, faders, waveform
src/screens/    mixer, bibliothèque
```

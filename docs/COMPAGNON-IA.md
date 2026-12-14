# Compagnon IA

Le compagnon suit le set en direct et aide le DJ sans jamais lui prendre la main : il propose, prévoit, conseille,
et chaque action est réversible (charger un morceau, le mettre en file, TON ±, SYNC, lancer la transition).

## Deux étages

| | Cerveau intégré (`src/ai/`) | Claude (`api/ai.js`) |
| --- | --- | --- |
| Où | sur l'appareil, hors ligne, instantané | sur le serveur Vercel, la clé reste côté serveur |
| Quoi | suggestions, plan de transition, conseils en direct, bilan du set, commandes simples FR/EN | conversation libre, explications, cours, avis sur le set |
| Coût | gratuit | tokens Claude (Opus 5.5, effort bas, réponses courtes) |

Sans clé Claude, tout fonctionne sauf la conversation libre : le Coach répond alors avec le cerveau intégré
(« que jouer ensuite ? », « monte l'énergie », « joue Daft Punk sur B », « analyse mon set », « lance l'auto dj »…).

## Ce que fait le cerveau intégré

- **Énergie des morceaux** (`src/audio/energy.ts`) : note de 1 à 10 calculée pendant l'analyse (volume de la partie forte,
  densité rythmique, brillance, tempo), courbe d'énergie du morceau, fin de l'intro et début de l'outro.
  Les morceaux déjà analysés reçoivent l'énergie en tâche de fond, sans toucher au BPM ni à la tonalité corrigés à la main.
- **Suggestions** (`suggest.ts`) : note sur 100 = harmonie (roue Camelot) + écart de tempo (demi / double tempo admis)
  + direction d'énergie (Monter, Tenir, Calmer ou Auto : échauffement les 20 premières minutes, puis vague montée / respiration)
  + variété (même artiste, même tonalité trop longtemps). Une tonalité qui clashe mais qu'un TON ±1/±2 rend compatible
  est proposée avec ce décalage, appliqué automatiquement au chargement.
- **Plan de transition** (`transition.ts`) : fondu long ou échange de basses (stems) quand tout colle, sortie au filtre
  quand on redescend, coupe sur le temps pour une grosse montée, sortie en écho quand tonalités ou tempos ne collent pas.
  La transition démarre à l'outro du morceau quand il y en a une assez longue.
- **AUTO DJ** : choisit avec ces suggestions, applique le plan (style, durée, TON, départ à l'outro).
- **Coach en direct** (`coach.ts`) : morceau qui se termine sans suite prête, tempo pas calé, tonalités qui se heurtent,
  deux basses en même temps ; chaque conseil a son bouton de correction.
- **Bilan du set** (`setReview.ts`) : note de chaque transition, courbe d'énergie, conseils.

## Claude

`api/ai.js` (Vercel) reçoit la conversation, un instantané compact du set (decks, 15 derniers morceaux, bibliothèque
jusqu'à 400 titres, suggestions du cerveau intégré, transition prévue) et la langue. Il appelle `claude-opus-5-5`
avec une sortie JSON structurée `{ reply, actions[] }`, un prompt système mis en cache, le repli automatique
(`fallbacks: "default"`) et un effort `low` pour répondre vite pendant un set. L'appli revérifie chaque action
(identifiants de morceaux connus, bornes) avant de l'exécuter.

### Mise en route

1. Créer une clé API sur https://platform.claude.com (compte Claude Console, facturation à l'usage).
2. Dans Vercel → projet dj-plus → Settings → Environment Variables : `ANTHROPIC_API_KEY` = la clé. Redéployer.
3. Facultatif : `AI_ALLOWED_ORIGINS` = `https://dj-plus.vercel.app` pour refuser les appels depuis d'autres sites.
4. Appli téléphone : elle appelle `https://dj-plus.vercel.app/api/ai` (ou `EXPO_PUBLIC_AI_URL`).

Garde-fous : 20 questions par minute et 300 par jour par adresse IP (par instance du serveur), corps limité à 160 Ko,
12 derniers messages, 2 000 tokens de réponse au plus.

## Voix

Sur la version web (Chrome, Edge, Safari), le bouton 🎤 dicte une question et 🔊 lit les réponses à voix haute.
Dans les applis téléphone, la touche dictée du clavier fait la même chose.

## Idées pour la suite

- Lire l'outro / l'intro sur la forme d'onde (marqueurs visibles) et caler le départ de la transition à la phrase de 16 temps.
- Suggestions depuis les sources en ligne (Audius) quand la bibliothèque n'a rien de compatible.
- Historique des sets pour apprendre les enchaînements préférés du DJ.
- Réponses en streaming pour un affichage mot à mot.

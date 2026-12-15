# Coach course

Appli web perso (PWA) d'entraînement à la course à pied, pensée pour le téléphone.

- Plan par étapes vers une allure objectif : d'abord 10 km, puis 20 km, par blocs de 4 semaines.
- Propositions de séances à choisir, jours libres, séances ajoutées à la main (ex. tapis chez le kiné).
- Courses lues depuis **intervals.icu** (relié à Garmin Connect) et séances envoyées sur la montre via intervals.icu.
- Prédictions 5 km / 10 km / 20 km / semi (VDOT de Daniels + Riegel).
- Ressenti après chaque séance (fatigue, douleur, difficulté) qui ajuste le plan.

Toutes les données restent dans le navigateur du téléphone (localStorage). Aucune donnée personnelle n'est dans ce dépôt.

## Règles du coach et sources

- 80/20 : une séance dure par semaine en plus de la sortie longue (Seiler 2010 ; Stöggl & Sperlich 2014).
- Sortie longue limitée à +10 % de la plus longue des 30 derniers jours (Frandsen et al., BJSM 2025).
- 4e semaine de chaque bloc allégée.
- Allures d'entraînement tirées de la forme actuelle, pas de l'objectif (Daniels).
- Fatigue haute deux fois de suite : fractionné allégé de 30 % ; douleur : sortie longue raccourcie ou fractionné remplacé.
- Séance clé ratée déplacée sur un footing à venir, jamais collée à la sortie longue ; footing raté non rattrapé.
- Sortie longue avec bloc à allure objectif : la 2e séance dure devient un footing avec lignes droites.
- Côtes (Barnes et al. 2013), fractionné court et long (méta-analyse HIIT 2021).

Règles inspirées des projets open source [OpenRun](https://github.com/mandel2000/openrun), [strava-running-coach](https://github.com/adrienpoly/strava-running-coach) et [Long Run Hybrid Coach](https://github.com/atomchung/long-run-hybrid-coach). Le code ici est écrit de zéro.

## Installer

Ouvrir la page sur le téléphone, puis « Ajouter à l'écran d'accueil ».

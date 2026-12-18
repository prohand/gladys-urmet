# Urmet

Pilotez vos interphones **Urmet CallMe** depuis Gladys : soyez prévenu quand on sonne à la platine de rue et ouvrez la porte ou le portail depuis Gladys, un tableau de bord ou une scène.

L'intégration utilise le même service en ligne que l'application **CallMe** d'Urmet (le cloud Urmet). Elle n'est ni éditée ni soutenue par Urmet.

## Prérequis

- Un interphone Urmet relié à l'application **CallMe** (Ipercom, ou 2Voice 1760 à jour), qui fonctionne déjà sur votre téléphone.
- L'e-mail et le mot de passe de votre compte CallMe.
- Pour recevoir les sonneries : le renvoi d'appel activé sur votre poste intérieur (mode « distant »), comme pour recevoir les appels dans l'application.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Urmet** et cliquez sur **Installer**.
3. Attendez que le conteneur démarre : l'intégration apparaît dans la liste.

## Configuration

Dans l'onglet **Configuration** de l'intégration :

- **E-mail** et **Mot de passe** : ceux de votre compte Urmet CallMe ;
- **Écouter la sonnette** : signale les sonneries des platines de rue (activé par défaut). Gladys ne décroche jamais : vos téléphones sonnent toujours normalement ;
- **Intervalle de rafraîchissement** : fréquence de lecture du cloud Urmet (noms des interphones, coupures secteur), 10 minutes par défaut.

Enregistrez : l'intégration se connecte et affiche son état. Le bouton **Tester la connexion** indique le nombre d'interphones et d'entrées trouvés.

## Appareils

Chaque interphone (chaque logement de votre compte) apparaît dans l'onglet **Découverte** sous le nom « Urmet … ». Ajoutez-le pour obtenir :

- une **sonnette**, qui passe à 1 quand on sonne puis revient à 0 quelques secondes plus tard ;
- un **bouton poussoir** par porte et par portail que votre logement peut ouvrir. Un appui ouvre la gâche (il n'y a pas d'état ouvert/fermé à relire).

Un badge « cloud » indique que la liaison avec Urmet fonctionne ; il passe à « injoignable » si la liaison est coupée, et affiche un point orange quand Urmet signale une coupure de l'alimentation principale de l'interphone.

## Scènes et tableaux de bord

**Déclencheurs de scène**

- **Sonnerie de l'interphone** : quelqu'un a sonné. Filtre possible par interphone. Variables : nom de l'interphone, appelant, platine de rue.
- **Changement de l'alimentation de l'interphone** : Urmet signale une coupure secteur ou son rétablissement. Filtres : interphone, type de changement.

**Actions de scène**

- **Ouvrir une porte de l'interphone** : choisissez l'interphone, la porte ou le portail, et l'entrée (nom ou numéro, vide pour la première). Résultats : `opened` (ouverture réussie) et le nom de l'entrée.
- **Rafraîchir les interphones Urmet** : relit le cloud tout de suite. Résultats : connecté, nombre d'interphones, nombre de coupures secteur.

**Widget « Interphones Urmet »**

Il affiche l'état de chaque interphone (en ligne, coupure secteur, injoignable), les dernières sonneries et jusqu'à quatre boutons d'ouverture (une confirmation est demandée avant d'ouvrir). Un réglage permet de le limiter à un seul interphone.

## Limites

- Tout passe par le cloud Urmet : sans Internet, ni sonnerie ni ouverture.
- La vidéo des caméras et la conversation ne sont pas prises en charge.
- Les interphones 2Voice qui ne savent pas ouvrir par message (micrologiciel ancien, modèles 1083) n'ont que la sonnette.

## Aide

Une question ou un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-urmet/issues).

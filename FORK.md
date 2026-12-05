# Investigation Board : le fork de Raphelvo

Ce fork part du module [Investigation Board](https://github.com/mordachai/investigation-board) de Gus (mordachai). Il garde tout ce que fait l'original et y ajoute de quoi monter un vrai tableau d'enquête : notes à la taille qu'on veut, texte qui tient sur la note, fils avec scotch et flèche, hypothèses, mode focus, zones et frise chronologique.

Le module garde le même identifiant (`investigation-board`). Il remplace donc l'original, sans toucher aux notes déjà posées dans tes scènes.

## Installation

1. Désinstalle le module « Investigation Board » d'origine s'il est installé.
2. Dans Foundry, ouvre **Modules complémentaires → Installer un module** et colle cette URL dans le champ « URL du manifeste » :

   ```
   https://github.com/Raphelvo/investigation-board/releases/latest/download/module.json
   ```

3. Active le module dans ton monde.

**Mises à jour** : « Rechercher les mises à jour » dans la liste des modules, puis Ctrl+Maj+R une fois dans le monde.

Version de Foundry requise : v14.

## Ce que le fork ajoute

### Facile à prendre en main

- **Créer là où on clique** : double-clic sur un endroit vide du tableau → un post-it apparaît à cet endroit. Clic droit sur un endroit vide → un petit menu pour choisir le type de note (post-it, photo, fiche, frise, liste de pistes, document image, média, punaise), créée à cet endroit.
- **Annuler** : **Ctrl + Z** ou le bouton ↶ de la barre d'outils annule ta dernière modification sur la scène : note créée, déplacée, agrandie, tournée, modifiée, supprimée, fil ajouté ou recoloré. Chacun annule ses propres modifications, joueurs compris. Une note supprimée revient avec ses fils.
- **Rétablir** : **Ctrl + Y** (ou **Ctrl + Maj + Z**) ou le bouton ↷ refait ce que tu viens d'annuler. Une nouvelle modification efface ce qui restait à rétablir.
- **En français** : tout le module (menus, fenêtres, réglages, Dossier d'enquête, cartes, aide) est traduit. Il suit la langue choisie dans Foundry (**Paramètres → Langue**) ; en anglais, rien ne change.
- **Rechercher** : **Ctrl + F** (ou le bouton loupe) ouvre une barre de recherche. Les notes qui contiennent le mot sont entourées et la vue se place sur la première ; **Entrée** passe à la suivante, **Maj + Entrée** revient à la précédente, **Échap** ferme. Majuscules et accents ne comptent pas (« elise » trouve « Élise »). Les joueurs ne trouvent jamais une note qui leur est cachée.
- **Aide intégrée** : le bouton **?** de la barre d'outils (ou **Maj + H**) affiche tous les gestes et raccourcis. Un message l'indique la première fois qu'on ouvre le tableau.

### Taille, rotation et texte des notes

- **Taille** : curseur « Note Size » (de 50 % à 400 %) dans la fenêtre d'édition des post-its, photos, fiches et frises. La note change de taille sur le tableau pendant que tu déplaces le curseur. Si tu fermes la fenêtre sans enregistrer, elle reprend sa taille.
- **Rotation** : curseur « Rotation », avec un dé pour une légère inclinaison au hasard et une flèche pour redresser. Les punaises et les fils suivent l'inclinaison.
- **À la molette**, au-dessus d'une note : **Alt + molette** l'agrandit ou la réduit, **Alt + Maj + molette** la fait tourner.
- **Texte qui tient sur la note** : un texte long rétrécit au lieu d'être coupé par « … ». Il n'est coupé qu'en dessous de 40 % de sa taille normale.
- **Police respectée** : si tu changes le texte, la police ou la taille de police et que le texte ne tient plus, la note s'agrandit (jusqu'à 4 fois) au lieu que l'écriture rétrécisse. Réduire une note avec le curseur ne la fait pas regrandir.
- La case de texte de la fenêtre d'édition est plus grande.

### Fils

- **Palette de couleur** : juste après avoir tiré un fil, une palette apparaît à côté de la souris (elle disparaît seule au bout de 5 secondes). Un **clic droit sur un fil** l'ouvre aussi, avec une corbeille pour supprimer le fil.
- **Scotch** : dans la palette, écris un texte dans la case couleur scotch et valide avec Entrée. Un bout de scotch apparaît au milieu du fil, avec ton texte toujours lisible à l'endroit.
- **Flèche** : le bouton → de la palette passe par aucune flèche, → (vers la note d'arrivée), ← et ↔. La flèche est dessinée sur le scotch.
- **Hypothèse** : le bouton « ? » entrelace une deuxième couleur dans la ficelle, comme un cordon bicolore. La deuxième couleur se choisit juste à côté. On le désactive quand l'hypothèse est confirmée. En style « circuit », l'hypothèse s'affiche en pointillés.

### Mode focus

- Clic droit sur une note → **Focus**, ou touche **F** au-dessus d'une note.
- La note et ses voisines restent nettes, tout le reste s'estompe.
- **Ctrl + molette** ajoute ou enlève un rang de voisins : rang 0 = la note seule, rang 1 = + les notes reliées, rang 2 = + les leurs, jusqu'à 10.
- Un bandeau en haut de l'écran indique la note et le rang. Pour sortir : **Échap**, **F** à nouveau, ou la croix du bandeau.
- Chaque joueur a son propre focus, qui ne change rien pour les autres.

### Ranger le tableau

- **Cadres** : clic droit sur un post-it, une fiche, une aide de jeu, un document ou une liste → **Cadre : emporte les notes posées dessus**. Quand on déplace le cadre, les notes posées dessus (leur centre est sur le cadre et elles sont plus petites que lui) partent avec. Une note verrouillée reste en place. **Alt + glisser** déplace le cadre seul. Le même menu désactive le cadre.
- **Aimant** : en déplaçant une note, elle s'aligne d'elle-même sur les bords et les centres des notes voisines, et une ligne rose montre sur quoi elle s'est alignée. **Maj** pendant le déplacement pour la poser librement ; le réglage « Aimanter les notes entre elles » désactive l'aimant.
- **Aligner / Répartir** : sélectionne plusieurs notes (Maj + clic, ou un rectangle de sélection), puis clic droit sur l'une d'elles → **Aligner** : à gauche, au centre, à droite, en haut, au milieu, en bas ; à partir de trois notes, **Répartir** horizontalement ou verticalement (espaces égaux). Une seule annulation remet tout en place.

### Zones

- 8 couleurs de post-it en plus (rose, violet, turquoise, vert pomme, rouge, bleu marine, kraft, gris).
- Clic droit → **Send to Back** pour passer une grande note derrière les autres (et **Bring to Front** pour l'inverse) : un grand post-it de couleur devient une zone.
- Fenêtre d'édition → **Text : At the top** pour mettre le texte en haut, comme un titre de zone.

### Frise chronologique

- Nouveau bouton **Create Timeline** dans la barre d'outils de dessin.
- Une ligne de texte = un repère sur la frise. Les étiquettes alternent au-dessus et au-dessous de la flèche.
- La frise se redimensionne et se tourne comme les autres notes, et on peut y relier des fils.

### Liste de pistes

- Nouveau bouton **Créer une liste de pistes** (icône liste cochée), aussi dans le menu du clic droit sur un endroit vide.
- Une ligne de texte = une piste avec sa case. Un **clic sur la case** coche la piste et la barre ; un deuxième clic la décoche.
- Dans la fenêtre d'édition : `[x]` devant une ligne = cochée, `# ` devant une ligne = un titre (sans case).
- Le texte rétrécit si la liste devient longue ; la feuille se redimensionne et se tourne comme les autres notes.

### Verrouiller le tableau (MJ)

- Bouton **cadenas** dans la barre d'outils (MJ seulement) : le tableau de la scène est verrouillé pour les joueurs.
- Les joueurs voient toutes les notes, peuvent les regarder de près (double-clic), utiliser le focus et la recherche, mais ne peuvent plus rien créer, déplacer, modifier, relier ou supprimer. Un bandeau « Tableau verrouillé par le MJ » le leur indique.
- Le MJ garde la main sur tout. Un deuxième clic sur le cadenas déverrouille.

### Tampons

- Les tampons (EVIDENCE, MISSING, DECEASED…) marchent sur toutes les notes sauf les punaises, post-its compris. Ils servent de statut.

## Raccourcis

| Action | Raccourci |
|---|---|
| Nouveau post-it à cet endroit | Double-clic sur un endroit vide |
| Choisir le type de note à créer | Clic droit sur un endroit vide |
| Annuler la dernière modification | Ctrl + Z (ou bouton ↶) |
| Rétablir | Ctrl + Y ou Ctrl + Maj + Z (ou bouton ↷) |
| Rechercher sur le tableau | Ctrl + F (ou bouton loupe), Entrée = suivante |
| Aide (tous les gestes) | Maj + H (ou bouton ?) |
| Agrandir / réduire une note | Alt + molette au-dessus de la note |
| Tourner une note | Alt + Maj + molette |
| Focus sur une note / en sortir | F au-dessus de la note |
| Ajouter / enlever un rang de focus | Ctrl + molette |
| Sortir du focus | Échap |
| Poser une note sans aimant | Maj pendant le déplacement |
| Déplacer un cadre seul | Alt + glisser le cadre |
| Aligner / répartir plusieurs notes | Clic droit sur une note sélectionnée |
| Cocher une piste | Clic sur sa case |
| Couleur, scotch, flèche, hypothèse d'un fil | Clic droit sur le fil |
| Valider le texte du scotch | Entrée |

Les touches (F, Échap, Ctrl + Z, Ctrl + Y, Ctrl + F, Maj + H) se changent dans **Configurer les contrôles** de Foundry.

## Réglages ajoutés

Dans **Paramètres → Configurer les paramètres → Investigation Board** (noms affichés quand Foundry est en français) :

| Réglage | Portée | Par défaut | Effet |
|---|---|---|---|
| Ajuster le texte à la note | monde | activé | Le texte long rétrécit au lieu d'être coupé |
| Agrandir la note pour son texte | monde | activé | La note s'agrandit pour garder la taille de police choisie |
| Choisir la couleur après avoir tendu un fil | chaque joueur | activé | Palette de couleur après avoir tiré un fil |
| Aimanter les notes entre elles | chaque joueur | activé | La note déplacée s'aligne sur ses voisines |

## Pour les développeurs

- **Tests** : `npm ci` puis `npm test`. Les tests tournent sous Node, avec Foundry simulé (`test/foundry-mock.mjs`). La fenêtre d'édition y est affichée à partir de son vrai modèle Handlebars.
- **Traductions** : `lang/en.json` et `lang/fr.json` (mêmes clés `IB.*`). Dans le code, `t("IB.…")` (`scripts/utils/i18n.js`) ; dans les modèles, `{{localize "IB.…"}}`. Le test `i18n` vérifie que chaque clé utilisée existe dans les deux langues, avec les mêmes `{variables}`.
- **CI** : à chaque push et pull request, GitHub vérifie la syntaxe, `module.json` et lance les tests (`.github/workflows/test.yml`).
- **Publication** : changer `version` dans `module.json` et pousser sur `main`. Le workflow `release.yml` relance les tests, compile le compendium et publie la version. Si un test échoue, rien n'est publié.
- **Détails techniques** : voir `CLAUDE.md`, section « Auto-fit Text and Note Size slider (fork) ».

### Récupérer les nouveautés du module original

Le fork ne reçoit pas tout seul les mises à jour de l'auteur. Pour les intégrer : bouton **Sync fork** sur la page GitHub du fork, puis résoudre les conflits éventuels (souvent `module.json` et la version). Lancer `npm test` avant de publier.

## Historique

Voir [CHANGELOG.md](CHANGELOG.md).

## Crédits et licence

Module original : **Gus (mordachai)**, sous licence MIT. Ce fork garde la même licence (voir `LICENSE`). Si le module te plaît, l'auteur original accepte les dons sur [ko-fi](https://ko-fi.com/W7W01A1ZN1).

# Changelog du fork (Raphelvo)

Les versions précédentes sont celles du module original : voir ses [releases](https://github.com/mordachai/investigation-board/releases).

## 5.19.0

- Rechercher sur le tableau : Ctrl + F ou le bouton loupe ; Entrée passe à la note suivante.
- Cadres : une note marquée « Cadre » emporte les notes posées dessus quand on la déplace (Alt + glisser : le cadre seul).
- Aimant et repères : la note déplacée s'aligne sur ses voisines (Maj pour la poser librement).
- Aligner / Répartir plusieurs notes sélectionnées, depuis le clic droit.
- Nouvelle note « Liste de pistes » : une case par ligne, un clic coche et barre la piste.
- Verrouiller le tableau (MJ) : les joueurs regardent mais ne modifient plus rien.
- 126 tests.

## 5.18.0

- Rétablir : Ctrl + Y (ou Ctrl + Maj + Z) ou le bouton ↷ refait ce qui vient d'être annulé.
- Traduction française complète du module (menus, fenêtres, réglages, Dossier d'enquête, cartes, indices, aide). Le module suit la langue de Foundry.
- 105 tests.

## 5.17.0

- Double-clic sur un endroit vide du tableau : nouveau post-it à cet endroit.
- Clic droit sur un endroit vide : menu pour créer n'importe quel type de note à cet endroit.
- Annuler avec Ctrl + Z ou le bouton ↶ : notes créées, déplacées, redimensionnées, tournées, modifiées ou supprimées, fils. Marche aussi pour les joueurs.
- Aide intégrée : bouton ? et Maj + H.
- 96 tests.

## 5.16.0

- **Correctif** : les fils style laine ne s'affichaient plus depuis la 5.15.0.
- Scotch sur les fils, avec texte et/ou flèche (→, ←, ↔).
- Fils « hypothèse » bicolores (pointillés en style circuit).
- Palette des fils : texte du scotch, flèche, hypothèse et deuxième couleur.
- Mode focus (menu ou touche F) ; Ctrl + molette change le rang ; Échap pour sortir.
- Zones : 8 couleurs de post-it en plus, Send to Back / Bring to Front, texte en haut.
- Nouvelle note « Timeline » (frise chronologique).
- Tampons sur toutes les notes sauf les punaises.
- Tests de la fenêtre d'édition et des nouvelles fonctions (78 tests).

## 5.15.0

- Aperçu en direct du curseur de taille ; nouveau curseur de rotation (dé et redresser).
- Les notes s'agrandissent pour garder la police choisie (réglage « Grow Notes to Fit Text »).
- Alt + molette pour redimensionner, Alt + Maj + molette pour tourner.
- Les punaises et les points d'attache suivent la rotation des notes.
- Palette de couleur après avoir tiré un fil et au clic droit sur un fil (avec suppression).
- Tests automatiques avec Foundry simulé, et CI GitHub.
- **Bug connu** : les fils style laine ne s'affichent pas. Corrigé en 5.16.0.

## 5.14.2

- Curseur « Note Size » dans la fenêtre d'édition (50 % à 400 %).
- Le texte long rétrécit pour tenir sur la note (réglage « Auto-fit Note Text »).
- Case de texte plus grande dans la fenêtre d'édition.
- Le module s'installe et se met à jour depuis le fork.

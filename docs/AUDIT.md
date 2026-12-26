# Audit et état de Sonde

Étape 1 de l'amélioration : fiabilité, lecteurs de fichiers, connexions, affichage 2D.

## Les points dans le vide

La cause était l'affichage, pas la position des broches. En choisissant une ligne, Sonde dessinait aussi les broches de la face cachée, au même endroit que si elles étaient sur la face visible. Il n'y avait donc rien dessous.

| | Avant | Après |
| --- | --- | --- |
| Cartes essayées | 15 | 17 |
| Clics rejoués | 17 154 | 15 905 |
| Clics qui dessinent un point sans rien dessous | 78 % | 0 |
| Clics qui dessinent un trait vers rien | 4 % | 0 |
| Clics qui choisissent la mauvaise broche | non mesuré | 0 sur 8 435 |

« Avant » a été calculé en rejouant la logique d'affichage. « Après » a été mesuré dans la vraie page, avec des zooms et des rotations tirés au hasard ; les plus grandes cartes sont échantillonnées, d'où le nombre de clics plus petit.

Maintenant, seules les broches de la face visible sont allumées. Une légende indique combien il y en a sur l'autre face, avec un bouton pour les montrer (en pointillés, avec leur composant) ou retourner la carte.

## Problèmes trouvés et corrigés

| Gravité | Problème | Cause | Correction |
| --- | --- | --- | --- |
| Grave | Points et traits dans le vide | Broches de la face cachée dessinées comme visibles | Une face à la fois, légende, pointillés |
| Grave | Pistes internes dessinées comme des pistes en surface | La couche n'était pas lue | Surface à sa vraie largeur, reste en pointillés fins |
| Grave | Coordonnée illisible remplacée par 0 | Lecture trop tolérante | La broche n'est pas affichée, le rapport le signale |
| Grave | Broches `(NC)` des `.bdv` reliées entre elles | `(NC)` pris pour un vrai nom de ligne | Traitées comme non connectées |
| Grave | Broche sans composant transformée en point de test | Rattachement manquant ignoré | Gardée à sa place et signalée |
| Grave | Condensateurs à 0,42 mm de leur place (EasyEDA) | Le fichier mélange deux points d'origine | Recalés seulement si les pistes le prouvent, et signalés |
| Moyenne | Broches traversantes visibles d'un seul côté (`.bvr`) | Le fichier les range sur une face | Visibles et cliquables des deux côtés |
| Moyenne | Broches d'un connecteur de bord sur la mauvaise face (GenCAD) | Face de la pastille ignorée | Face lue pastille par pastille |
| Moyenne | Contour faux, broches « hors de la carte » (anciens exports KiCad) | Arrondis écrits comme des rayons | Arcs retrouvés, seulement si le contour se ferme |
| Moyenne | Ouvertures de pâte à souder prises pour des broches | Couche de cuivre non vérifiée | Retirées et comptées dans le rapport |
| Moyenne | Points de test disparus sous une broche | Fusion par position seulement | Fusion seulement si même face et même ligne |
| Moyenne | Toutes les broches non connectées s'allumaient ensemble | Traitées comme une ligne | Seule la broche choisie s'allume |
| Moyenne | Grandes alimentations classées « signal » | Lignes à deux noms : `PP_VDD_MAIN/VDD_MAIN_SNS` | Chaque nom est regardé ; la recherche aussi trouve la bonne ligne en premier |
| Moyenne | Composants en L dessinés comme un grand rectangle, par-dessus leurs voisins | Seul le cadre droit était gardé | Vraie forme du dessin, à l'écran comme au clic |
| Légère | « Retour » perdait la position | Seule la sélection était gardée | Vue, zoom, face et rotation ramenés aussi |
| Légère | Flou ou décalage en changeant d'écran | Densité lue une seule fois | Suivie en permanence |
| Légère | Clic au hasard sur une broche minuscule | Recherche sans tenir compte du zoom | De loin, le clic choisit le composant |

## Comment les positions et les connexions ont été vérifiées

- **Contre OpenBoardView**, un lecteur indépendant, sur 24 fichiers, dont 12 vraies cartes : toutes les broches sont à la même place, et aucune n'est sur une autre ligne une fois les noms écrits de la même façon. Les seules faces différentes viennent des broches traversantes, qu'OpenBoardView montre d'un seul côté. Deux autres cartes (`femto-usb`, `easyeda-lckfb`) ne sont pas lues par OpenBoardView : pas de comparaison possible.
- **Contre les dessins KiCad d'origine** de 6 cartes : aucune liaison fausse. Toutes les pastilles sont à leur place sur 4 cartes. Sur Arduino R4 et Pico 2, il reste 2 et 17 pastilles à une autre place : le dessin d'origine est d'une autre version, ou compte plusieurs fois la même pastille.
- **Sur un vrai iPhone 7** (`.pcb` PADS, 1 799 composants, 7 770 broches, 1 001 lignes) : le fichier a été décodé une deuxième fois par un programme écrit à part. Mêmes places et mêmes lignes pour toutes les broches. Chaque broche tombe dans l'encombrement que le fichier garde pour son composant. Ce fichier n'est pas dans le dépôt.
- **En abîmant exprès le code** à 21 endroits, puis la page à 2 endroits : les tests attrapent les 23 défauts.

## État des fonctions

### Développées et réellement testées

- Lecture de `.brd`, `.brd2`, `.bvr` 1 et 3, `.cad` GenCAD et `.pcb` PADS. Les `.brd2`, `.bvr` 3 et GenCAD ont été essayés avec de vraies cartes libres ; `.brd` et `.bvr` 1 avec des fichiers inventés, comparés à OpenBoardView.
- Clic, zoom, rotation, retournement, retour, mini-carte, notes, favoris, choix des composants affichés, transparence de l'autre face.
- Vérification du fichier avec rapport exportable, mode développeur.
- Vitesse : 60 000 broches ouvertes en 0,3 s, 20 000 clics en 31 ms.

### Partiellement compatibles

- `.pcb` PADS : essayé avec un seul vrai fichier, d'une seule version du format (0x2027). Une autre version est signalée à l'ouverture, ou refusée si ses tables ont une autre taille. Les pistes ne sont pas lues : le rapport dit s'il y en a. Les composants enregistrés sur la face du dessous ont été essayés seulement avec un fichier inventé.
- `.pcb` XZZ (téléphones, consoles), `.fz`, `.bdv`, `.cad` « Panel » : essayés seulement avec des fichiers inventés pour ce projet, comparés à OpenBoardView. **Aucun vrai fichier XZZ, ni aucun vrai fichier de console, n'a pu être essayé.**
- `.asc` en plusieurs fichiers et `.bvr` 3 de consoles : écrits d'après la documentation, essayés avec des fichiers inventés.
- Pastilles de forme libre : dessinées comme un rectangle ou un ovale.
- Mesures : diode, tension et résistance. Pas encore de continuité ni de capacité.

### Pas encore disponibles

Base de composants, assistant multimètre, base de cartes saines, explications pédagogiques, 3D, photo superposée, diagnostic guidé, mode daltonien, annuler/rétablir. Formats `.tvw`, `.bv`, Allegro, Eagle.

### Erreurs et limites connues

- Le jugement d'une mesure (« en écart ») utilise encore les mêmes seuils pour toutes les lignes. À revoir avec le diagnostic.
- Quand les deux faces sont dessinées côte à côte, rien dans le fichier ne dit laquelle est le dessus. Sonde le déduit du sens des puces ; un bouton permet d'échanger.
- Quand un fichier ne donne pas la taille des pastilles, elle est estimée. Le rapport le dit.
- Windows n'a pas été essayé sur un vrai PC. Sonde a été essayée sur Mac, dans le moteur de Chrome.

## Architecture

Sonde reste un seul fichier HTML sans dépendance. C'est ce qui permet de l'ouvrir d'un double-clic, sans Internet, sur Mac et Windows. Passer à React, PixiJS ou TypeScript imposerait une installation sans rien corriger : la vitesse mesurée suffit déjà. La question se reposera pour la 3D.

| Fichier | Rôle |
| --- | --- |
| `src/geo.js` | Le seul endroit qui passe de la carte à l'écran, et l'inverse. Recherche rapide sous le curseur |
| `src/parsers.js`, `src/xzz.js`, `src/pads.js` | Un lecteur par format, qui note tout ce qu'il écarte |
| `src/outline.js` | Contour, faces repliées |
| `src/board.js` | Le modèle électrique commun |
| `src/check.js` | Vérification et rapport |
| `src/app.js` | L'interface |

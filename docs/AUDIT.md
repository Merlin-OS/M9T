# Audit et état de M9T

Étape 1 de l'amélioration : fiabilité, lecteurs de fichiers, connexions, affichage 2D.

## Les points dans le vide

La cause était l'affichage, pas la position des broches. En choisissant une ligne, M9T dessinait aussi les broches de la face cachée, au même endroit que si elles étaient sur la face visible. Il n'y avait donc rien dessous.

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
| Moyenne | Tantales, grosses bobines et petits connecteurs mal dessinés | Taille devinée d'après les pastilles seulement | Taille et type lus dans le schéma PDF, sinon d'après l'écart des broches |
| Moyenne | Pièces dessinées alors qu'elles ne sont pas montées | Le boardview ne le dit pas | Seules leurs pastilles restent, si le schéma dit « NOSTUFF » |
| Légère | « Retour » perdait la position | Seule la sélection était gardée | Vue, zoom, face et rotation ramenés aussi |
| Légère | Flou ou décalage en changeant d'écran | Densité lue une seule fois | Suivie en permanence |
| Légère | Clic au hasard sur une broche minuscule | Recherche sans tenir compte du zoom | De loin, le clic choisit le composant |

## Comment les positions et les connexions ont été vérifiées

- **Contre OpenBoardView**, un lecteur indépendant, sur 24 fichiers, dont 12 vraies cartes : toutes les broches sont à la même place, et aucune n'est sur une autre ligne une fois les noms écrits de la même façon. Les seules faces différentes viennent des broches traversantes, qu'OpenBoardView montre d'un seul côté. Deux autres cartes (`femto-usb`, `easyeda-lckfb`) ne sont pas lues par OpenBoardView : pas de comparaison possible.
- **Contre les dessins KiCad d'origine** de 6 cartes : aucune liaison fausse. Toutes les pastilles sont à leur place sur 4 cartes. Sur Arduino R4 et Pico 2, il reste 2 et 17 pastilles à une autre place : le dessin d'origine est d'une autre version, ou compte plusieurs fois la même pastille.
- **Sur un vrai iPhone 7** (`.pcb` PADS, 1 799 composants, 7 770 broches, 1 001 lignes) : le fichier a été décodé une deuxième fois par un programme écrit à part. Mêmes places et mêmes lignes pour toutes les broches. Chaque broche tombe dans l'encombrement que le fichier garde pour son composant. Ce fichier n'est pas dans le dépôt.
- **En abîmant exprès le code** à 21 endroits, puis la page à 2 endroits : les tests attrapent les 23 défauts.

## Jugement des mesures

Les seuils dépendent du type de ligne. Avant, ils étaient les mêmes partout, sauf pour la masse sans référence.

| Cas | Avant | Maintenant |
| --- | --- | --- |
| 0,1 Ω sur un processeur, référence 0,8 Ω | « Conforme » | « Court-circuit probable » |
| 0,6 Ω sur un processeur, sans référence | « Court-circuit possible » | « Souvent normal ici », avec un conseil |
| 5 Ω sur un processeur, référence 3 Ω | « Écart de +67 % » | « Conforme » |
| 4 Ω sur une autre alimentation, sans référence | « Sans référence » | « Basse : à comparer » |
| 0 V sur une alimentation, sans référence | « Sans référence » | « Pas de tension » |
| 1,65 V sur un signal, référence 1,8 V | « Écart de −8 % » | « Conforme » |
| Masse ouverte (OL), sans référence | « Sans référence » | « Devrait être proche de zéro » |

- **Type de ligne** : masse, alimentation de processeur (CPU, GPU, SoC), autre alimentation ou signal, d'après le nom. La sortie d'un régulateur (`SW`, `LX`) prend le type de la ligne située de l'autre côté de sa bobine, et l'inspecteur le dit.
- **Nom non reconnu** : si la référence est elle-même presque nulle, la ligne est jugée comme une alimentation de processeur. Un court-circuit franc n'est donc plus déclaré conforme à cause de la marge fixe.
- **Origine des seuils en résistance** : le [relevé de xDevs](https://xdevs.com/fix/oc_z_pc/) sur des cartes graphiques saines, consulté le 26 décembre 2026. Les cœurs vont de 0,04 Ω à 335 Ω, et restent sous 11 Ω sur la plupart des cartes. Sur un même modèle, ils varient jusqu'à 4,5 fois. Aucune autre alimentation n'y descend sous 8,45 Ω.
- **Limites** : ce relevé ne couvre ni téléphone, ni console, ni ordinateur portable. Les seuils en diode et en tension sont des estimations, à ajuster avec de vraies cartes saines.
- **En abîmant exprès le code** à 26 endroits du jugement : les tests attrapent les 26 défauts.

## Vue réaliste

Elle marche pour tous les formats, et c'est l'aspect par défaut. Le schéma en couleurs reste disponible (touche V, ou menu Affichage).

- **Ce qui vient du fichier** : contour, trous, positions, tailles, broches, pistes de surface et vias.
- **Ce qui est déduit** : la matière et la couleur, d'après la famille du composant et ses broches. Le fichier ne les donne pas. Le circuit est toujours noir.
- **Connecteurs** : leur forme vient du nombre de broches, de leur disposition et des lignes. Les couleurs du plastique et du métal sont des choix courants, pas celles de la vraie pièce.
- **Condensateurs à quatre broches** (deux pour la masse, en croix) : ils étaient dessinés penchés. Ils sont maintenant droits, avec des pastilles à leur vraie taille : 97 pièces corrigées sur l'iMac M1.
- **Ce qui n'est jamais inventé** : aucune polarité. Le point d'une puce n'apparaît que si le fichier nomme sa broche 1. Sans pistes dans le fichier, aucune n'est dessinée.
- **Processeur** : une puce polie est dessinée si le composant a au moins 150 billes et 8 broches d'alimentation de cœur, ou au moins 500 billes.
- **Contrôles** : les clics de `tests/page.html` sont rejoués dans les deux aspects, 4 308 en tout, sans point dans le vide. 35 défauts introduits exprès, corrections tirées de vraies cartes comprises, sont tous attrapés.
- **Vitesse**, sans carte graphique, sur une carte inventée de 2 147 composants : 34 ms par image pendant un déplacement avec toute la carte à l'écran, environ 15 ms ou moins de plus près. À l'arrêt, 43 ms.
- **Vraie carte mère** : essayée avec celle du portable MNT Reform 2.5 (493 composants, licence CERN-OHL-S, fichier `.brd2` tiré de KiCad ; il n'est pas dans ce dépôt). Ce fichier compte le texte imprimé dans la taille des composants : M9T le détecte quand les résistances et condensateurs ne sont plus au milieu de leur cadre, puis recentre les cadres. Les connecteurs gardent le leur.
- **Vrai iMac M1** (`.brd` codé, 2 061 composants, 9 881 broches, deux faces ; le fichier n'est pas dans ce dépôt) : lu sans anomalie grave. Pas encore comparé à la carte physique. Il a montré trois erreurs, corrigées :
  - Sur les cartes Apple récentes, la lettre après le type est la page du schéma : `CN001` est un condensateur, pas un connecteur. La règle ne s'applique que si 97 % des repères C, R et U du fichier s'écrivent ainsi.
  - `PPVDD_GPU_AWAKE` et ses voisines sont maintenant jugées comme des alimentations de processeur. `PP3V3_S2_REG_SNS`, qui relie 84 broches, est jugée comme une alimentation.
  - Les points de test et les jonctions de cuivre `XW` ne sont plus dessinés comme des pièces.
- **Limite** : deux vraies cartes mères essayées dans cette vue, aucune de téléphone ou de console.

## Multimètre, alimentation et diagnostic

Ces trois outils partagent un même calcul (`src/bench.js`), fait à partir de la carte et, s'il est là, de son schéma.

- **D'où vient une valeur** : une référence relevée sur une carte saine passe avant tout. Puis la tension écrite dans le schéma (`VOLTAGE=`), le nom de la ligne (`PP3V3`), un calcul (résistances en série, en parallèle ou en pont, tirage vers une alimentation, somme des condensateurs), et enfin un ordre de grandeur. L'écran dit toujours lequel.
- **Ce que M9T ne sait pas** : l'intérieur des puces. Une résistance ou une diode mesurée à travers une puce ne se calcule pas : M9T donne une fourchette large, ou « valeur inconnue » pour un signal. Seule une carte saine du même modèle donne le chiffre exact.
- **Alimentation virtuelle** : ce n'est pas une simulation des puces. M9T montre ce qui devrait être présent dans chaque état, d'après le nom des lignes (`AON`, `S2`, `AWAKE`…). Une ligne dont le nom ne le dit pas est annoncée « ou 0 V ».
- **Diagnostic** : 19 pannes, chacune avec ses circuits dans l'ordre. Les circuits se trouvent par le nom des lignes. Une carte aux noms parlants est bien couverte, une carte aux noms neutres l'est mal.
- **Restauration qui échoue** : l'ordre vient des pages d'aide d'Apple sur les [erreurs de restauration](https://support.apple.com/108308) et d'un seul [cas publié](https://boards.rossmanngroup.com/threads/820-02098-a2442-power-cycling-dfu-restore-error-4041.65420/latest) de MacBook Pro 14 M1 Pro (alimentation de la NAND en court-circuit). C'est une piste, pas une preuve pour un autre modèle.
- **Journaux** : les étapes et leurs numéros sont ceux de [idevicerestore](https://github.com/libimobiledevice/idevicerestore). La lecture n'a été essayée qu'avec des journaux inventés, jamais avec un vrai. Les indications pour la Console d'un Mac n'ont pas été essayées non plus.
- **Contrôles** : chaque ligne de quatre vraies cartes (iMac M1, TERES-I, pico-ice, MacroPad) est jugée dans les cinq réglages et les trois états, sans valeur aberrante. Aucune de ces valeurs n'a encore été comparée à une vraie mesure.
- **De la piste à la carte** : 28 des 40 causes de la machine simulée mènent à un circuit de la carte. Les autres sont un réglage, un câble ou un logiciel. Le lien suit le nom des lignes : sur l'iMac M1, 21 causes trouvent leur circuit, 6 montrent toutes les prises faute de nom, et la dernière est « une nappe mal remise », où toutes les prises sont à voir.
- **Erreur de la 0.2.0, corrigée en 0.2.1** : quand il fallait ajouter le fichier de la carte, la piste était oubliée et rien ne s'affichait. Si la carte était celle d'un autre modèle, elle était redemandée à chaque fois sans explication. L'essai s'arrêtait à la question : il va maintenant jusqu'aux points affichés, en passant par le choix du fichier (16 essais dans la page, 7 défauts introduits exprès, tous attrapés).
- **Bip** : masse sur masse, il sonne ; sur l'alimentation d'un processeur aussi, parce qu'elle descend souvent sous le seuil même sur une carte saine, et M9T le dit. Un gros condensateur donne un bip bref. Le seuil d'un vrai multimètre change d'un modèle à l'autre.
- **En abîmant exprès le code** : 54 défauts dans le calcul, le diagnostic et les journaux, et 36 dans l'écran, tous attrapés.

## Machine simulée

- **Connaissances** (`src/machine.js`) : 57 modèles de Mac, 40 causes, 31 essais. Alimentation, écrans de démarrage, prise DFU, essais dans l'ordre et codes de diagnostic viennent des pages publiques d'assistance d'Apple, lues le 27/12/2026 et réécrites. Les défauts connus d'un modèle portent leur source : programme de réparation d'Apple ou réparateurs. Aucun document réservé aux ateliers agréés n'a servi.
- **Raisonnement** : chaque réponse monte ou baisse le poids des causes, et l'essai proposé est celui qui sépare le mieux celles qui restent, à l'effort près. **Les poids sont un jugement de réparateur, pas des statistiques.** Une pièce ou la carte n'est jamais accusée sans un ou deux essais.
- **Contrôles** : chaque cause, simulée sur chaque Mac, est retrouvée parmi les trois premières. Seule exception, le câble ou le Mac qui sert à réparer : il ne se voit qu'une fois en DFU. « Restaurer », qui efface tout, n'est jamais proposé avant l'échec de « Réanimer ».
- **Rapport de plantage** : il oriente, il ne prouve pas. Les noms de capteurs de l'iPhone viennent d'[iFixit](https://www.ifixit.com/Wiki/iPhone_Kernel_Panics) ; ceux des Mac suivent une convention qu'Apple n'a jamais publiée. Aucun vrai rapport n'a encore été essayé.
- **Limite** : des Mac seulement, pas encore d'iPhone ni d'iPad.

## Réparations et sauvegarde

- **Séparation** (`src/dossier.js`) : les mesures et le diagnostic appartiennent à une réparation ; les références, valeurs, corrections et notes appartiennent au modèle de carte.
- **Sauvegarde** : un fichier JSON lisible, sans boardview, sans schéma, sans clé. À la reprise, tout est relu et trié : rien d'inconnu n'entre, et rien de ce qui est déjà sur l'ordinateur n'est remplacé.
- **Fiche** : une page HTML seule, sans script. Tout ce qui vient du fichier ou de l'utilisateur est neutralisé.
- **Contrôles** : 14 essais dans la page, 27 défauts introduits exprès dans le code, tous attrapés.

## Mes cartes

- **Ce qui est gardé** : chaque carte ouverte, son image et son rangement, dans le stockage du navigateur (IndexedDB) ou celui de `M9T.exe`. Retirer une carte n'efface ni le fichier d'origine ni les mesures.
- **Modèle** : lu dans le nom du fichier. Les 38 numéros Apple `820-…` de `src/shelf.js` viennent de tableaux et d'annonces de réparateurs, relevés le 26/12/2026, pas d'Apple. Les plus fragiles ne reposent que sur une source, dont `820-02009`. Un numéro absent s'affiche tel quel.
- **Recherche sur le PC** (`M9T.exe` seulement) : Téléchargements, Bureau et Documents, quatre niveaux de dossiers, 500 fichiers de 60 Mo au plus. Les fichiers restés en ligne sur OneDrive sont ignorés, pour ne pas les télécharger. La page ne peut demander que les fichiers de cette liste.
- **Contrôles** : 21 dans `tests/page.html`, et 15 défauts introduits exprès, tous attrapés.
- **Limite** : la recherche sur le PC ne regarde pas dans les archives. Un `.zip` s'ouvre en le déposant sur M9T, un `.rar` non.

## Schéma PDF

Un boardview donne la place des broches, rarement la taille des pièces. Sur un iMac M1, des condensateurs au tantale étaient dessinés en céramiques et des bobines de 17 mm en barres étroites. Le schéma de la carte, lui, écrit la valeur et le boîtier à côté de chaque repère.

- **Lecture** (`src/plan.js`) : le texte du PDF et sa position, sans bibliothèque. Les PDF chiffrés sans mot de passe sont lus (RC4 et AES, 128 bits au plus). Ceux qui demandent un mot de passe, ou dont les droits interdisent la copie du texte, sont refusés avec la raison.
- **Attribution** : d'abord les lignes serrées sous le repère, puis les textes isolés, seulement si un repère est nettement plus proche que les autres. « NOSTUFF » entre deux composants n'est attribué à aucun, sauf dans une colonne régulière où chacun a le sien, ou si les mentions sûres de la page montrent de quel côté elles s'écrivent. Un boîtier impossible pour l'écart des broches est écarté.
- **Valeurs écrites à part** : quand la valeur est un texte isolé (« 100nF ») ou un bout de ligne (« 220 1% »), le plus proche repère est souvent celui de la voisine. Toutes les valeurs d'une page sont alors réparties ensemble, au moindre écart total, chacune une seule fois. Un numéro de broche (un « 1 » et un « 2 » de même taille, alignés), un boîtier (« 0402 ») ou un mot dans une phrase ne devient jamais une valeur.
- **Schéma d'une autre carte** : refusé s'il nomme moins de 40 % des composants.
- **Écritures des fabricants** (`src/notation.js`) : `0.1U_0402_16V7K`, `0.1U/10V_4`, `SCD1U16V2KX-3GP`, `C0.1u16X0402`, `4k7`… Les marques ambiguës de pièce non montée (`DY`, `NA`, `EMPTY`, `@`, `*`) ne comptent que si tout le schéma les emploie ainsi.
- **Pièces semblables** : une pièce que le schéma ne décrit pas prend la taille des autres de même famille et de même écart de broches, si elles sont au moins cinq et d'accord à 95 %. La fiche dit que c'est une déduction.
- **Pièces douteuses** : boîtier contraire à l'écart des broches, taille différente de toutes les semblables, taille estimée. Le rapport les liste, et rien d'autre n'est à vérifier. Il en reste 10 sur l'iMac M1, toutes des bobines.
- **Sans schéma** : la taille vient de l'écart des broches, quand le fichier ne donne ni pastille ni contour (`usualSize` dans `src/board.js`). Bornes relevées sur 1 500 pièces d'une vraie carte.
- **Vérifié sur l'iMac M1** (2 061 composants, 77 pages lues en moins de 3 s) : 1 922 composants décrits, 1 857 valeurs. 1 727 ont été contrôlées par un autre lecteur (PyMuPDF), qui les cherchait à côté du repère. Ce contrôle a laissé passer deux erreurs, trouvées plus tard et corrigées : un numéro de broche « 2 » pris pour 2 Ω au lieu de 0 Ω. Des tailles déduites de pièces semblables. Aucun boîtier n'en recouvre un autre. 110 pièces non montées, une quarantaine contrôlée à l'œil sur les pages. La comparaison avec la carte réelle reste à faire.
- **Vérifié sur de vrais schémas libres**, dont la carte donne la bonne réponse : portable Olimex TERES-I (Apache 2.0), 340 valeurs justes, 13 sans valeur dont 11 où le schéma n'en écrit pas, et 4 différences qui viennent des fichiers eux-mêmes (le schéma dit 200 Ω, la carte 220 Ω). pico-ice (MIT), 56 justes, 1 différence du même genre. Avant ces essais, M9T n'en trouvait que 167 et 39.
- **Vérifié sur un vrai schéma Quanta** (serveur D51B-1U, 188 pages lues en 2 s, publié par l'Open Compute Project), sans la carte : 2 556 résistances, condensateurs et bobines sur 2 616 ont une valeur, 237 sont notées non montées. Quanta écrit à côté des pièces un code qui contient la valeur : 521 de ces codes ont servi de contrôle, 508 d'accord, 7 sans valeur lue, 6 en désaccord. Sur ces 6, deux sont de vraies erreurs (0 Ω lu 600 Ω, la valeur de la ferrite voisine) ; pour les 4 autres, le code était celui d'une pièce voisine.
- **Vérifié sur des schémas inventés** à la façon de six fabricants (Compal, Quanta, Wistron, MSI, Gigabyte, Foxconn) : 14 334 pièces justes sur 14 334 ; en version difficile (textes déplacés, tournés, pièces absentes de la carte), 8 839 sur 8 844, les 5 autres sans valeur, aucune fausse.
- **Contrôles** : tests avec des cartes et des schémas inventés, les PDF chiffrés venant d'un autre logiciel, 10 essais dans la page, et 62 défauts introduits exprès, tous attrapés.
- **À côté de la carte** (`src/schema.js`) : M9T dessine lui-même les pages, traits, courbes, couleurs et textes. Les images, les dégradés et les polices du PDF ne le sont pas : le texte prend une police de l'ordinateur, à la bonne largeur. Sur l'iMac M1, les 2 061 composants et 1 118 lignes sur 1 119 sont situés dans les pages, relevés en moins d'une seconde, et une page se dessine en 8 ms environ. Sur TERES-I et pico-ice, 434 composants sur 445 et 90 sur 92. 18 essais dans la page et 27 défauts introduits exprès, tous attrapés.
- **Place prise** : un PDF ajouté à la main est toujours gardé. Ceux que M9T trouve tout seul le sont jusqu'à 1 Go en tout ; au-delà, il demande le fichier.
- **Limites** : **aucun vrai schéma de Compal, Wistron, MSI, Gigabyte ou Foxconn n'a pu être essayé** : leurs écritures viennent d'exemples et de documentation. Le schéma Quanta est celui d'un serveur, pas d'un portable. Quand une option (« LOADISNS:Y ») et un « NOSTUFF » se disputent la même pièce, M9T peut garder l'option : CD426 et CD436 sur l'iMac M1. Un schéma scanné ou au texte converti en traits ne donne rien. La forme des puces et des connecteurs reste estimée d'après leurs broches.

## Formats inconnus

- **Principe** (`src/guess.js`) : le fichier est coupé en tableaux. Chaque colonne est reconnue à son titre, sinon à son contenu. Le résultat n'est accepté que si la physique le confirme : broches d'une même pièce groupées, positions toutes différentes, écarts normalisés pour l'unité.
- **Vérifié** : trois cartes (démonstration, iMac M1, MNT Reform) réécrites chacune dans six formats qui n'existent pas, soit environ 77 000 broches relues. Aucune déplacée, aucune ligne fausse. La face d'une broche traversante se perd quand le format ne la donne pas.
- **Refusés, comme il faut** : nomenclature, liste de centres, liaisons sans positions, positions mélangées, texte ordinaire.
- **Toutes les fonctions sur tous les formats** : `tests/page.html` ouvre 22 fichiers, de tous les formats lus, et essaie sur chacun recherche, clic, suivi de ligne, deux aspects, deux faces, mesure, valeur, note, favori, import de valeurs, rapport et enregistrement.
- **Contrôles** : 42 défauts introduits exprès dans ces lecteurs et leur interface, tous attrapés.
- **Erreurs trouvées par ces essais, corrigées** : dans les `.bdv`, une pièce du dessous pouvait garder ses broches sur le dessus, donc ne plus répondre au clic ; une diode ou un quartz non monté était dessiné comme posé.
- **Vraies cartes libres** : pico-ice existe en KiCad et en IPC-D-356. Les 427 broches sont au même endroit dans les deux, avec les mêmes liaisons et les mêmes faces. Sur Adafruit MacroPad (Eagle), les 338 pastilles, leurs lignes, leurs faces et leurs valeurs sont celles d'un second lecteur écrit à part ; pour la seule pièce où ils différaient, les pistes du fichier donnent raison à M9T. Toutes les fonctions ont été essayées sur ces trois cartes. Aucune n'est dans ce dépôt.
- **Limites** : les formats binaires inconnus ne sont pas lus, ni les fichiers Eagle d'avant la version 6, que M9T reconnaît et refuse clairement.

## Programme Windows

`M9T.exe` montre la même page `M9T.html` dans sa propre fenêtre. La page et les bibliothèques de Microsoft sont à l'intérieur : un seul fichier de 2,1 Mo.

- **Fermé sur l'extérieur** : la page n'a droit à aucune connexion, et la fenêtre refuse toute autre adresse que la sienne. Contrôlé avec une requête, une image et un changement de page.
- **Mise à jour** : seul le bouton « Mise à jour » fait aller le programme sur Internet, vers l'adresse de ce dépôt sur GitHub et nulle autre. Le fichier reçu doit avoir l'empreinte (SHA-256) que GitHub annonce et la version promise, sinon rien n'est installé. **Cela protège d'un fichier abîmé ou d'une fausse adresse, pas d'un compte GitHub volé** : sans certificat payant, M9T ne peut pas prouver qui l'a fabriqué. Seize essais avec un faux GitHub : réponses fausses, fichier modifié, dossier protégé, remplacement, données gardées.
- **Données** : mesures et réglages dans `%LOCALAPPDATA%\Sonde`. Elles ne sont pas partagées avec la version ouverte dans un navigateur.
- **Essayé sur un PC Windows 11** : ouverture, vrai bouton « Ouvrir un fichier », fichier donné au programme, export, note tapée juste avant de fermer, place de la fenêtre, deux fenêtres à la fois, bibliothèque abîmée remplacée, message si WebView2 manque.
- **Non essayé** : Windows 10, PC à processeur ARM, écrans de finesses différentes, avertissement de Windows sur un fichier téléchargé.
- **Non signé** : Windows peut afficher un avertissement au premier lancement.

## Programme Mac

`M9T.app` montre la même page dans une fenêtre macOS (`mac/M9T.swift`), pour puce Apple et Intel, à partir de macOS 13. Elle est livrée dans `M9T.dmg`.

- **Essais** : `mac/essai.sh` la fabrique et l'essaie sur des Mac de GitHub, macOS 26 sur puce Apple et macOS 15 sur Intel : ouvrir une carte et son schéma, les retrouver après redémarrage, réseau fermé, et mise à jour avec un faux GitHub (à jour, fichier modifié, version qui ment, remplacement, redémarrage, données gardées).
- **Non essayé** : un Mac d'atelier, macOS 13 et 14, l'avertissement à la première ouverture, le son du multimètre, la boîte « Ouvrir » et le glisser-déposer à la souris.
- **Non signée par un compte Apple payant** : macOS la bloque à la première ouverture. Le mode d'emploi est dans l'image disque et dans le README.

## État des fonctions

### Développées et réellement testées

- Lecture de `.brd`, `.brd2`, `.bvr` 1 et 3, `.cad` GenCAD et `.pcb` PADS. Les `.brd2`, `.bvr` 3 et GenCAD ont été essayés avec de vraies cartes libres, le `.brd` codé avec un vrai iMac M1 ; le `.brd` simple et le `.bvr` 1 avec des fichiers inventés, comparés à OpenBoardView.
- Clic, zoom, rotation, retournement, retour, mini-carte, notes, favoris, choix des composants affichés, transparence de l'autre face.
- Vérification du fichier avec rapport exportable, mode développeur.
- Vitesse : 60 000 broches ouvertes en 0,3 s, 20 000 clics en 31 ms.

### Partiellement compatibles

- `.pcb` PADS : essayé avec un seul vrai fichier, d'une seule version du format (0x2027). Une autre version est signalée à l'ouverture, ou refusée si ses tables ont une autre taille. Les pistes ne sont pas lues : le rapport dit s'il y en a. Les composants enregistrés sur la face du dessous ont été essayés seulement avec un fichier inventé.
- `.pcb` XZZ (téléphones, consoles), `.fz`, `.bdv`, `.cad` « Panel » : essayés seulement avec des fichiers inventés pour ce projet, comparés à OpenBoardView. **Aucun vrai fichier XZZ, ni aucun vrai fichier de console, n'a pu être essayé.**
- `.kicad_pcb`, Eagle et IPC-D-356 : essayés avec deux vraies cartes KiCad (formats de 2017 et 2021), une Eagle et une IPC-D-356. Dans un fichier IPC-D-356, les noms de ligne sont coupés à 14 lettres. Les zones de cuivre ne sont pas dessinées, le rapport le dit.
- `.asc` en plusieurs fichiers et `.bvr` 3 de consoles : écrits d'après la documentation, essayés avec des fichiers inventés.
- Pastilles de forme libre : dessinées comme un rectangle ou un ovale.
- Mesures : diode, tension et résistance. La continuité et la capacité se mesurent avec le multimètre virtuel, mais ne sont pas gardées comme références.

### Pas encore disponibles

Base de composants, base de cartes saines, machine simulée pour iPhone et iPad, anglais, 3D, photo superposée, mode daltonien, annuler/rétablir. Formats `.tvw`, `.bv`, Allegro, IPC-2581, ODB++, archives `.rar`.

### Erreurs et limites connues

- Le type d'une ligne vient de son nom et de ses bobines. Une alimentation de processeur au nom inhabituel est jugée comme une alimentation ordinaire, tant qu'elle n'a pas de référence.
- Quand les deux faces sont dessinées côte à côte, rien dans le fichier ne dit laquelle est le dessus. M9T le déduit du sens des puces ; un bouton permet d'échanger.
- Quand un fichier ne donne pas la taille des pastilles, elle est estimée. Le rapport le dit.
- La page a été essayée dans le moteur de Chrome, et dans celui de Safari avec l'application Mac. Pas dans Firefox, ni sous Windows 10.

## Architecture

M9T reste un seul fichier HTML sans dépendance. C'est ce qui permet de l'ouvrir d'un double-clic, sans Internet, sur Mac et Windows. Passer à React, PixiJS ou TypeScript imposerait une installation sans rien corriger : la vitesse mesurée suffit déjà. La question se reposera pour la 3D.

| Fichier | Rôle |
| --- | --- |
| `src/geo.js` | Le seul endroit qui passe de la carte à l'écran, et l'inverse. Recherche rapide sous le curseur |
| `src/parsers.js`, `src/xzz.js`, `src/pads.js` | Un lecteur par format, qui note tout ce qu'il écarte |
| `src/cad.js` | Fichiers de conception et de fabrication : KiCad, Eagle, IPC-D-356 |
| `src/machine.js`, `src/simulateur.js` | La machine simulée : ce que M9T sait des Mac, et son écran |
| `src/dossier.js` | Réparations séparées, fiche, sauvegarde |
| `src/schema.js` | Le schéma PDF affiché à côté de la carte |
| `src/guess.js` | Formats inconnus écrits en texte : reconnaît les colonnes, contrôle, refuse le doute |
| `src/outline.js` | Contour, faces repliées |
| `src/board.js` | Le modèle électrique commun |
| `src/check.js` | Vérification et rapport |
| `src/plan.js` | Le schéma PDF : lecture du texte, valeur, boîtier et montage de chaque composant |
| `src/notation.js` | Les écritures des fabricants dans les schémas : valeur, boîtier, tension, montage |
| `src/bench.js` | Le banc : ce qu'un multimètre doit lire entre deux points, et où poser les pointes |
| `src/guide.js` | Le guidage des pointes : où chacune donne une valeur, et pourquoi ailleurs il ne se passe rien |
| `src/doctor.js` | Le diagnostic : pannes, circuits, mesures dans l'ordre, conclusion |
| `src/journal.js` | Les journaux de restauration et de plantage |
| `src/atelier.js` | L'écran du multimètre, de l'alimentation et du diagnostic |
| `src/shelf.js` | « Mes cartes » : modèle d'après le nom du fichier, rangement, stockage |
| `src/real.js` | La vue réaliste : aspect de chaque composant, lumière, ombres |
| `src/plugs.js` | Les connecteurs : nappe, carte à carte, coaxial, blindé, USB, d'après leurs broches |
| `src/strokes.js` | Les lettres gravées sur les composants |
| `windows/` | Le programme Windows : la fenêtre (`M9T.cs`) et sa fabrication (`build.py`), et le logo (`logo.py`) |
| `src/app.js` | L'interface |

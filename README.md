<p align="center"><img src="src/logo.svg" width="112" alt="Logo de Sonde : un S formé par un cordon de mesure"></p>

# Sonde

Sonde ouvre les boardviews, les plans qui montrent chaque composant et chaque ligne d'une carte électronique, et aide à trouver la panne. Clique sur une broche : tu vois où va la ligne et ce que ton multimètre devrait lire. Décris la panne : Sonde te donne les mesures à prendre, dans l'ordre.

C'est gratuit, le code est ouvert, et tout fonctionne sans Internet, sur Windows et sur Mac.

> [!WARNING]
> **C'est une première version, encore en travaux.** Elle peut se tromper : les valeurs annoncées n'ont pas encore été comparées à de vraies mesures. Vérifie toujours avec ton multimètre et le schéma avant d'injecter du courant ou de remplacer une pièce. Je travaille dessus, et d'autres mises à jour arrivent.

![Le multimètre virtuel posé sur une alimentation 3,3 V, carte allumée](docs/images/multimetre.jpg)

*Toutes les images montrent une console de jeu inventée pour les essais.*

## Ce que tu peux faire

### Mesurer sans la carte

Règle le multimètre comme le tien : tension, résistance, diode, bip ou capacité. Pose les deux pointes, et Sonde affiche ce que tu dois lire, avec d'où vient la valeur. L'alimentation virtuelle montre la carte débranchée, branchée ou allumée, et colore les alimentations attendues selon leur tension.

### Chercher une panne

Décris-la avec tes mots (« il ne s'allume plus », « la restauration plante ») ou choisis-la dans la liste. Sonde pose les pointes sur la carte pour chaque mesure, juge ce que tu as lu, puis annonce un court-circuit avec les pièces de la ligne, ou remonte jusqu'à la puce qui n'alimente plus.

![Diagnostic : court-circuit annoncé sur le 3,3 V, avec toutes les pièces de la ligne entourées](docs/images/diagnostic.jpg)

### Partir d'un journal

Colle le journal d'une restauration (idevicerestore, Apple Configurator, Console) ou d'un plantage. Sonde trouve l'étape où ça s'est arrêté, la rejoue sur la carte et passe les bons circuits en premier.

![Un journal de restauration lu : Sonde indique l'étape en échec et la première mesure à prendre](docs/images/journal.jpg)

### Voir la carte comme en vrai

Puces en relief, condensateurs, bobines, connecteurs de nappes, soudures : la carte s'affiche comme sur une photo. Dépose son schéma PDF dessus, et chaque composant prend sa taille, son aspect et sa valeur.

![Vue réaliste de près : une puce d'alimentation, ses bobines et ses condensateurs](docs/images/realiste.jpg)

### Suivre une ligne

La touche V passe au schéma en couleurs. Une ligne se suit d'un composant à l'autre, à travers une bobine, un fusible ou une résistance, sur les deux faces.

![Vue schéma : la ligne 3,3 V et tous les composants qu'elle relie](docs/images/schema.jpg)

### Et aussi

- Garder tes cartes dans « Mes cartes », avec une image, rangées par marque et par modèle. `820-02009-A.brd` devient « iMac 24 pouces M1, 2021 ».
- Noter tes mesures et les comparer à celles d'une carte saine. Les seuils dépendent de la ligne : 0,6 Ω est souvent normal sur l'alimentation d'un processeur, pas sur un 3,3 V.
- Vérifier chaque fichier à l'ouverture (broches illisibles, contour incomplet, fichier coupé) et dire quelles pièces restent douteuses.
- Replier les `.pcb` de téléphones, où les deux faces sont dessinées côte à côte, et séparer les cartes d'un même fichier.
- Chercher un composant, une valeur ou une ligne, masquer une famille de composants, poser des notes, garder des favoris.
- Importer les valeurs des composants depuis un tableau CSV.

## Comment ça marche

1. **Tu ouvres ta carte.** Sonde lit le fichier et en tire les composants, les broches et les lignes qui les relient.
2. **Tu ajoutes son schéma PDF, si tu l'as.** Sonde y lit la valeur, la taille et le type de chaque pièce, et les tensions écrites. Le PDF doit contenir du texte : un schéma scanné ne donne rien.
3. **Sonde calcule ce que tu dois lire.** Elle prend la source la plus sûre : une mesure relevée sur une carte saine, sinon la tension du schéma, sinon le nom de la ligne (`PP3V3` pour 3,3 V), sinon un calcul à travers les composants, sinon un simple ordre de grandeur. L'écran dit toujours laquelle.
4. **Tu mesures la vraie carte et tu notes.** Sonde compare, puis choisit la mesure suivante.

L'intérieur des puces n'est écrit nulle part. Quand la carte ne permet pas de connaître une valeur, Sonde donne une fourchette ou « valeur inconnue ».

## Ce qui est sûr, ce qui ne l'est pas encore

| Fonction | État |
| --- | --- |
| Lire et afficher une carte | Essayé avec de vraies cartes : iMac M1, iPhone 7, et plusieurs cartes libres |
| Lire un schéma PDF | Essayé avec quatre vrais schémas (Apple, Olimex, tinyVision, Quanta) |
| Multimètre et alimentation | Le calcul est testé ; **aucune valeur n'a encore été comparée à une vraie mesure** |
| Diagnostic | 15 pannes, testées sur des cartes en fichier, pas encore sur une vraie réparation |
| Journaux | Testés avec des journaux inventés seulement |
| `.pcb` XZZ, `.fz`, `.bdv`, `.asc` | Testés avec des fichiers fabriqués pour ce projet, pas encore avec des vrais |

Le détail de chaque essai, avec ses limites, est dans [docs/AUDIT.md](docs/AUDIT.md).

## La suite

Les prochains chantiers : comparer les valeurs à de vraies mesures, lire de vrais journaux, essayer les schémas d'autres fabricants et ajouter des formats. Si une valeur te paraît fausse ou qu'une carte s'affiche mal, [ouvre un ticket](../../issues) avec le format et ce que dit le rapport de vérification, sans joindre le fichier de la carte.

## Installer

**Windows** : télécharge `Sonde.exe` dans la [dernière version](../../releases/latest) et double-clique dessus. Il n'y a rien à installer. Le programme n'est pas signé : si Windows affiche un avertissement, clique sur « Informations complémentaires », puis « Exécuter quand même ». Il cherche tout seul les cartes et leurs schémas dans Téléchargements, Bureau et Documents, pour les montrer dans « Mes cartes ». Il les lit sans les modifier, n'ouvre pas tes autres PDF, et une case en bas de la page arrête cette recherche.

**Mac, ou sans programme** : télécharge `Sonde.html` au même endroit et ouvre-le avec un navigateur récent.

**Mettre à jour** : Sonde ne se connecte jamais à Internet, donc elle ne cherche pas les nouvelles versions. Télécharge la nouvelle et remplace l'ancienne : tes cartes et tes mesures restent.

Sonde n'envoie rien : la page interdit toute connexion. Tes mesures restent dans le navigateur, ou sur ton PC avec `Sonde.exe`. Exporte-les pour les garder ailleurs.

## Formats

| Fichier | Courant pour | Remarque |
| --- | --- | --- |
| `.pcb` (XZZ) | téléphones, consoles | composants chiffrés : ta clé est demandée |
| `.pcb` (PADS) | téléphones | pas de clé ; les pistes ne sont pas encore lues |
| `.brd` | MacBook, PC portables | codé ou non |
| `.brd2`, `.bdv`, `.bvr` | PC portables | BVR versions 1 et 3 |
| `.asc` | PC portables | dépose tous les `.asc` de la carte en même temps |
| `.cad` | cartes mères, cartes libres | GenCAD (dont KiCad et EasyEDA), avec valeurs et pistes, et variante « Panel » |
| `.fz` | cartes mères, cartes graphiques | certains sont chiffrés : ta clé est demandée |
| `.kicad_pcb` | cartes libres | KiCad, avec pastilles, pistes et pièces non montées |
| `.brd` (Eagle) | cartes libres | versions 6 et suivantes ; les plus anciennes sont refusées, avec quoi faire |
| `.ipc`, `.d356` | fabrication | IPC-D-356, sans pistes |
| texte ou tableau inconnu | tous | si chaque ligne donne une broche et sa place |
| `.zip`, `.gz` | tous | la carte et son schéma s'ouvrent ensemble |

**Format inconnu.** Si le fichier est du texte, Sonde cherche elle-même quelle colonne donne le composant, la broche, la position et la ligne. Elle contrôle ensuite le résultat : broches d'une même pièce proches, jamais deux au même endroit, écarts normalisés. Si ça ne tient pas, elle refuse d'ouvrir plutôt que de montrer une carte fausse. L'unité devinée se change dans la vue d'ensemble.

Pas pris en charge : `.tvw`, `.bv`, les fichiers de conception Allegro, IPC-2581, ODB++, et les archives `.rar`. Sonde dit alors pourquoi, et peut enregistrer un diagnostic : il décrit le format du fichier, pas son contenu, et aide à l'ajouter.

Sonde ne fournit ni clé ni fichier boardview, et n'en contient aucun. Merci de ne pas en poster dans les tickets.

Les `.bvr`, `.brd2` et `.cad` sont vérifiés avec de vraies cartes libres (Arduino, Raspberry Pi Pico, Nitrokey, ordinateur portable MNT Reform, etc.). KiCad, Eagle et IPC-D-356 le sont avec trois cartes libres (portable Olimex TERES-I, pico-ice, Adafruit MacroPad), et la lecture des schémas PDF avec quatre vrais schémas (Apple, Olimex, tinyVision, Quanta). Le `.pcb` PADS est vérifié avec un vrai fichier d'iPhone 7, et le `.brd` avec celui d'un iMac M1. Les autres formats, dont le `.pcb` XZZ, ne le sont pour l'instant qu'avec des fichiers fabriqués pour ce projet. L'état exact de chaque format et de chaque fonction est dans [docs/AUDIT.md](docs/AUDIT.md).

## Développer

Le code est dans `src/`, sans aucune dépendance.

```bash
python3 build.py                 # assemble dist/Sonde.html
python3 windows/logo.py          # redessine le logo (demande Pillow)
py windows/build.py PAQUET.nupkg  # fabrique dist/Sonde.exe (Windows, voir l'en-tête du fichier)
python3 tests/make_fixtures.py   # refait les fichiers de test (demande openssl)
python3 tests/make_phone.py      # refait le téléphone inventé à deux étages
python3 tests/make_pads.py       # refait les deux cartes PADS inventées
python3 tests/make_cad.py        # refait les cartes KiCad, Eagle, IPC-D-356 et au format inconnu
python3 tests/make_schema.py     # refait la carte inventée et ses schémas PDF (demande PyMuPDF)
node tests/run.js                # lance les tests des lecteurs et du calcul
python3 -m http.server 8765 --bind 127.0.0.1   # puis ouvrir /tests/page.html : essaie la vraie page
```

## Remerciements

La structure des formats a été étudiée grâce à [OpenBoardView](https://github.com/OpenBoardView/OpenBoardView) et à la documentation de [BoardRipper](https://github.com/AlexeyInwerp/BoardRipper), et celle des `.pcb` PADS grâce à la description publiée par [KiCad](https://www.kicad.org/). Le code de Sonde est écrit séparément.

`Sonde.exe` contient [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2), de Microsoft, sous sa propre licence. Le programme la copie dans `%LOCALAPPDATA%\Sonde\programme\Licences.txt`.

## Licence

MIT, voir [LICENSE](LICENSE).

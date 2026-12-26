# Sonde

Sonde ouvre les fichiers boardview pour réparer des cartes électroniques : téléphones, consoles, ordinateurs. Clique sur une broche, tu vois où va la ligne, quels composants elle touche et quelle valeur tu devrais mesurer.

![Sonde avec sa carte de démonstration : une alimentation en court-circuit est sélectionnée](docs/capture.png)

## Installer

Il n'y a rien à installer. Télécharge [`dist/Sonde.html`](dist/Sonde.html) et ouvre-le d'un double-clic, sur Mac ou sur Windows, dans un navigateur récent.

Sonde fonctionne sans Internet et n'envoie rien : la page interdit toute connexion. Les mesures sont enregistrées dans le navigateur ; exporte-les pour les garder ailleurs.

## Ce que Sonde sait faire

- Afficher la carte dessus et dessous, zoomer, pivoter, chercher un composant, une valeur ou un net.
- Replier les `.pcb` de téléphones, où les deux faces sont dessinées côte à côte, et séparer les cartes quand un fichier en contient plusieurs (les deux étages d'un iPhone, par exemple).
- Suivre une ligne d'un composant à l'autre, à travers une bobine, un fusible ou une résistance. Une légende dit combien de broches sont sur l'autre face, et si un trait est une vraie piste ou une simple liaison.
- Vérifier chaque fichier à l'ouverture : broches illisibles, superposées ou hors de la carte, fichier coupé, contour incomplet. Le rapport s'exporte.
- Masquer une famille de composants, régler la transparence de l'autre face, poser des notes, garder des favoris.
- Montrer les valeurs des composants, les diodes et tensions de référence et les pistes quand le fichier les contient.
- Noter tes mesures (diode, tension, résistance) et les comparer à une référence. Les écarts et les courts-circuits probables sont entourés sur la carte.
- Importer les mesures d'une carte saine comme références, et les valeurs des composants depuis un tableau CSV.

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

Pas pris en charge : `.tvw`, `.bv`, et les fichiers de conception Allegro ou Eagle.

Sonde ne fournit ni clé ni fichier boardview. Merci de ne pas en poster dans les tickets.

Les `.bvr`, `.brd2` et `.cad` sont vérifiés avec de vraies cartes libres (Arduino, Raspberry Pi Pico, Nitrokey, etc.). Le `.pcb` PADS est vérifié avec un vrai fichier d'iPhone 7. Les autres formats, dont le `.pcb` XZZ, ne le sont pour l'instant qu'avec des fichiers fabriqués pour ce projet. L'état exact de chaque format et de chaque fonction est dans [docs/AUDIT.md](docs/AUDIT.md).

Si une carte s'affiche mal, ouvre un ticket en indiquant le format et ce que dit le rapport de vérification.

## Développer

Le code est dans `src/`, sans aucune dépendance.

```bash
python3 build.py                 # assemble dist/Sonde.html
python3 tests/make_fixtures.py   # refait les fichiers de test (demande openssl)
python3 tests/make_phone.py      # refait le téléphone inventé à deux étages
python3 tests/make_pads.py       # refait les deux cartes PADS inventées
node tests/run.js                # lance les tests des lecteurs et du calcul
python3 -m http.server 8765 --bind 127.0.0.1   # puis ouvrir /tests/page.html : essaie la vraie page
```

## Remerciements

La structure des formats a été étudiée grâce à [OpenBoardView](https://github.com/OpenBoardView/OpenBoardView) et à la documentation de [BoardRipper](https://github.com/AlexeyInwerp/BoardRipper), et celle des `.pcb` PADS grâce à la description publiée par [KiCad](https://www.kicad.org/). Le code de Sonde est écrit séparément.

## Licence

MIT, voir [LICENSE](LICENSE).

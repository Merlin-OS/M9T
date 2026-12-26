# Sonde

Sonde ouvre les fichiers boardview pour réparer des cartes électroniques : téléphones, consoles, ordinateurs. Clique sur une broche, tu vois où va la ligne, quels composants elle touche et quelle valeur tu devrais mesurer.

![Sonde avec sa carte de démonstration : une alimentation en court-circuit est sélectionnée](docs/capture.png)

## Installer

Il n'y a rien à installer. Télécharge [`dist/Sonde.html`](dist/Sonde.html) et ouvre-le d'un double-clic, sur Mac ou sur Windows, dans un navigateur récent.

Sonde fonctionne sans Internet et n'envoie rien : la page interdit toute connexion. Les mesures sont enregistrées dans le navigateur ; exporte-les pour les garder ailleurs.

## Ce que Sonde sait faire

- Afficher la carte dessus et dessous, zoomer, pivoter, chercher un composant, une valeur ou un net.
- Suivre une ligne d'un composant à l'autre, à travers une bobine, un fusible ou une résistance.
- Montrer les valeurs des composants, les diodes de référence et les pistes quand le fichier les contient.
- Noter tes mesures (diode, tension, résistance) et les comparer à une référence. Les écarts et les courts-circuits probables sont entourés sur la carte.
- Importer les mesures d'une carte saine comme références, et les valeurs des composants depuis un tableau CSV.

## Formats

| Fichier | Courant pour | Remarque |
| --- | --- | --- |
| `.pcb` (XZZ) | téléphones, consoles | composants chiffrés : ta clé est demandée |
| `.brd` | MacBook, PC portables | codé ou non |
| `.brd2`, `.bdv`, `.bvr` | PC portables | BVR versions 1 et 3 |
| `.cad` | cartes mères | GenCAD, avec valeurs et pistes, et variante « Panel » |
| `.fz` | cartes mères, cartes graphiques | certains sont chiffrés : ta clé est demandée |

Pas pris en charge : `.tvw`, `.bv`, et les fichiers de conception Allegro, Eagle ou PADS.

Sonde ne fournit ni clé ni fichier boardview. Merci de ne pas en poster dans les tickets.

Les lecteurs sont vérifiés avec des fichiers de test fabriqués pour ce projet, pas encore avec de vrais fichiers de chaque fabricant. Si une carte s'affiche mal, ouvre un ticket en indiquant le format et ce que tu vois.

## Développer

Le code est dans `src/`, sans aucune dépendance.

```bash
python3 build.py                 # assemble dist/Sonde.html
python3 tests/make_fixtures.py   # refait les fichiers de test (demande openssl)
node tests/run.js                # lance les tests
```

## Remerciements

La structure des formats a été étudiée grâce à [OpenBoardView](https://github.com/OpenBoardView/OpenBoardView) et à la documentation de [BoardRipper](https://github.com/AlexeyInwerp/BoardRipper). Le code de Sonde est écrit séparément.

## Licence

MIT, voir [LICENSE](LICENSE).

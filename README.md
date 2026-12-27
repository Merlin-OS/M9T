<p align="center"><img src="src/logo.svg" width="112" alt="Logo de M9T : un M formé par un cordon de mesure, avec une pointe de touche au bout de chaque jambe"></p>

# M9T

*Anciennement Sonde. Même logiciel : tes cartes et tes mesures restent en place.*

M9T ouvre les boardviews, les plans qui montrent chaque composant et chaque ligne d'une carte électronique, et aide à trouver la panne. Clique sur une broche : tu vois où va la ligne et ce que ton multimètre devrait lire. Décris la panne : M9T te donne les mesures à prendre, dans l'ordre.

C'est gratuit, le code est ouvert, et tout fonctionne sans Internet, sur Windows et sur Mac.

> [!WARNING]
> **C'est une première version, encore en travaux.** Elle peut se tromper : les valeurs annoncées n'ont pas encore été comparées à de vraies mesures. Vérifie toujours avec ton multimètre et le schéma avant d'injecter du courant ou de remplacer une pièce. Je travaille dessus, et d'autres mises à jour arrivent.

![Le multimètre virtuel posé sur une alimentation 3,3 V, carte allumée : les ronds montrent où poser chaque pointe](docs/images/multimetre.jpg)

*Toutes les images montrent une console de jeu inventée pour les essais.*

## Installer

Tout est dans la [dernière version](../../releases/latest). Tes cartes et tes mesures restent sur ton ordinateur.

### Windows 10 et 11

1. Télécharge `M9T.exe` et mets-le où tu veux, par exemple sur le Bureau.
2. Double-clique dessus. Il n'y a rien à installer.
3. La première fois, Windows peut afficher « Windows a protégé votre ordinateur », parce que le programme n'est pas signé. Clique sur « Informations complémentaires », puis « Exécuter quand même ».

### Mac (macOS 13 ou plus récent, puce Apple ou Intel)

1. Télécharge `M9T.dmg` et ouvre-le.
2. Glisse M9T dans le dossier Applications, juste à côté.
3. Ouvre M9T depuis Applications. La première fois, macOS le bloque, parce que M9T n'est pas enregistré auprès d'Apple. Clique sur « Terminé », pas sur « Placer dans la corbeille ».
4. Ouvre Réglages Système, puis Confidentialité et sécurité. Descends jusqu'à la ligne qui parle de M9T et clique sur « Ouvrir quand même ». Sur macOS 13 et 14, un clic droit sur M9T puis « Ouvrir » suffit.

C'est à faire une seule fois.

### Sans programme

Télécharge `M9T.html` et ouvre-le avec un navigateur récent. Il fait la même chose, sauf chercher tes cartes tout seul et se mettre à jour.

### Mettre à jour

Clique sur « Mise à jour », en haut à droite. M9T demande à GitHub s'il existe une version plus récente, la télécharge, vérifie que le fichier est bien celui annoncé, se remplace et redémarre. Tes cartes et tes mesures restent. C'est le seul moment où M9T va sur Internet.

### Ton premier essai

- **Tu as un boardview** : dépose-le sur la fenêtre, avec son schéma PDF si tu l'as. M9T cherche aussi tout seul dans Téléchargements, Bureau et Documents, sans rien modifier. Une case en bas de « Mes cartes » arrête cette recherche.
- **Tu n'en as pas** : clique sur « Simuler une panne » et choisis un Mac.

## Ce que tu peux faire

### Simuler une panne

Choisis un Mac, dis ce que montre l'écran et ce que tu as déjà constaté. M9T classe les causes possibles, dit pourquoi, et propose l'essai qui en élimine le plus. Tu donnes le résultat, il continue, jusqu'à la pièce ou au circuit en cause. Un rapport de plantage collé compte comme un signe.

57 modèles de Mac sont connus, de 2012 à 2026 : alimentation, stockage, prise à utiliser en mode DFU, défauts connus du modèle. Les réparations que tu gardes servent aux suivantes.

![Un MacBook Air M4 à l'écran noir : M9T propose d'essayer un autre chargeur et classe les causes](docs/images/simulateur.jpg)

Quand une piste se dégage, « Montrer sur la carte » ouvre la carte de ce modèle et montre quoi tester, dans l'ordre. Si elle manque, ajoute son fichier : les points s'affichent aussitôt. Si ta carte est celle d'un autre modèle, M9T te demande quel Mac tu as devant toi. Ce que tu trouves revient dans la machine simulée. Le lien suit le nom des lignes et des prises : si la carte ne les donne pas, M9T le dit.

![Un iMac dont la restauration échoue : la piste retenue et le bouton « Montrer sur la carte »](docs/images/piste.jpg)

### Mesurer sans la carte

Règle le multimètre comme le tien : tension, résistance, diode, bip ou capacité. Pose une pointe : des ronds rouges et noirs montrent où va l'autre, et M9T affiche ce que tu dois lire, avec d'où vient la valeur. Sur le vernis, sur une broche reliée à rien ou carte débranchée, il ne se passe rien, et il dit pourquoi. En mode bip, il sonne là où le tien sonnerait. Une pointe se prend par son manche et se glisse d'un point à l'autre. Choisir une pièce dans la liste pose les pointes dessus. L'alimentation virtuelle montre la carte débranchée, branchée ou allumée, et colore les alimentations attendues selon leur tension.

### Chercher une panne

Décris-la avec tes mots (« il ne s'allume plus », « la restauration plante ») ou choisis-la dans la liste. M9T numérote les points à tester sur la carte, encadre les pièces en cause, pose les pointes pour chaque mesure, juge ce que tu as lu, puis annonce un court-circuit avec les pièces de la ligne, ou remonte jusqu'à la puce qui n'alimente plus.

![Diagnostic : les alimentations à tester, numérotées sur la carte et dans la liste](docs/images/points.jpg)

![Diagnostic : court-circuit annoncé sur le 3,3 V, avec toutes les pièces de la ligne entourées](docs/images/diagnostic.jpg)

### Partir d'un journal

Colle le journal d'une restauration (idevicerestore, Apple Configurator, Console) ou d'un plantage. M9T trouve l'étape où ça s'est arrêté, la rejoue sur la carte et passe les bons circuits en premier.

![Un journal de restauration lu : M9T indique l'étape en échec et la première mesure à prendre](docs/images/journal.jpg)

### Voir la carte comme en vrai

Puces en relief, condensateurs, bobines, connecteurs de nappes, soudures : la carte s'affiche comme sur une photo. Dépose son schéma PDF dessus, et chaque composant prend sa taille, son aspect et sa valeur.

![Vue réaliste de près : une puce d'alimentation, ses bobines et ses condensateurs](docs/images/realiste.jpg)

### Lire le schéma à côté de la carte

La touche S ouvre le PDF à côté de la carte. Choisis une pièce ou une ligne sur la carte : le schéma s'ouvre à la bonne page et la montre. Clique un nom dans le schéma : la carte y va. Le PDF doit contenir du texte ; il est gardé avec la carte.

![La carte et son schéma côte à côte : la puce choisie est encadrée, la ligne 3,3 V surlignée](docs/images/cote-a-cote.jpg)

### Suivre une ligne

La touche V passe au dessin en couleurs. Une ligne se suit d'un composant à l'autre, à travers une bobine, un fusible ou une résistance, sur les deux faces.

![Dessin en couleurs : la ligne 3,3 V et tous les composants qu'elle relie](docs/images/schema.jpg)

### Séparer les réparations

Deux machines du même modèle ne se mélangent pas : chaque réparation a son client ou son numéro, ses mesures et son diagnostic. Les valeurs, les notes et les références restent communes au modèle. Une machine saine peut servir de référence en un clic. « Enregistrer la fiche » fait une page à imprimer ou à envoyer, avec les mesures, le diagnostic et l'image de la carte.

« Tout sauvegarder », en bas de « Mes cartes », met toutes tes données dans un seul fichier, à reprendre sur un autre ordinateur, Windows ou Mac. Il ne contient ni tes boardviews, ni tes schémas, ni tes clés.

### Et aussi

- Corriger une pièce mal reconnue, seule ou avec toutes ses semblables.
- Garder tes cartes dans « Mes cartes », avec une image, rangées par marque et par modèle. `820-02009-A.brd` devient « iMac 24 pouces M1, 2021 ».
- Noter tes mesures et les comparer à celles d'une carte saine. Les seuils dépendent de la ligne : 0,6 Ω est souvent normal sur l'alimentation d'un processeur, pas sur un 3,3 V.
- Vérifier chaque fichier à l'ouverture (broches illisibles, contour incomplet, fichier coupé) et dire quelles pièces restent douteuses.
- Replier les `.pcb` de téléphones, où les deux faces sont dessinées côte à côte, et séparer les cartes d'un même fichier.
- Chercher un composant, une valeur ou une ligne, masquer une famille de composants, poser des notes, garder des favoris.
- Importer les valeurs des composants depuis un tableau CSV.

## Comment ça marche

1. **Tu ouvres ta carte.** M9T lit le fichier et en tire les composants, les broches et les lignes qui les relient.
2. **Tu ajoutes son schéma PDF, si tu l'as.** M9T y lit la valeur, la taille et le type de chaque pièce, et les tensions écrites. Le PDF doit contenir du texte : un schéma scanné ne donne rien.
3. **M9T calcule ce que tu dois lire.** Il prend la source la plus sûre : une mesure relevée sur une carte saine, sinon la tension du schéma, sinon le nom de la ligne (`PP3V3` pour 3,3 V), sinon un calcul à travers les composants, sinon un simple ordre de grandeur. L'écran dit toujours laquelle.
4. **Tu mesures la vraie carte et tu notes.** M9T compare, puis choisit la mesure suivante.

L'intérieur des puces n'est écrit nulle part. Quand la carte ne permet pas de connaître une valeur, M9T donne une fourchette ou « valeur inconnue ».

## Ce qui est sûr, ce qui ne l'est pas encore

| Fonction | État |
| --- | --- |
| Lire et afficher une carte | Essayé avec de vraies cartes : iMac M1, iPhone 7, et plusieurs cartes libres |
| Lire un schéma PDF | Essayé avec quatre vrais schémas (Apple, Olimex, tinyVision, Quanta) |
| Multimètre et alimentation | Le calcul est testé ; **aucune valeur n'a encore été comparée à une vraie mesure** |
| Diagnostic | 19 pannes, testées sur des cartes en fichier, pas encore sur une vraie réparation |
| Machine simulée | Les fiches des Mac viennent des pages d'aide d'Apple ; le poids de chaque cause est un jugement de réparateur, pas une statistique |
| Journaux et rapports de plantage | Testés avec des journaux inventés seulement |
| Application Windows | Essayée sur un PC Windows 11 |
| Application Mac | Fabriquée et essayée automatiquement sur des Mac de GitHub (macOS 26 sur puce Apple, macOS 15 sur Intel), pas encore à l'atelier |
| `.pcb` XZZ, `.fz`, `.bdv`, `.asc` | Testés avec des fichiers fabriqués pour ce projet, pas encore avec des vrais |

Le détail de chaque essai, avec ses limites, est dans [docs/AUDIT.md](docs/AUDIT.md).

## La suite

Les prochains chantiers : comparer les valeurs à de vraies mesures, lire de vrais journaux, essayer les schémas d'autres fabricants et ajouter des formats. Si une valeur te paraît fausse ou qu'une carte s'affiche mal, [ouvre un ticket](../../issues) avec le format et ce que dit le rapport de vérification, sans joindre le fichier de la carte.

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

**Format inconnu.** Si le fichier est du texte, M9T cherche lui-même quelle colonne donne le composant, la broche, la position et la ligne. Il contrôle ensuite le résultat : broches d'une même pièce proches, jamais deux au même endroit, écarts normalisés. Si ça ne tient pas, il refuse d'ouvrir plutôt que de montrer une carte fausse. L'unité devinée se change dans la vue d'ensemble.

Pas pris en charge : `.tvw`, `.bv`, les fichiers de conception Allegro, IPC-2581, ODB++, et les archives `.rar`. M9T dit alors pourquoi, et peut enregistrer un diagnostic : il décrit le format du fichier, pas son contenu, et aide à l'ajouter.

M9T ne fournit ni clé, ni boardview, ni schéma, et n'en contient aucun. Merci de ne pas en poster dans les tickets.

Les `.bvr`, `.brd2` et `.cad` sont vérifiés avec de vraies cartes libres (Arduino, Raspberry Pi Pico, Nitrokey, ordinateur portable MNT Reform, etc.). KiCad, Eagle et IPC-D-356 le sont avec trois cartes libres (portable Olimex TERES-I, pico-ice, Adafruit MacroPad), et la lecture des schémas PDF avec quatre vrais schémas (Apple, Olimex, tinyVision, Quanta). Le `.pcb` PADS est vérifié avec un vrai fichier d'iPhone 7, et le `.brd` avec celui d'un iMac M1. Les autres formats, dont le `.pcb` XZZ, ne le sont pour l'instant qu'avec des fichiers fabriqués pour ce projet. L'état exact de chaque format et de chaque fonction est dans [docs/AUDIT.md](docs/AUDIT.md).

## Développer

Le code est dans `src/`, sans aucune dépendance.

```bash
python3 build.py                 # assemble dist/M9T.html
python3 windows/logo.py          # redessine le logo, Windows et Mac (demande Pillow)
py windows/build.py PAQUET.nupkg  # fabrique dist/M9T.exe (Windows, voir l'en-tête du fichier)
mac/build.sh                     # fabrique dist/M9T.dmg (Mac avec les outils d'Xcode)
mac/essai.sh                     # essaie l'application Mac, mise à jour comprise
python3 tests/make_fixtures.py   # refait les fichiers de test (demande openssl)
python3 tests/make_phone.py      # refait le téléphone inventé à deux étages
python3 tests/make_pads.py       # refait les deux cartes PADS inventées
python3 tests/make_cad.py        # refait les cartes KiCad, Eagle, IPC-D-356 et au format inconnu
python3 tests/make_schema.py     # refait la carte inventée et ses schémas PDF (demande PyMuPDF)
node tests/run.js                # lance les tests des lecteurs et du calcul
python3 -m http.server 8765 --bind 127.0.0.1   # puis ouvrir /tests/page.html : essaie la vraie page
```

À chaque envoi sur `main`, GitHub fabrique `M9T.dmg` et l'essaie sur deux Mac (`.github/workflows/mac.yml`).

## Remerciements

La structure des formats a été étudiée grâce à [OpenBoardView](https://github.com/OpenBoardView/OpenBoardView) et à la documentation de [BoardRipper](https://github.com/AlexeyInwerp/BoardRipper), et celle des `.pcb` PADS grâce à la description publiée par [KiCad](https://www.kicad.org/). Le code de M9T est écrit séparément.

`M9T.exe` contient [WebView2](https://www.nuget.org/packages/Microsoft.Web.WebView2), de Microsoft, sous sa propre licence. Le programme la copie dans `%LOCALAPPDATA%\Sonde\programme\Licences.txt`.

## Licence

MIT, voir [LICENSE](LICENSE).

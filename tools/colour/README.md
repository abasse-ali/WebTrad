# Le réseau qui met en couleur

Un petit réseau de neurones (9 millions de nombres, 9,3 Mo : `src/assets/tint.bin`) regarde une page en noir et blanc et
dit, pour chaque carré de 2 × 2 pixels :

- quelle est la chance de chacune de ses 96 teintes ;
- à quoi ressemble ce qui est dessiné là, en huit nombres : ceux d’une veste sont les mêmes d’une case à l’autre, ceux
  d’une autre veste sont différents ;
- si ce carré et huit autres, de son voisin à 24 pixels de là, font partie d’une même chose (`LINKS`).

Il tourne sur l’appareil, sans rien envoyer, et regarde la page en 832 pixels de large. `src/lib/smallnets.ts` le fait
tourner, `src/lib/tint.ts` découpe la page et la peint, `src/lib/tintthings.ts` choisit les couleurs,
`src/lib/tintpage.ts` en tire un calque. La page est multipliée par ce calque : les traits restent noirs, le papier reste
blanc, le dessin n’est jamais changé.

## La page est découpée en choses

Un coloriste remplit une veste d’une seule couleur, quoi que le dessinateur ait mis dessus : des plis, des hachures, une
trame. Se fier aux seuls traits ne suffit pas : un pli coupait une manche en deux, et un trait ouvert laissait un mur
déteindre sur un visage. Le réseau dit donc aussi ce qui va ensemble. Les carrés voisins sans trait entre eux et sûrement
liés font un morceau ; puis les morceaux de la même chose sont réunis, les plus sûrs d’abord (`pieces`, `between` et
`bind`, dans `loops.ts`). Leurs liens, tous comptés, et leur ressemblance le disent ensemble : les mèches d’une chevelure
se ressemblent, même quand un trait les sépare. Mais des liens qui disent clairement non l’emportent : une bulle blanche
n’est pas de la chemise blanche qu’elle touche.

## Comment une couleur est choisie

D’abord : cette chose a-t-elle une couleur ? Le réseau hésite entre le blanc et dix teintes possibles ; prises une par une,
elles perdent toutes contre le blanc, et la moitié des pages restait grise. On compte donc ensemble toutes celles qui ne
sont ni blanches ni grises. Il en faut plus pour ce que le dessinateur a laissé blanc que pour ce qu’il a mis en gris. Et ce
qui ressemble au papier de la page, une bulle, une marge, reste blanc dans toutes les palettes.

Ensuite : laquelle ? Un ciel est bleu, une peau a la couleur d’une peau : là, le réseau est sûr de lui et on l’écoute. Mais
rien, sur une page en noir et blanc, ne dit si une veste grise est rouge ou verte. Prendre à chaque fois la teinte la plus
probable donnait des pages toujours bleues et brunes, et la même veste changeait de couleur d’une case à l’autre. On tire
donc au sort, une seule fois pour toute une série (sa « chance », `luckOf` dans `src/lib/colour.ts`), parmi les teintes que
le réseau trouve plausibles ; deux endroits qui se ressemblent ont la même chance, et deux choses différentes de la même
page sont poussées vers des teintes différentes.

Un visage, lui, doit rester le même d’une case à l’autre. Le réseau hésite souvent entre une peau claire, une peau mate et
un crème, et l’une ou l’autre l’emportait selon la case. Une peau que le dessinateur a laissée claire est donc claire ;
celle qu’il a mise en gris a la teinte la plus probable. Ce qui n’a guère de chances d’en être une, des cheveux blonds,
une guitare, reste crème.

Enfin, un crème posé sur un gris vire au kaki : à l’ombre, les jaunes glissent vers le brun, comme le ferait un coloriste.

## Les palettes

`src/lib/tintpalettes.ts` en a quatorze. La naturelle prend les teintes que le réseau trouve plausibles. Les autres ont
une dizaine de couleurs à elles, et ce qui pourrait avoir n’importe quelle couleur — une veste, un mur, des cheveux —
prend l’une d’elles : la plus proche de ce qui est plausible, selon la même chance. Un visage, un ciel, un arbre gardent
leur couleur dans toutes : une peau verte serait une erreur, pas une palette.

La page n’est regardée et découpée qu’une fois ; la peindre dans une autre palette prend un dixième de seconde.

Toutes les chances ne se valent pas : avec certaines, une même teinte prend toute la page. `LUCKS` en garde seize,
plausibles, variées et bien différentes les unes des autres. « Mélanger les couleurs », sous les palettes, passe à la
suivante.

Ce qui a été choisi est retenu pour les pages suivantes. Et si la série a une couverture ou des pages en couleur, leurs
vraies couleurs passent avant tout tirage (`src/lib/tintstudy.ts`).

## Ce qu’il a appris

Un grand modèle libre, [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (licence Apache 2.0),
sait colorier une page de manga, mais il lui faut une carte graphique. Il a servi de modèle, sur deux sortes de pages :

- **Des histoires qui n’existent nulle part ailleurs**, qu’il a dessinées puis coloriées. Chaque histoire a sa fiche de
  couleurs, tirée au sort (`ideas.py`) : les cheveux, les habits et la peau de chaque personnage, le lieu, les objets.
  Certaines ont une deuxième page et une couverture, avec les mêmes personnages : le réseau y apprend à les reconnaître.
- **Un vrai manga**, *Give My Regards to Black Jack* (« ブラックジャックによろしく », 佐藤秀峰 / SHUHO SATO), que son auteur
  [laisse tout le monde utiliser librement](https://densho810.com/free/). Le grand modèle en a colorié les pages, avec
  d’autres couleurs pour chacune (`sheets.py`). Ces pages ne sont pas dans ce dépôt.

Le réseau de l’application a appris d’environ 860 histoires et de 950 vraies pages. Ce qui va ensemble s’y lit tout seul :
deux endroits de la même couleur sont d’une même chose, deux endroits de couleurs bien différentes sont de deux.

Le grand modèle ajoute parfois quelqu’un dans une case vide, ou redessine un visage : `faithful.py` repère ces endroits, et
rien n’y est appris. Et il ne dessine jamais de page sans dessin : `paper.py` ajoute des pages vides, des titres et des
pages de texte, sinon leur papier serait teinté.

Un premier réseau apprend ces couleurs aidé de [DINOv2](https://huggingface.co/facebook/dinov2-base) (licence Apache 2.0),
qui sait reconnaître ce qui est dessiné (`teacher.py`) : il est bien trop lourd pour un téléphone. Le petit apprend ensuite
de lui en plus des pages, ce qui lui donne de bien meilleures couleurs que les pages seules. Ses premières couches viennent
de [RepVGG-A0](https://huggingface.co/timm/repvgg_a0.rvgg_in1k) (licence MIT).

Le grand sait les pages par cœur au bout de quelques minutes, et devine alors moins bien celles qu’il n’a jamais vues. La
moyenne de ses nombres à son meilleur moment et à la fin (`mean.py`) devine mieux que l’un et que l’autre : c’est elle qui
donne la leçon. Le petit regarde aussi des pages que personne n’a coloriées (`PLAIN`) : le grand lui dit ce qu’elles
pourraient être. Celui de l’application est lui aussi une moyenne : ses nombres à son meilleur moment, puis à la fin.

## Le refaire

Il faut Python 3, PyTorch, Diffusers, Transformers, OpenCV, NumPy, Pillow et une carte graphique de 8 Go. Une histoire
prend de six à quatorze secondes, une vraie page trois ; les deux apprentissages, un peu moins de trois heures.

```sh
python read.py flux textes 0 1000 ask.txt 0.25            # ce qu’on demande pour chaque histoire (ideas.py)
python sheets.py 200 > fiches.txt                         # les couleurs demandées pour les vraies pages
python texts.py flux fiches 256 fiches.txt
python pages.py telechargements vraies 001,002 nettes     # les vraies pages, depuis les archives de l’auteur
python pages.py telechargements nues 003 nettes           # celles que personne ne coloriera
python draw.py flux textes histoires 0 1000 fiches vraies # dessine et colorie

export SHARP=nettes EVEN=0
HELP=dinov2-base B=8 python train.py histoires,vraies repvgg_a0.pt grand.pt 45
python mean.py grand_best.pt grand.pt prof.pt 0.4
TEACH=prof.pt KNOWS=1 HELPED=dinov2-base PLAIN=nues python train.py histoires,vraies repvgg_a0.pt petit.pt 120
python mean.py petit_best.pt petit.pt appli.pt 0.7
python export.py appli.pt ../../src/assets/tint.bin
```

`ask.txt` est la phrase qui demande au grand modèle de colorier une histoire ; `{}` y est remplacé par la fiche de couleurs.

Après un nouveau réseau :

- `TINT_V` (`src/lib/colour.ts`) augmente de un : les calques déjà faits sont refaits ;
- les chances ne donnent plus les mêmes couleurs : `node lucks.mjs ../../src/assets/tint.bin 1 400 page.raw 832 1184 …`
  classe les 400 premières sur quelques pages (de 832 points de large, un octet de gris par point) et en propose seize,
  qu’on regarde avant de les écrire dans `LUCKS` ;
- la part de page que prend d’ordinaire chaque teinte change aussi (`USUAL`, dans `src/lib/tintthings.ts`).

## Les boucles en WebAssembly

Tout le calcul lourd du coloriste est dans `loops.ts` ([AssemblyScript](https://www.assemblyscript.org)), quatre nombres à
la fois. Il travaille dans la mémoire du réseau, sur ce que celui-ci vient de dire, sans rien recopier. Compilé, puis collé
en base64 dans `src/lib/tintloops.ts` :

```sh
npx asc loops.ts -o loops.wasm --optimizeLevel 3 --shrinkLevel 0 --converge --noAssert --runtime stub \
  --enable simd --importMemory --memoryBase 0 --noExportMemory
```

Les règles (en tête de `src/lib/tint.ts`) lui sont données à chaque page : les changer ne demande pas de recompiler.

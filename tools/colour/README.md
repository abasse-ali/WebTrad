# Le réseau qui met en couleur

Un petit réseau de neurones (5,1 millions de nombres, 5,8 Mo : `src/assets/tint.bin`) regarde une page en noir et blanc
et dit, pour chaque carré de 2 × 2 pixels, quelle est la chance de chacune de ses 48 teintes. Il tourne sur l’appareil,
sans rien envoyer : `src/lib/smallnets.ts` le fait tourner, `src/lib/tint.ts` étale ses réponses jusqu’aux
traits, comme un coloriste remplit ce qu’un trait ferme, `src/lib/tintpage.ts` découpe la page et en tire un calque.
La page est multipliée par ce calque : les traits restent noirs, le papier reste blanc, le dessin n’est jamais changé.

Il a appris sur des pages de manga qui n’existent nulle part ailleurs : un grand modèle libre,
[FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (licence Apache 2.0), les a dessinées en
noir et blanc, puis coloriées. Aucun vrai manga n’a servi. Ses premières couches viennent de
[RepVGG-A0](https://huggingface.co/timm/repvgg_a0.rvgg_in1k) (licence MIT).

## Le refaire

Il faut Python 3, PyTorch, Diffusers, Transformers, OpenCV, NumPy, Pillow et une carte graphique de 8 Go. Une page et
sa version en couleur prennent sept secondes ; l’apprentissage, une quarantaine de minutes.

```sh
python read.py flux textes 0 500                          # ce qu’on demande au modèle (ideas.py)
python draw.py flux textes pages 0 500                    # les pages, en noir et blanc puis en couleur
python train.py pages repvgg_a0.pt couleur.pt 40
python export.py couleur.pt ../../src/assets/tint.bin
```

Le grand modèle repeint en blond les cheveux noirs. Le calque ne le peut pas (le noir reste noir), mais leurs reflets
seraient jaunes : `hair.py` leur rend ceux de cheveux noirs avant l’apprentissage, et l’application fait de même de ceux
que le réseau dit encore blonds (`blackHair`, dans `src/lib/tint.ts`). Et il ne dessine jamais de page sans dessin :
`paper.py` ajoute des pages vides, des titres et des pages de texte, sinon leur papier serait teinté.

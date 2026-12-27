# Le réseau qui repère les lettres

Un petit réseau de neurones (1,5 million de nombres, un octet chacun : `src/assets/eye.bin`) dit, pour chaque pixel
d’une page, s’il fait partie d’une lettre, et s’il a été dessiné avec les lettres (leur contour, leur ombre, leur
halo). Il tourne sur l’appareil, sans rien envoyer : `src/lib/smallnets.ts` le fait tourner, `src/lib/nets.ts` lui
donne la page par morceaux, `src/lib/lettering.ts` en tire les textes de la page, `src/lib/letters.ts` efface les
lettres.

Il a appris sur des textes posés par `examples.py` (des dizaines de polices, contours, ombres, halos, textes penchés,
bulles…) sur de vrais dessins et sur des fonds de manga (trames, hachures, lignes de vitesse, briques…) : la place
exacte de chaque lettre y est connue.

## Le refaire

Il faut Python 3, PyTorch, NumPy, Pillow et une carte graphique (une demi-heure suffit).

1. Dans `art/` : des dessins sans texte. Ceux qui ont servi sont les pages « gfx-only » de
   [Pepper&Carrot](https://www.peppercarrot.com), de David Revoy, licence
   [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
2. Dans `fonts/` : des polices de bande dessinée, latines, coréennes, japonaises et chinoises
   ([Google Fonts](https://fonts.google.com), licence OFL).
3. Des exemples, renouvelés sans arrêt pendant l’apprentissage, et 480 autres pour contrôler :

   ```sh
   python examples.py controle 1 480 1 0 777777
   python examples.py exemples 14 500 6 40 1 &
   python train.py exemples controle/s000.npy lettres.pt 35
   python export.py lettres.pt ../../src/assets/eye.bin
   ```

## La boucle en WebAssembly

Tout le calcul lourd est dans `conv.ts` ([AssemblyScript](https://www.assemblyscript.org)), quatre nombres à la fois.
La plupart des convolutions passent par `squares`, qui en fait seize places d’un coup avec quatre fois moins de
multiplications (la méthode de Winograd, [décrite ici](https://arxiv.org/abs/1509.09308)) : deux fois plus rapide, pour le
même résultat.
Compilé, puis collé en base64 dans `src/lib/smallnets.ts` :

```sh
npx asc conv.ts -o conv.wasm --optimizeLevel 3 --shrinkLevel 0 --converge --noAssert --runtime stub \
  --enable simd --importMemory --memoryBase 0 --noExportMemory
```

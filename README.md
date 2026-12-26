# WebTrad

**Traducteur de webtoons, manhwa, manhua et mangas, 100 % gratuit, 100 % dans le navigateur.**

WebTrad reprend le principe d’[OpenToon](https://www.opentoon.co/#how) (importer un chapitre, choisir sa langue,
lire les bulles traduites), mais sous forme d’**application web** et **sans aucun coût** : pas de compte, pas de
pièces, pas d’abonnement, pas de serveur. L’OCR tourne dans le navigateur et les chapitres restent sur votre appareil.

## Collez un lien, lisez

Comme OpenToon : collez le lien d’un chapitre sur l’accueil et touchez **Lire**. Le lecteur s’ouvre aussitôt et
les pages se traduisent dans l’ordre pendant que vous lisez. En fin de chapitre, **Lire le chapitre suivant**
enchaîne de la même façon. Dans l’application iPhone, un site protégé s’ouvre en arrière-plan dans le navigateur
intégré et ses pages sont récupérées toutes seules ; le navigateur ne s’affiche que si le site demande une
vérification à toucher.

## Fonctionnalités

| OpenToon (app mobile, payante) | WebTrad (web, gratuit) |
| --- | --- |
| Import par lien de chapitre | Import par liens (page de chapitre ou images directes), avec proxy CORS gratuit optionnel |
| Import d’images | Images, dossiers, archives **.zip / .cbz**, glisser-déposer, **Ctrl+V** |
| Coréen, chinois, japonais, anglais → 50+ langues | **Détection automatique** de la langue d’origine (coréen, japonais vertical inclus, chinois simplifié/traditionnel, anglais, français, espagnol…) → **60+ langues** |
| Traduction IA | Google Traduction (gratuit, sans clé), MyMemory, **traducteur intégré à Chrome/Edge** (hors ligne), ou **votre IA** (Gemini, Groq, OpenRouter en offre gratuite, Ollama / LM Studio en local) |
| Bibliothèque sur l’appareil | Bibliothèque IndexedDB avec recherche, tri et progression de lecture, utilisable **hors ligne** (PWA installable) |
| Lecteur | Lecture **immersive** (la barre s’efface en défilant, revient en remontant ou en touchant l’image), reprise à l’endroit exact, **chapitre suivant / précédent** en fin de chapitre, **défilement automatique** à vitesse réglable (menu ⋯, ou touche A ; Espace met en pause, + et − changent la vitesse) |
| — | **Mise en couleur** des mangas en noir et blanc, sur l’appareil (menu ⋯ du lecteur) |
| Toucher une bulle pour voir l’original | Oui, plus modes **Original** et **Comparer** (côte à côte) |
| Éditer une bulle | Éditeur complet : texte, retraduction, re-OCR, taille, couleurs, déplacer/redimensionner/ajouter/supprimer des zones |
| — | **Téléchargement de toutes les pages** traduites ou en mode **Comparer** (original à gauche, traduction à droite), en images (vers Photos sur iPhone) ou en **.cbz** |

## Comment ça marche

1. **Détection des bulles** – les zones claires fermées qui contiennent de « l’encre » sont repérées
   (`src/lib/imageproc.ts`). Chaque bulle est lue séparément, ce qui est bien plus fiable que l’OCR de la page entière.
2. **Repérage des lettres** – un petit réseau de neurones à nous (1,5 Mo) tourne sur l’appareil, sans rien envoyer : il
   dit, pixel par pixel, ce qui est une lettre et ce qui est dessiné avec elle (contour, ombre, halo). Les textes sans
   bulle sont ainsi trouvés, lus un par un, remis à leur place et effacés sans toucher au dessin
   (`src/lib/nets.ts`, `src/lib/lettering.ts` ; pour le refaire : `tools/letternet`).
3. **OCR** – [Tesseract.js](https://github.com/naptha/tesseract.js) (WebAssembly) lit chaque bulle ; le japonais et le
   chinois traditionnel verticaux sont lus avec les modèles `*_vert`. Une seconde passe « texte épars » attrape les
   cartouches de narration et le texte hors bulles (`src/lib/ocr.ts`).
4. **Traduction** – les bulles d’une page sont envoyées ensemble au moteur choisi, avec repli automatique sur un
   autre moteur gratuit en cas d’échec ou de quota atteint (`src/lib/translate/`).
5. **Lettrage** – le texte original est effacé avec la couleur du fond de la bulle (hors des bulles, le dessin est
   refait dessous, y compris le bord droit des cases : `src/lib/heal.ts`) et la traduction est mise en page
   comme l’original : lettres de la même forme et de la même taille, bloc de la même largeur, lignes équilibrées (pas
   de mot orphelin en dernière ligne) (`src/lib/style.ts`, `src/lib/layout.ts`). Dans le lecteur, la traduction est une couche HTML
   au-dessus de l’image originale (net à tous les zooms, rien n’est perdu) ; à l’export elle est dessinée dans
   l’image.

**Mode « OCR par IA » (optionnel)** : avec une clé gratuite Google Gemini, le modèle lit *et* traduit chaque page en
une seule requête. C’est nettement meilleur sur les mangas japonais, où Tesseract est moyen.

## Texte sur les objets et mise en forme

La traduction reprend l’apparence du texte qu’elle remplace, dans les bulles comme sur le décor (enseignes, écrans,
affiches, cris dessinés sur l’image…) :

- **police** : parmi dix-sept, celle dont les lettres ressemblent le plus à celles de la page, puis réglée à la même
  hauteur, à la même largeur et à la même graisse (`src/lib/style.ts`) ; les dialogues d’un chapitre gardent la même
  d’une page à l’autre, un cri ou une lettre a la sienne (*Réglages → Rendu → Police* pour n’en avoir qu’une) ;
- **bloc** : même largeur, même écart entre les lignes et à peu près le même nombre de lignes que l’original, au même
  endroit ; si le français est trop long, les lignes se rapprochent, puis les lettres se resserrent, avant de rapetisser ;
- **couleur** des lettres relevée sur l’original, **dégradé** compris ; lettres à **contour** (simple ou double), à lueur
  ou à **ombre** rendues de même ;
- **casse** : majuscules si l’original est en majuscules (*Réglages → Rendu → Casse du texte*) ;
- **inclinaison** : un texte penché est redressé pour être relu en entier, puis la traduction est posée avec le même
  angle (réglable dans l’éditeur de bulle) ;
- **alignement** à gauche ou à droite conservé pour les blocs de plusieurs lignes ;
- **décor reconstitué** : hors des bulles unies, seules les lettres sont effacées et le dessin est recomposé
  dessous, au lieu d’un rectangle de couleur (`inpaintText` dans `src/lib/imageproc.ts`).

Un mot en gras au milieu d’une phrase ne l’est pas dans la traduction, et un bloc aux lignes de tailles différentes
(titre + sous-titre) est rendu d’une seule taille. Les chapitres déjà traduits gardent leur ancien rendu : utilisez
*Réanalyser tout (OCR)* pour en profiter.

## Mise en couleur

Un manga en noir et blanc se lit en couleur : ⋯ → **Mettre en couleur**, dans le lecteur. Le choix vaut pour toute la
série (*Réglages → Lecteur* pour toutes les séries à la fois), et le même bouton revient au noir et blanc.

Les pages sont coloriées une par une pendant la lecture, en commençant par celle qui est lue, puis les premières du
chapitre suivant. Tout se fait sur l’appareil, gratuitement et hors ligne : un réseau de neurones à nous (5,8 Mo) devine
les teintes, l’application les étale jusqu’aux traits (`src/lib/tint.ts`). L’image d’origine n’est jamais changée : ses couleurs
sont un calque, gardé à côté, repris à l’export. Les textes traduits hors des bulles sont d’abord ôtés du dessin, sinon
leurs lettres se liraient encore dans les couleurs : une page traduite après coup est coloriée de nouveau. Il devine sans
connaître l’histoire : un personnage peut changer de couleur de vêtements d’une case à l’autre, et les cheveux dessinés en
noir restent noirs. (Pour refaire le réseau : `tools/colour`.)

## Application iPhone

Certains sites (Cloudflare…) refusent tout lecteur automatique, et une page web n’a pas le droit de lire un autre
site. L’**application iPhone** contourne ce problème sans rien forcer : elle a son propre navigateur intégré.

1. *Nouveau → Liens → Ouvrir le site* (ou collez simplement le lien : un site protégé s’ouvre tout seul dans le
   navigateur intégré).
2. Allez sur le chapitre (la vérification du site ne se fait qu’une fois), puis touchez **Récupérer les pages** :
   la page est parcourue jusqu’en bas, ses images sont téléchargées avec la session du navigateur, et le titre et le
   lien du chapitre suivant sont repris.

C’est la même appli que la version web (mêmes réglages, même lecteur), avec sa propre bibliothèque. Les exports
passent par la feuille de partage (Enregistrer dans Fichiers, Photos…).

### Installer sans Mac, gratuitement

GitHub compile l’appli sur ses Mac à chaque mise à jour (`.github/workflows/ios.yml`) et publie la dernière version
ici : [WebTrad.ipa](../../releases/latest/download/WebTrad.ipa). Elle n’est pas signée : on la signe à l’installation
avec un identifiant Apple gratuit.

1. Sur un PC Windows, installez [Sideloadly](https://sideloadly.io) (et iTunes / iCloud **hors Microsoft Store**,
   comme indiqué sur leur site).
2. Branchez l’iPhone, ouvrez Sideloadly, glissez `WebTrad.ipa`, saisissez votre identifiant Apple, *Start*.
3. Sur l’iPhone : *Réglages → Confidentialité et sécurité → Mode développeur* (activer, redémarrer), puis
   *Réglages → Général → VPN et gestion de l’appareil* → faire confiance à votre identifiant.

**Mises à jour sans ordinateur.** Une fois installée, l’appli télécharge seule les nouvelles versions publiées
sur GitHub et les prend au démarrage suivant (ou en arrière-plan, hors traduction). Le journal l’indique
(« Nouvelle version … téléchargée », puis « Version … installée »). Seules les versions qui changent la partie
native (Swift) demandent de repasser par Sideloadly ; le journal le signale aussi.

Limite d’Apple pour un identifiant gratuit : l’appli doit être réinstallée **tous les 7 jours** (Sideloadly peut le
faire automatiquement en Wi-Fi quand le PC est allumé ; [SideStore](https://sidestore.io) le fait depuis l’iPhone seul, sans ordinateur après la première installation). La bibliothèque est conservée
lors d’une réinstallation par-dessus.

Pour compiler soi-même : `npm run ios:sync` puis ouvrir `ios/App/App.xcodeproj` dans Xcode (Mac).

## Lecture en série

- **Reprise** : la bibliothèque propose de reprendre le chapitre en cours, à l’endroit exact où vous l’avez laissé
  (même au milieu d’une longue page de webtoon), et indique ce qui est lu.
- **Chapitre suivant** : en fin de chapitre, WebTrad propose le chapitre suivant de la même série s’il est déjà dans
  la bibliothèque (« Série – Chapitre 12 » → « Chapitre 13 », d’après les titres). Pour un chapitre importé par lien,
  il propose sinon d’**importer le suivant** : le lien « Suivant » de la page d’origine est mémorisé à l’import (à
  défaut, le numéro de chapitre de l’adresse est incrémenté).
- **Traduction qui ne s’arrête pas** : l’écran reste allumé pendant le traitement, et un traitement interrompu
  (onglet fermé, téléphone verrouillé, navigateur tué en arrière-plan) reprend tout seul à la réouverture, sans
  relire les pages déjà faites. Une page qui fait planter l’appareil deux fois de suite est mise de côté pour ne pas
  bloquer le reste.

## Lecture à voix haute

Le bouton haut-parleur du lecteur lit le chapitre bulle par bulle, avec une **voix par personnage** :

- En lisant une page, l’IA dit aussi **qui parle** (son nom quand l’histoire le donne, sinon une description qui
  reste la même d’une page à l’autre, « homme masqué ») et **s’il s’agit d’un homme ou d’une femme**, sans requête
  de plus. Elle reçoit la liste des personnages déjà rencontrés dans la série, pour garder les mêmes noms.
- Chaque personnage reçoit une voix de l’appareil de son genre, la moins utilisée ; quand deux personnages
  partagent une voix, ils ont une hauteur différente. Les narrations ont une voix posée à part. Les voix sont
  gardées d’un chapitre à l’autre de la série.
- Le ton suit le texte : un cri est dit plus vite et plus haut, une pensée plus doucement, des points de suspension
  plus lentement.
- La page suit la voix, et la bulle lue est entourée de la couleur de son personnage.
- Les chapitres traduits avant cette fonction : l’IA repère les personnages une fois par page au moment de la
  lecture (les textes sont numérotés sur l’image envoyée), puis c’est gardé.
- « Voix des personnages » permet de changer la voix, la hauteur ou le genre d’un personnage, et de l’écouter.

Sur iPhone, des voix plus naturelles se téléchargent dans Réglages › Accessibilité › Contenu énoncé › Voix.

### Comme un animé : voix ElevenLabs, bruitages et ambiance

Dans *Réglages › Lecture à voix haute*, choisissez **ElevenLabs** et collez votre clé (le compte gratuit, 10 000
crédits par mois, suffit pour 2 à 4 chapitres) :

- **Mise en scène par l’IA** : avant de lire une page, votre IA de traduction (celle des Réglages, sans crédit
  ElevenLabs) dit qui parle, **comment** chaque réplique est jouée (colère, chuchotement, rire, peur, sarcasme…), les
  **bruitages** des actions dessinées (coups, pas, portes, téléphone, explosion…) et l’**ambiance** de la scène
  (pluie, ville, forêt, foule…). C’est fait une fois par page et gardé (`src/lib/direction.ts`).
- **Une voix ElevenLabs par personnage**, jouée avec ces émotions (modèles Eleven v4/v3). Elle est choisie
  automatiquement parmi les voix du compte (genre, âge, description donnée par l’IA), et se change dans
  *Voix des personnages* : **Mes voix**, la **bibliothèque** ElevenLabs, ou **Créer** une voix à partir d’une
  description (« young man, arrogant, deep voice, anime dub »), à écouter avant de la garder. Une voix clonée sur
  elevenlabs.io (où l’on confirme avoir les droits sur la voix) apparaît dans *Mes voix*.
- **Bruitages et ambiance** tirés d’un catalogue fixe (`src/lib/sfx.ts`) : chaque son n’est créé qu’**une fois**
  puis réutilisé dans tous les chapitres ; l’ambiance tourne en boucle sous les voix, baisse quand on parle et
  change avec la scène (`src/lib/stage.ts`, Web Audio).
- **Crédits ménagés** : tout ce qui est créé est gardé sur l’appareil (relire ne coûte rien, `src/lib/clips.ts`) ;
  aucun nouveau son sous la « réserve pour les voix » ; quand les crédits sont épuisés, les voix de l’appareil
  prennent le relais sans interrompre la lecture.

**Voix NVIDIA gratuites (Magpie TTS)** : *Réglages › Lecture à voix haute › NVIDIA Magpie* lit avec la clé NVIDIA
gratuite (celle du moteur IA est reprise) : 10 voix françaises, chacune avec des variantes jouées (colère, tristesse,
peur, joie, calme…) choisies d’après le ton trouvé par la mise en scène (`src/lib/magpie.ts`). En mode ElevenLabs,
**Économiser les crédits** garde ElevenLabs pour les 4 personnages principaux et donne les voix NVIDIA aux autres et
à la narration ; quand les crédits ElevenLabs sont épuisés, NVIDIA lit tout. La chaîne est donc
ElevenLabs → NVIDIA → voix de l’appareil, sans jamais couper la lecture. Les bruitages et l’ambiance restent faits par
ElevenLabs (clé facultative en mode NVIDIA).

Sur le site web, ElevenLabs et NVIDIA peuvent refuser les appels venant d’un navigateur ; l’application iPhone passe
par le réseau de l’iPhone.

## Utilisation

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # tests unitaires (vitest)
npm run build      # site statique dans dist/
```

## Mise en ligne gratuite

Le résultat de `npm run build` est un simple site statique : il peut être hébergé gratuitement sur GitHub Pages,
Cloudflare Pages, Netlify, Vercel…

**GitHub Pages** (déjà configuré) : dans *Settings → Pages* du dépôt, choisir *Source : GitHub Actions*. Chaque
push sur `main` (ou sur la branche par défaut du dépôt) lance les tests, construit et publie le site (`.github/workflows/deploy.yml`).

## Import par lien

Collez simplement l’adresse d’un chapitre (ou d’images). Les navigateurs interdisent à une page de lire le contenu
d’un autre site sans son accord (CORS) ; WebTrad essaie donc, dans l’ordre :

1. l’accès direct (sites qui l’autorisent) ;
2. votre propre proxy, s’il est configuré (*Réglages → Proxy CORS*) ;
3. des relais publics gratuits : [r.jina.ai](https://jina.ai/reader) pour la page (il exécute aussi le JavaScript,
   donc les images chargées dynamiquement sont trouvées) et [wsrv.nl](https://wsrv.nl) pour les images, puis
   allorigins / codetabs en dernier recours.

Les images du chapitre sont repérées automatiquement (elles partagent le même dossier ; logos, pubs et images
minuscules sont écartés) et le titre est déduit de la page.

**Lire tel quel** : le bouton *Sans traduire* (à côté de *Lire*), ou la case *Ne pas traduire* de l’import, ouvre
le chapitre tel qu’il est, sans OCR ni traduction (chapitre déjà en français, ou à lire en VO). Le lecteur propose
*Traduire* si l’on change d’avis ; le chapitre suivant s’importe de la même façon.

L’adresse `…/#/new?url=<adresse du chapitre>` ouvre directement l’import sur ce lien (c’est ce qu’utilise le bouton
« Importer le chapitre suivant »).

**Sites protégés (Cloudflare…)** : certains sites refusent tout lecteur automatique, relais compris. WebTrad le
détecte et le dit clairement. Il propose alors le favori **« WebTrad »** (onglet *Liens* → *Site protégé ?*) : vous
ouvrez le chapitre normalement dans votre navigateur, touchez le favori, et il envoie à WebTrad les adresses des
images de la page affichée (images chargées en différé comprises), son titre et le lien du chapitre suivant. Rien
n’est contourné : le favori lit seulement la page que vous regardez. Les images sont ensuite téléchargées comme
d’habitude ; si le site les protège aussi, il reste l’import de fichiers. Sur iPhone, l’appli installée sur l’écran
d’accueil a sa propre bibliothèque : le favori copie aussi la liste des images, à coller dans *Nouveau → Liens*.

Limites : les sites qui exigent une connexion ne peuvent pas être lus, et
les hébergeurs d’images qui exigent une page d’origine (Naver…) nécessitent votre propre proxy. Le plus simple est
alors de déployer gratuitement `tools/cors-proxy-worker.js` sur Cloudflare Workers et d’indiquer :

```
https://<votre-worker>.workers.dev/?url={url}&referer={referer}
```

## Moteurs IA gratuits (facultatif)

Dans *Réglages → Moteur de traduction → IA*, choisissez un fournisseur compatible OpenAI :

- **Google Gemini** – clé gratuite sur [aistudio.google.com/apikey](https://aistudio.google.com/apikey), lit aussi les
  images (mode OCR par IA) ;
- **NVIDIA** – clé gratuite (« nvapi-… ») sur [build.nvidia.com](https://build.nvidia.com/settings/api-keys), avec
  des modèles qui lisent les images (mode OCR par IA, onomatopées comprises) ; « Lister les modèles » montre ceux de
  votre compte. Dans l’application iPhone, les appels passent par le réseau de l’iPhone ; sur le site web, NVIDIA
  peut refuser les appels venant d’un navigateur (CORS) ;
  Quand NVIDIA ne lit plus les images (panne, modèle retiré), l’appli essaie d’elle-même les autres modèles gratuits
  du compte ; si aucun ne répond, l’appareil lit les textes et l’IA les traduit. Les pages lues ainsi peuvent être
  relues plus tard : menu ⋯ › « Relire avec l’IA ».
- **OpenRouter** – clé gratuite sur [openrouter.ai](https://openrouter.ai/keys) ; « Lister les modèles » ne montre que
  les modèles gratuits, ceux qui lisent les images servant à l’OCR par IA ;
- **Groq** ;

« Trouver les modèles qui marchent » essaie chaque modèle qui lit les images sur une petite image et les classe du
plus rapide au plus lent ;
- **Ollama** / **LM Studio** en local (100 % hors ligne ; lancer Ollama avec `OLLAMA_ORIGINS=*`).

La clé est enregistrée uniquement dans votre navigateur et n’est envoyée qu’au fournisseur choisi.

## Confidentialité

- Aucun serveur WebTrad : images, chapitres et réglages restent dans le navigateur (IndexedDB / localStorage).
  WebTrad demande au navigateur un stockage **persistant** pour que la bibliothèque ne soit pas effacée quand
  l’appareil manque de place (*Réglages → Stockage* indique si c’est accordé ; installer l’appli sur l’écran
  d’accueil aide).
- Import par lien : si le site bloque l’accès direct, l’adresse de la page et des images passe par les relais publics
  ci-dessus.
- Seul le **texte** des bulles est envoyé au service de traduction choisi (aucun envoi avec le traducteur intégré de
  Chrome ou un modèle local). En mode « OCR par IA », l’image de la page est envoyée au fournisseur IA.

## Limites connues

- La qualité de l’OCR local est très bonne sur les webtoons/manhwa (texte horizontal net), correcte sur les mangas ;
  les onomatopées dessinées à la main ne sont généralement pas lues. Sur les pages étroites (720 px), les bulles
  sont lues agrandies et les bulles « pensée » à bord flou sur fond clair sont reconnues ; un mot d’une seule lettre
  isolé (« I… ») reste souvent manqué : ajoutez une zone à la main ou utilisez le mode « OCR par IA ».
- L’OCR local lit mal le texte peu contrasté sur le décor, très incliné (au-delà d’environ 15°) ou déformé : il
  reste alors tel quel. Le mode « OCR par IA » en trouve davantage ; une zone peut aussi être ajoutée à la main.
- Le point d’accès Google Traduction utilisé est public mais non officiel ; en cas de limitation, WebTrad bascule sur
  MyMemory.

Respectez les droits des auteurs : traduisez pour votre usage personnel et soutenez les publications officielles.

## Structure

```
src/
  lib/imageproc.ts     détection des bulles, couleur de fond, zone de texte
  lib/ocr.ts           orchestration Tesseract (bulles, passe éparse, vertical)
  lib/text.ts          regroupement des lignes OCR en bulles, nettoyage
  lib/translate/       Google, MyMemory, traducteur intégré Chrome, IA (OpenAI-compatible)
  lib/layout.ts        mise en page de la traduction (HTML et canvas)
  lib/colour.ts        séries lues en couleur, pages coloriées pendant la lecture
  lib/pipeline.ts      file de traitement des chapitres, reprise après interruption
  lib/keepalive.ts     écran maintenu allumé et verrou entre onglets pendant un traitement
  lib/importers.ts     fichiers, zip/cbz, liens, lien du chapitre suivant
  lib/series.ts        séries et numéros de chapitre d’après les titres
  lib/progress.ts      position et progression de lecture
  lib/exporter.ts      rendu et export .cbz
  components/          interface React (bibliothèque, import, lecteur, éditeur, réglages)
tools/cors-proxy-worker.js   proxy CORS gratuit (Cloudflare Workers)
tools/letternet/     apprentissage du réseau qui repère les lettres
tools/colour/        apprentissage du réseau qui met en couleur
tools/faces/         polices des traductions, réduites à leurs lettres latines, et leur image pour les comparer
```

## Crédits

Le réseau qui repère les lettres (`src/assets/eye.bin`) a appris sur des textes posés par nos soins sur les pages de
[Pepper&Carrot](https://www.peppercarrot.com), de David Revoy, licence
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), avec des polices de
[Google Fonts](https://fonts.google.com) (licence OFL). Aucune image de ces pages n’est dans l’application.

Le réseau qui met en couleur (`src/assets/tint.bin`) a appris sur des pages dessinées pour lui par
[FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (licence Apache 2.0), à partir des premières
couches de [RepVGG-A0](https://huggingface.co/timm/repvgg_a0.rvgg_in1k) (licence MIT). Aucun vrai manga n’a servi.

Les traductions sont écrites avec des polices de [Google Fonts](https://github.com/google/fonts), réduites à leurs
lettres latines : Comic Neue, Shantell Sans, Grandstander, Baloo 2, Roboto, Lora, Cinzel, Courier Prime, Patrick Hand,
Caveat, Kalam, Knewave, Bangers, Londrina Solid, Passion One et Anton, sous licence
[OFL 1.1](https://openfontlicense.org), et Permanent Marker, sous licence
[Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0).

Licence MIT.

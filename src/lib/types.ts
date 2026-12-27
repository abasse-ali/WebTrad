import type { SIZES } from './facesizes';
export type ChapterStatus = 'new' | 'processing' | 'done' | 'error' | 'partial';
export type PageStatus = 'pending' | 'ocr' | 'translating' | 'done' | 'error';

export interface Chapter {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** Source language code, or 'auto' until it has been detected. */
  sourceLang: string;
  /** The source language was detected automatically. */
  autoSource?: boolean;
  targetLang: string;
  pageIds: string[];
  /** Width and height of each page, in the order of `pageIds` (w, h, w, h…): the chapter is laid out before its pages are read. */
  sizes?: number[];
  /** Small JPEG data URL used by the library grid. */
  cover?: string;
  /** Artwork of the manga (from the site, or chosen by the reader), shown instead of `cover`. */
  seriesCover?: string;
  /** `seriesCover` was chosen by the reader: never replaced automatically. */
  coverChosen?: boolean;
  /** Address the chapter was imported from, when it came from a link. */
  origin?: string;
  /** Address of the following chapter, when the source page links to it. */
  nextUrl?: string;
  /** When a search found that following chapter (fresh.ts): it is new. */
  nextFoundAt?: number;
  /** Page counters, refreshed while the chapter is processed. */
  stats?: { done: number; errors: number; total: number };
  /** How it is laid out: a vertical webtoon, a manga read right to left, a comic read left to right. */
  layout?: ComicLayout;
  /** Read as it is: imported without OCR nor translation (the pages are shown as they came). */
  raw?: boolean;
  /** Read as it is because it is already in the target language (found when it was processed). */
  sameLanguage?: boolean;
  /** Downloaded ahead ("download the rest"): translated when it is first opened. */
  deferred?: boolean;
  /** Pages of the website that could not be downloaded (their place in its list, from 1): asked for again (complete.ts). */
  missing?: { n: number; url: string }[];
  /** When its pages were last compared with the ones of the website (complete.ts). */
  checkedAt?: number;
  /** Its pages are in black and white: they can be coloured (colour.ts). */
  grey?: boolean;
}

export type ComicLayout = 'webtoon' | 'manga' | 'comic';

/** The faces the app letters with (see tools/faces). */
export type FaceId = keyof typeof SIZES;

/** What the lettering of a text looks like, measured on the page (see style.ts). */
export interface Lettering {
  /** The face whose letters are the closest to its own. */
  face?: FaceId;
  /** Height of its capitals (page pixels). */
  cap?: number;
  /** Width and ink of its words, against those of Comic Neue in bold with capitals of the same height. */
  wide?: number;
  ink?: number;
  /** What is left between two words, in heights of its capitals. */
  space?: number;
  /** From one line to the next, in heights of its capitals. */
  lead?: number;
  /** How many lines it has. */
  rows?: number;
  /** The colours its letters go from and to, from their top to their foot. */
  fade?: [string, string];
  /** A second outline around the first one: how far from the letters it goes, in heights of a capital. */
  rim?: { color: string; width: number };
  /** The shadow they cast: how far, in heights of a capital. */
  shade?: { x: number; y: number; color: string };
}

export interface Bubble {
  id: string;
  /** Text box in original image pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Room available for the translation (inside the speech bubble). */
  area?: { x: number; y: number; w: number; h: number };
  original: string;
  translation: string;
  /** Mean OCR confidence 0–100 (absent for manual / AI boxes). */
  confidence?: number;
  /** Height of the original lettering in px, used to size the translation. */
  fontSize?: number;
  /** Text orientation of the source, used for re-OCR. */
  vertical?: boolean;
  /** Erase colour (auto-detected when undefined). */
  fill?: string;
  /** Background behind the text is not flat: draw an outline around letters. */
  outline?: boolean;
  /** Text colour (auto: black or white depending on fill). */
  color?: string;
  /** Tilt of the original lettering in degrees, clockwise. */
  rotation?: number;
  /** Slant of italic or handwritten lettering: how far letters lean right per unit of height. */
  slant?: number;
  /** Lettering on the artwork with plain paper around: its translation may take more room. */
  roomy?: boolean;
  /** In a bubble of a page lettered in capitals: its translation is too, however short its original. */
  caps?: boolean;
  /** Colour of the outline around the letters, when the original has one of its own. */
  outlineColor?: string;
  /** Thickness of that outline, as a share of the size of the letters. */
  outlineWidth?: number;
  /** That outline is a glow (the windows of a game): how far it fades around the letters, as a share of their size. */
  glow?: number;
  /** Lettering on the artwork: the room free around it (page pixels), that a longer translation may take. */
  room?: { x: number; y: number; w: number; h: number };
  /** The translation moved by hand: how far from where it would be lettered (page pixels). The original stays erased where it is. */
  offset?: { x: number; y: number };
  /**
   * The inside of the bubble, row by row (page pixels, margin taken off):
   * rows from `y`, every `step` pixels, each `[left, right]` in `x`. The
   * translation is wrapped line by line to the width the bubble has at the
   * height of each line, so it never runs over the rim of a round or spiky
   * bubble.
   */
  shape?: {
    y: number;
    step: number;
    x: number[];
    /** Margin taken off the rim (page pixels): the rim itself is this much further out. */
    inset?: number;
    /** Colour of the bubble's outline, for drawing it a little bigger when the translation needs room. */
    rim?: string;
    /** The whole bubble (not one lobe of two bubbles drawn joined): it may be drawn bigger. */
    whole?: boolean;
    /**
     * The bubble's body, its tail left out: left and right of its inside
     * (page pixels) from `bodyY` down, rows `step` apart. Drawn bigger
     * around the text's centre when a long translation needs room.
     */
    body?: number[];
    bodyY?: number;
  };
  /** What the original lettering looks like: the translation is lettered the same. */
  lettering?: Lettering;
  /** Alignment of the original lines (centred when undefined). */
  align?: 'left' | 'right';
  /** Artwork repaired under the lettering (data URL) and the rectangle it covers. */
  patch?: string;
  patchBox?: { x: number; y: number; w: number; h: number };
  /** Multiplier applied to the auto-fitted font size. */
  fontScale?: number;
  /** When true the original text is left untouched on the page. */
  hidden?: boolean;
  /**
   * Text of a chapter read as it is (already in the reader's language, or
   * imported without translating): said aloud, never lettered over the
   * drawing, which already shows it.
   */
  asDrawn?: boolean;
  /** Set when the user typed the translation by hand. */
  edited?: boolean;
  /**
   * Bubble cut by the page break: the same text is lettered on both pages
   * ("next": its top part here, the rest on the next page; "prev": the end
   * of a bubble that starts on the previous page). Its area runs past the
   * page edge and is clipped there.
   */
  seam?: 'next' | 'prev';
  /** Who says it (from the AI), for reading aloud with that character's voice. */
  speaker?: string;
  /** The reader said who says it: no AI changes it. */
  told?: boolean;
  gender?: 'male' | 'female';
  kind?: 'dialogue' | 'thought' | 'narration' | 'sign';
  /**
   * The other characters saying it at the same time: a bubble with several
   * tails, one pointing at each. Said with all their voices at once.
   */
  chorus?: string[];
}

/** A sound heard while reading aloud, played just before the text `before` ("" = after the page's last text). */
export interface SoundCue {
  before: string;
  /** Id in the sound catalog (sfx.ts). */
  sound: string;
}

/**
 * How a page is played when read aloud with expressive voices, found once by
 * the AI (direction.ts): the delivery of each text, the sounds of the
 * actions, the background ambience.
 */
export interface PageDirection {
  /** Version of the direction (asked again when it changes). */
  v: number;
  /** Delivery of each text, by bubble id: its tone ("[angry] [shouting]"), and how strong it is (1 to 3). */
  lines: Record<string, { tags?: string; force?: number }>;
  sounds: SoundCue[];
  /** Background ambience id (sfx.ts), "none" for silence, undefined to keep the previous one. */
  ambience?: string;
  /** The AI could not answer for every text: when, how many times, why (the page is asked again). */
  missed?: { at: number; tries: number; error: string };
  /** Told from the texts alone while the AI read no image: asked again once it does. */
  blind?: boolean;
  /** What happens there, in a sentence of the AI: told to it with the next page. */
  scene?: string;
  /** A long page being told part by part: only the lines found so far are in it (never kept). */
  partial?: boolean;
}

export interface Page {
  id: string;
  chapterId: string;
  index: number;
  /** Name of the image file; downloaded from a website, its place in the list of that page comes first ("007-…"). */
  name: string;
  /** Address the image was downloaded from. */
  src?: string;
  width: number;
  height: number;
  blob: Blob;
  status: PageStatus;
  error?: string;
  /** Times the app died while this page was being processed (crash-loop guard). */
  stalled?: number;
  /** Incremented on every change (cheap equality check for the UI). */
  rev?: number;
  bubbles: Bubble[];
  /** 'device': read on the device though the AI was to read it (its provider read no image that day): worth reading again. */
  readBy?: 'device';
  /** Reading aloud with expressive voices: delivery, sounds and ambience of the page. */
  direction?: PageDirection;
  /**
   * A chapter read as it is: the texts of the page were read on the device
   * for reading aloud, the way numbered TEXT_V (pipeline.ts); `true` in
   * pages read the first way (each image alone).
   */
  textRead?: boolean | number;
  /**
   * A page in black and white: the layer that colours it (a small JPEG,
   * tint.ts); none: it has its own colours. `v`: what made it; `of`: which
   * letters were off its drawing (colour.ts), none when not said; `luck`,
   * `palette`: those of its series when it was made.
   */
  tint?: { v: number; layer?: string; of?: number; luck?: number; palette?: string };
  /** In the reader only: not read yet, its size alone is known (opening.ts). */
  hollow?: boolean;
}

/**
 * The pages before and after a page: sites cut a webtoon into images
 * anywhere, a bubble or the one who says it can be on the next one.
 */
export interface Around {
  prev?: Page;
  next?: Page;
  /** Reading aloud: the pages before, the nearest last, for who said what. */
  earlier?: Page[];
  /** Reading aloud: the pages after, as far as their texts are read. */
  later?: Page[];
  /** Someone waits to hear it: a few lines first. */
  soon?: boolean;
  /** The text it is read from. */
  from?: string;
  /** Told as soon as a part of the page is known, and of each page told with it. */
  onPart?: (page: Page) => void;
}

export type ProviderId = 'auto' | 'chrome' | 'google' | 'mymemory' | 'llm';
export type OcrEngine = 'tesseract' | 'vision';
/** `auto`: each text in the face the closest to its original's. */
export type FontId = 'auto' | 'comic' | 'sans' | 'serif';
export type ThemeId = 'auto' | 'light' | 'dark';
/** `original`: capitals when the source lettering is in capitals. */
export type LetterCase = 'original' | 'upper' | 'normal';
export type ReaderMode = 'translated' | 'original' | 'compare';
/** Voices of reading aloud: the device's own, NVIDIA's (free), or ElevenLabs' expressive ones. */
/** 'mix': each character a natural voice of ElevenLabs, NVIDIA or the device (mix.ts). */
export type VoiceEngine = 'device' | 'nvidia' | 'eleven' | 'mix';

export interface ElevenSettings {
  apiKey: string;
  /** Text-to-speech model; empty: the most expressive one of the account. */
  model: string;
  /** Sounds of the actions drawn (impacts, steps, doors…). */
  sfx: boolean;
  /** Background ambience of the scenes (rain, city, forest…). */
  ambience: boolean;
  voiceVolume: number;
  sfxVolume: number;
  ambienceVolume: number;
  /** Credits kept for the voices: no new sound is made below this. */
  reserve: number;
  /** Credits saved: ElevenLabs for the main characters only, NVIDIA's voices for the others and the narration. */
  mixNvidia: boolean;
}

export interface LlmSettings {
  preset: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /**
   * Model that proofreads the translations (text only). Empty: the
   * provider's recommended model, stronger in French than a small vision
   * model chosen for speed.
   */
  proofModel?: string;
  /**
   * What was set for each provider (key, model, address), remembered when
   * switching to another one: going back to NVIDIA or OpenRouter restores
   * its own key instead of asking for it again. Kept on the device only.
   */
  saved?: Record<string, { apiKey: string; model: string; baseUrl: string; proofModel?: string }>;
  /**
   * The provider whose free quota of the day ran out (another saved one took
   * over), and when it is taken back: its quota is back by then.
   */
  resume?: { preset: string; at: number };
}

export interface Settings {
  /** Settings schema version (used for one-off migrations). */
  v?: number;
  uiLang: 'fr' | 'en';
  theme: ThemeId;
  sourceLang: string;
  targetLang: string;
  provider: ProviderId;
  ocrEngine: OcrEngine;
  myMemoryEmail: string;
  llm: LlmSettings;
  minConfidence: number;
  font: FontId;
  letterCase: LetterCase;
  /** Pages in black and white are shown in colour, in the series where nothing else was chosen (colour.ts). */
  colour?: boolean;
  /** The palette they are shown in, where none was chosen (tintpalettes.ts). */
  palette?: string;
  corsProxy: string;
  /** Maximum size of an exported .cbz in megabytes (0 = no limit). */
  exportMaxMB: number;
  /** iPhone app: keep translating when the app leaves the screen or the phone is locked. */
  background: boolean;
  /** iPhone app: the volume buttons turn the pages in the reader. */
  volumeButtons?: boolean;
  /** AI reading: passages twice as tall, half the requests (see passageScale). */
  longPassages?: boolean;
  /** How far one press of a volume button scrolls. */
  volumeStep?: 'short' | 'medium' | 'long';
  /** Automatic scrolling in the reader: speed level (1 = slowest). */
  scrollSpeed: number;
  /** Reading aloud: speed of the voices (1 = normal). */
  voiceRate: number;
  /** Reading aloud: device voices, NVIDIA or ElevenLabs. */
  voiceEngine: VoiceEngine;
  /** Reading aloud goes on with the next chapter by itself. */
  voiceChain?: boolean;
  /** Characters sharing a voice are each a little higher or lower (tone.ts); false: all alike. */
  voiceTones?: boolean;
  eleven: ElevenSettings;
  /** NVIDIA key for the voices; empty: the one of the AI settings. */
  ttsNvidiaKey?: string;
  /** Google Cloud's voices (google.ts): the key, and the voices of the hero, the women and the men. */
  google?: { apiKey: string; hero?: string; women?: string; men?: string };
}

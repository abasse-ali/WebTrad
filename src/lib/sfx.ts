/**
 * The sounds of reading aloud "like an anime": a fixed catalog, so that each
 * sound is made once by ElevenLabs and then reused in every chapter (the
 * free plan has few credits). The AI picks ids from these lists (direction.ts).
 */

export interface SoundDef {
  /** What ElevenLabs is asked to make. */
  prompt: string;
  /** Seconds. */
  duration: number;
  /** Relative loudness (1 = normal). */
  gain?: number;
  /** Version of the prompt: a sound kept from an older prompt is made again. */
  v?: number;
}

/** Sounds of actions, played once. */
export const SOUNDS: Record<string, SoundDef> = {
  punch: { prompt: 'Anime fight punch impact, heavy hit to the body', duration: 1 },
  kick: { prompt: 'Powerful kick impact with a short whoosh, anime fight', duration: 1 },
  slap: { prompt: 'Sharp slap on the face', duration: 0.7 },
  sword_clash: { prompt: 'Two swords clashing, bright metallic ring', duration: 1.5 },
  sword_slash: { prompt: 'Fast sword slash cutting the air', duration: 1 },
  blade_draw: { prompt: 'Sword drawn from its sheath, metallic slide', duration: 1.2 },
  gunshot: { prompt: 'Single gunshot with a short echo', duration: 1.2, gain: 0.8 },
  explosion: { prompt: 'Big explosion with debris, cinematic', duration: 3, gain: 0.8 },
  energy_blast: { prompt: 'Anime energy beam blast, powerful and bright', duration: 2 },
  magic: { prompt: 'Magic spell being cast, shimmering sparkles, fantasy', duration: 2 },
  power_up: { prompt: 'Anime power up, aura charging, rising energy hum', duration: 2.5 },
  whoosh: { prompt: 'Very fast movement whoosh, anime dash', duration: 0.8 },
  teleport: { prompt: 'Quick teleport zip, sudden appearance', duration: 0.8 },
  body_fall: { prompt: 'A body falling to the ground, heavy thud', duration: 1.2 },
  crash: { prompt: 'Someone crashing into a wall, debris falling', duration: 2 },
  glass_break: { prompt: 'Glass shattering', duration: 1.5, gain: 0.8 },
  footsteps: { prompt: 'Footsteps walking on a hard floor', duration: 2.5, gain: 0.7 },
  running: { prompt: 'Running footsteps, fast', duration: 2, gain: 0.8 },
  door_open: { prompt: 'Door opening with a soft creak', duration: 1.5 },
  door_slam: { prompt: 'Door slammed shut', duration: 1 },
  knock: { prompt: 'Three knocks on a wooden door', duration: 1.5 },
  phone_ring: { prompt: 'Smartphone ringtone, short', duration: 2, gain: 0.7 },
  phone_vibrate: { prompt: 'Phone vibrating on a table', duration: 1.5 },
  notification: { prompt: 'Phone message notification chime', duration: 0.8, gain: 0.7 },
  car: { prompt: 'A car driving by', duration: 2.5, gain: 0.7 },
  car_brake: { prompt: 'Car brakes screeching', duration: 2, gain: 0.8 },
  heartbeat: { prompt: 'Tense heartbeat, slow deep thumping', duration: 2.5 },
  shock: { prompt: 'Anime dramatic shock sting, orchestral hit', duration: 1.5, gain: 0.8 },
  comedic: { prompt: 'Comedic anime boing', duration: 1 },
  sparkle: { prompt: 'Anime sparkle shine', duration: 1, gain: 0.7 },
  pop: { prompt: 'Cute anime pop, embarrassed blush', duration: 0.8, gain: 0.7 },
  bell: { prompt: 'School bell ringing', duration: 3, gain: 0.6 },
  thunder: { prompt: 'Loud thunder crack', duration: 3, gain: 0.8 },
  splash: { prompt: 'Water splash', duration: 1.5 },
  fire: { prompt: 'Fire bursting into flames, whoosh', duration: 1.5 },
  electric: { prompt: 'Electric zap, crackling', duration: 1.2 },
  paper: { prompt: 'Paper rustling, a page turned', duration: 1.2, gain: 0.8 },
  clothes: { prompt: 'Clothes rustling, fabric movement', duration: 1, gain: 0.8 },
  grab: { prompt: 'Quickly grabbing someone by the arm, cloth grab', duration: 0.7 },
  drink: { prompt: 'Drinking a gulp, then setting a glass down', duration: 1.5 },
  eat: { prompt: 'Eating, a crunchy bite', duration: 1.2 },
  typing: { prompt: 'Typing on a keyboard', duration: 2, gain: 0.7 },
  camera: { prompt: 'Camera shutter click', duration: 0.6, gain: 0.8 },
  stomach: { prompt: 'Stomach growling, comedic', duration: 1.5 },
  wind_gust: { prompt: 'A sudden gust of wind', duration: 2 },
  crowd_cheer: { prompt: 'Crowd cheering', duration: 3, gain: 0.7 },
  crowd_gasp: { prompt: 'A crowd gasping and murmuring in surprise', duration: 2.5, gain: 0.7 },
  applause: { prompt: 'Applause', duration: 3, gain: 0.7 },
  wings: { prompt: 'Bird wings flapping', duration: 1.5 },
  roar: { prompt: 'Monster roar, deep and loud', duration: 2.5, gain: 0.8 },
  dog: { prompt: 'A dog barking twice', duration: 1.5 },
  cat: { prompt: 'A cat meowing', duration: 1 },
};

/** Background ambiences, played in a loop under the voices. */
export const AMBIENCES: Record<string, SoundDef> = {
  rain: { prompt: 'Steady rain falling, calm ambience', duration: 15 },
  storm: { prompt: 'Heavy rain with distant thunder, ambience', duration: 15 },
  city_day: { prompt: 'City street in daytime, distant traffic and people, ambience', duration: 15 },
  city_night: { prompt: 'Quiet city at night, distant cars, ambience', duration: 15 },
  school: { prompt: 'School hallway, students chatting in the distance, ambience', duration: 15 },
  classroom: { prompt: 'Quiet classroom, pencils, faint murmurs, ambience', duration: 15 },
  office: { prompt: 'Office ambience, keyboards, air conditioning hum', duration: 15 },
  cafe: { prompt: 'Cafe ambience, soft chatter, cups clinking', duration: 15 },
  restaurant: { prompt: 'Busy restaurant ambience', duration: 15 },
  home: { prompt: 'Quiet home interior, a clock ticking softly, ambience', duration: 15 },
  night_room: { prompt: 'Bedroom at night, faint crickets outside, ambience', duration: 15 },
  forest: { prompt: 'Forest in daytime, birds and leaves, ambience', duration: 15 },
  night_forest: { prompt: 'Forest at night, crickets and owls, ambience', duration: 15 },
  wind: { prompt: 'Howling wind ambience', duration: 15 },
  beach: { prompt: 'Ocean waves on a beach, seagulls, ambience', duration: 15 },
  river: { prompt: 'Flowing river stream, ambience', duration: 15 },
  crowd: { prompt: 'Large crowd in a busy street, ambience', duration: 15 },
  market: { prompt: 'Busy market with vendors, ambience', duration: 15 },
  hospital: { prompt: 'Hospital corridor, monitors beeping softly, ambience', duration: 15 },
  car_inside: { prompt: 'Inside a moving car, engine hum, ambience', duration: 15 },
  train: { prompt: 'Inside a train, rhythmic rail sounds, ambience', duration: 15 },
  // Fights: music, not noise (made once, then kept like the others).
  battle: {
    prompt: 'Epic anime fight background music, fast pounding taiko drums, driving staccato strings and brass, intense and heroic, instrumental, no vocals, seamless loop',
    duration: 30,
    gain: 0.85,
    v: 2,
  },
  dungeon: { prompt: 'Dark dungeon, dripping water, eerie echo, ambience', duration: 15 },
  campfire: { prompt: 'Campfire crackling at night, ambience', duration: 15 },
  snow: { prompt: 'Snowstorm wind, ambience', duration: 15 },
  festival: { prompt: 'Festival far away, music and crowd, ambience', duration: 15 },
  palace: { prompt: 'Grand hall, echoing quiet footsteps, ambience', duration: 15 },
  suspense: { prompt: 'Tense low drone, suspense, ambience', duration: 15, gain: 0.8 },
};

/** Other names the AI may use for a sound. */
const ALIASES: Record<string, string> = {
  hit: 'punch',
  impact: 'punch',
  punches: 'punch',
  strike: 'punch',
  blow: 'punch',
  slash: 'sword_slash',
  cut: 'sword_slash',
  sword: 'sword_clash',
  clash: 'sword_clash',
  gun: 'gunshot',
  shot: 'gunshot',
  boom: 'explosion',
  blast: 'explosion',
  beam: 'energy_blast',
  spell: 'magic',
  aura: 'power_up',
  dash: 'whoosh',
  swoosh: 'whoosh',
  swish: 'whoosh',
  fall: 'body_fall',
  thud: 'body_fall',
  steps: 'footsteps',
  step: 'footsteps',
  walk: 'footsteps',
  walking: 'footsteps',
  run: 'running',
  door: 'door_open',
  slam: 'door_slam',
  knocking: 'knock',
  phone: 'phone_ring',
  ring: 'phone_ring',
  vibration: 'phone_vibrate',
  message: 'notification',
  heart: 'heartbeat',
  surprise: 'shock',
  dramatic: 'shock',
  funny: 'comedic',
  shine: 'sparkle',
  blush: 'pop',
  water: 'splash',
  flame: 'fire',
  zap: 'electric',
  lightning: 'thunder',
  keyboard: 'typing',
  photo: 'camera',
  growl: 'stomach',
  cheer: 'crowd_cheer',
  gasp: 'crowd_gasp',
  clap: 'applause',
  bird: 'wings',
  monster: 'roar',
  bark: 'dog',
  meow: 'cat',
  // Ambiences.
  rainy: 'rain',
  thunderstorm: 'storm',
  city_at_night: 'city_night',
  night_city: 'city_night',
  night_street: 'city_night',
  city: 'city_day',
  street: 'city_day',
  night: 'night_room',
  bedroom: 'night_room',
  house: 'home',
  room: 'home',
  woods: 'forest',
  sea: 'beach',
  ocean: 'beach',
  stream: 'river',
  shop: 'market',
  car_interior: 'car_inside',
  subway: 'train',
  war: 'battle',
  fight: 'battle',
  fighting: 'battle',
  combat: 'battle',
  duel: 'battle',
  brawl: 'battle',
  skirmish: 'battle',
  cave: 'dungeon',
  fire_camp: 'campfire',
  castle: 'palace',
  tension: 'suspense',
  tense: 'suspense',
};

function normal(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function resolve(name: unknown, list: Record<string, SoundDef>): string | undefined {
  if (typeof name !== 'string') return undefined;
  const n = normal(name);
  if (!n) return undefined;
  const tries = [n, n.replace(/s$/, ''), `${n}s`, ALIASES[n], ALIASES[n.replace(/s$/, '')], ...n.split('_').map((w) => ALIASES[w] ?? w)];
  return tries.find((t): t is string => typeof t === 'string' && t in list);
}

/** The ambience of fights: combat music. */
export const FIGHT = 'battle';

/** Sounds that only a fight makes: two of them on a page make it a fight. */
const FIGHT_SOUNDS = new Set(['punch', 'kick', 'sword_clash', 'sword_slash', 'gunshot', 'explosion', 'energy_blast']);

/** Pages without a fight after which the combat music stops when the page has no other ambience. */
export const FIGHT_LINGER = 1;

/** Where a sound of the catalog is kept (a new version of its prompt is kept apart). */
export function clipKey(kind: 'sfx' | 'ambience', id: string): string {
  const v = (kind === 'sfx' ? SOUNDS : AMBIENCES)[id]?.v;
  return v ? `${kind}:${id}:v${v}` : `${kind}:${id}`;
}

/** The ambience of a page: combat music when the AI says so or when blows are heard, else the AI's. */
export function pageAmbience(d: { ambience?: string; sounds?: { sound: string }[] } | undefined): string | undefined {
  if (!d) return undefined;
  if (d.ambience === FIGHT) return FIGHT;
  if ((d.sounds ?? []).filter((c) => FIGHT_SOUNDS.has(c.sound)).length >= 2) return FIGHT;
  return d.ambience;
}

/**
 * The ambience to play for a page, given the one playing and the pages read
 * since the last fight: a fight does not stop on a page that says nothing of
 * its background (a pause in the blows), only on one with another ambience,
 * or after FIGHT_LINGER such pages. undefined: what plays goes on.
 */
export function nextAmbience(playing: string | null, wanted: string | undefined, calm: number): { id: string | undefined; calm: number } {
  if (wanted === FIGHT) return { id: FIGHT, calm: 0 };
  if (playing === FIGHT && (wanted === undefined || wanted === 'none')) {
    return calm < FIGHT_LINGER ? { id: undefined, calm: calm + 1 } : { id: 'none', calm: 0 };
  }
  return { id: wanted, calm: 0 };
}

/**
 * What should be playing once these pages have been read, one after the
 * other: reading that starts in the middle of a chapter (or again after a
 * pause) takes the fight's music up where it was.
 */
export function sceneAfter(pages: ({ ambience?: string; sounds?: { sound: string }[] } | undefined)[]): { id: string | null; calm: number } {
  let id: string | null = null;
  let calm = 0;
  for (const d of pages) {
    const next = nextAmbience(id, pageAmbience(d), calm);
    calm = next.calm;
    if (next.id !== undefined) id = next.id === 'none' ? null : next.id;
  }
  return { id, calm };
}

/** The catalog id of a sound named by the AI, or undefined when it is not one of ours. */
export function soundId(name: unknown): string | undefined {
  return resolve(name, SOUNDS);
}

/** The catalog id of an ambience named by the AI; "none" for silence; undefined when unknown. */
export function ambienceId(name: unknown): string | undefined {
  if (typeof name === 'string' && /^(none|silence|quiet|no|null)$/i.test(name.trim())) return 'none';
  return resolve(name, AMBIENCES);
}

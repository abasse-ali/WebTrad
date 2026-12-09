import { describe, expect, it } from 'vitest';
import { AMBIENCES, FIGHT, FIGHT_LINGER, ambienceId, clipKey, nextAmbience, pageAmbience } from '../src/lib/sfx';

describe('combat music', () => {
  it('is music, kept apart from the old battle noise', () => {
    expect(AMBIENCES[FIGHT].prompt).toMatch(/music/i);
    expect(clipKey('ambience', FIGHT)).not.toBe(`ambience:${FIGHT}`);
    expect(clipKey('ambience', 'rain')).toBe('ambience:rain');
    expect(clipKey('sfx', 'punch')).toBe('sfx:punch');
  });

  it('is what the AI means by a fight', () => {
    for (const name of ['fight', 'Combat', 'duel', 'fight music', 'battle_music', 'war']) expect(ambienceId(name)).toBe(FIGHT);
  });

  it('plays on a page where blows are heard', () => {
    const blows = [{ sound: 'punch' }, { sound: 'sword_clash' }];
    expect(pageAmbience({ ambience: 'dungeon', sounds: blows })).toBe(FIGHT);
    expect(pageAmbience({ ambience: 'dungeon', sounds: [{ sound: 'punch' }] })).toBe('dungeon');
    expect(pageAmbience({ ambience: 'home', sounds: [{ sound: 'footsteps' }, { sound: 'door_open' }] })).toBe('home');
    expect(pageAmbience({ sounds: blows })).toBe(FIGHT);
    expect(pageAmbience(undefined)).toBeUndefined();
  });

  it('goes on through a pause in the fight, stops with another scene', () => {
    let s = nextAmbience('rain', FIGHT, 0);
    expect(s).toEqual({ id: FIGHT, calm: 0 });
    // Pages that say nothing of their background: the music goes on, then stops.
    let calm = 0;
    for (let i = 0; i < FIGHT_LINGER; i++) {
      s = nextAmbience(FIGHT, 'none', calm);
      expect(s.id).toBeUndefined();
      calm = s.calm;
    }
    expect(nextAmbience(FIGHT, 'none', calm).id).toBe('none');
    // The fight again: counted from zero.
    expect(nextAmbience(FIGHT, FIGHT, calm)).toEqual({ id: FIGHT, calm: 0 });
    // Another place: the music stops at once.
    expect(nextAmbience(FIGHT, 'city_day', 0).id).toBe('city_day');
    // Outside a fight, nothing changes.
    expect(nextAmbience('rain', undefined, 0).id).toBeUndefined();
    expect(nextAmbience('rain', 'none', 0).id).toBe('none');
  });
});

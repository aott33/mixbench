import { describe, expect, it } from 'vitest';
import { cachedMatches, fitsLastSong, LAST_SONG_MAX_BYTES, lastSongIndex, lastSongKey } from '../../src/songs/lastsong';

describe('last song cache helpers', () => {
  it('keys carry the file index and nothing else', () => {
    expect(lastSongIndex(`http://localhost${lastSongKey(0)}`)).toBe(0);
    expect(lastSongIndex(`http://localhost${lastSongKey(23)}`)).toBe(23);
    expect(lastSongIndex('http://localhost/other')).toBe(-1);
    expect(lastSongIndex('http://localhost/__mixbench/last-song/x')).toBe(-1);
  });
  it('caps the song at 1.5 GB and refuses an empty list', () => {
    expect(fitsLastSong([])).toBe(false);
    expect(fitsLastSong([{ size: 100 }, { size: 200 }])).toBe(true);
    expect(fitsLastSong([{ size: LAST_SONG_MAX_BYTES }])).toBe(true);
    expect(fitsLastSong([{ size: LAST_SONG_MAX_BYTES }, { size: 1 }])).toBe(false);
    expect(fitsLastSong([{ size: 10 }], 5)).toBe(false);
  });
  it('matches wanted stems to cached names ignoring case', () => {
    expect(cachedMatches(['01_Kick.wav', 'Vox.wav'], ['01_kick.WAV', 'Bass.wav'])).toEqual(['01_Kick.wav']);
    expect(cachedMatches([], ['a'])).toEqual([]);
    expect(cachedMatches(['a'], [])).toEqual([]);
  });
});

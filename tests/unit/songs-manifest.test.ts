import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatDuration,
  isAudioUrl,
  isZipUrl,
  ManifestError,
  parseManifest,
  parseManifestText,
  resolveStemUrl,
  singleFilePack,
  songBytes,
  urlFileName,
} from '../../src/songs/manifest';

const URL_ = 'https://stems.example.org/packs/demo/pack.json';

function pack(over: Record<string, unknown> = {}, song: Record<string, unknown> = {}, stem: Record<string, unknown> = {}): unknown {
  return {
    app: 'mixbench',
    kind: 'songpack',
    version: 1,
    title: 'Demo pack',
    songs: [
      {
        id: 'song-1',
        title: 'Song One',
        artist: 'The Band',
        licence: 'CC BY 4.0',
        licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
        attribution: 'Song One by The Band, CC BY 4.0',
        stems: [{ file: 'song-1/01_Kick.opus', name: 'Kick', channel: 1, bytes: 1000, ...stem }, { file: 'song-1/02_Vox.opus', name: 'VOX 1', stereo: false, bytes: 2000 }],
        ...song,
      },
    ],
    ...over,
  };
}

describe('parseManifest', () => {
  it('accepts a valid pack and resolves relative stem URLs against the manifest', () => {
    const p = parseManifest(pack(), URL_);
    expect(p.title).toBe('Demo pack');
    expect(p.url).toBe(URL_);
    const s = p.songs[0]!;
    expect(s.packUrl).toBe(URL_);
    expect(s.stems[0]!.url).toBe('https://stems.example.org/packs/demo/song-1/01_Kick.opus');
    expect(s.stems[0]!.channel).toBe(1);
    expect(s.stems[1]!.stereo).toBe(false);
    expect(s.licenceUrl).toBe('https://creativecommons.org/licenses/by/4.0/');
  });

  it('keeps absolute stem URLs and resolves root-relative and dot paths', () => {
    expect(resolveStemUrl('https://cdn.example.net/a.opus', URL_)).toBe('https://cdn.example.net/a.opus');
    expect(resolveStemUrl('/files/a.opus', URL_)).toBe('https://stems.example.org/files/a.opus');
    expect(resolveStemUrl('../other/a.opus', URL_)).toBe('https://stems.example.org/packs/other/a.opus');
    expect(resolveStemUrl('a b.opus', URL_)).toBe('https://stems.example.org/packs/demo/a%20b.opus');
  });

  it('refuses non-http schemes for stems', () => {
    expect(() => resolveStemUrl('javascript:alert(1)', URL_)).toThrow(ManifestError);
    expect(() => resolveStemUrl('data:audio/wav;base64,AAAA', URL_)).toThrow(/http\(s\)/);
    expect(() => parseManifest(pack({}, {}, { file: 'blob:https://x/y' }), URL_)).toThrow(/songs\[0\]\.stems\[0\]\.file/);
  });

  it.each<[string, unknown, RegExp]>([
    ['not an object', [], /JSON object/],
    ['wrong app', pack({ app: 'other' }), /not a Mixbench song pack/],
    ['wrong kind', pack({ kind: 'preset' }), /not a Mixbench song pack/],
    ['unsupported version', pack({ version: 2 }), /version 2/],
    ['missing title', pack({ title: undefined }), /"title" is missing/],
    ['songs not a list', pack({ songs: {} }), /"songs" must be a list/],
    ['no songs', pack({ songs: [] }), /no songs/],
    ['song not an object', pack({ songs: [3] }), /songs\[0\]/],
    ['missing stem name', pack({}, {}, { name: undefined }), /"name" is missing \(at songs\[0\]\.stems\[0\]\.name\)/],
    ['empty stem name', pack({}, {}, { name: '  ' }), /"name" must not be empty/],
    ['stem not object', pack({}, { stems: ['x'] }), /each stem must be an object/],
    ['no stems', pack({}, { stems: [] }), /at least one stem/],
    ['channel too large', pack({}, {}, { channel: 49 }), /"channel" must be at most 48/],
    ['channel zero', pack({}, {}, { channel: 0 }), /"channel" must be at least 1/],
    ['channel fractional', pack({}, {}, { channel: 1.5 }), /whole number/],
    ['channel text', pack({}, {}, { channel: '1' }), /"channel" must be a number/],
    ['stereo text', pack({}, {}, { stereo: 'yes' }), /true or false/],
    ['negative bytes', pack({}, {}, { bytes: -1 }), /"bytes" must be at least 0/],
    ['bad id', pack({}, { id: 'song one!' }), /"id" may only use/],
    ['bad licence url', pack({}, { licenceUrl: 'ftp://x' }), /"licenceUrl" must be an http\(s\) link/],
    ['bad source url', pack({}, { sourceUrl: 'nope' }), /"sourceUrl" must be an http\(s\) link/],
    ['missing attribution', pack({}, { attribution: undefined }), /"attribution" is missing/],
    ['bpm out of range', pack({}, { bpm: 0 }), /"bpm" must be at least 1/],
    ['duration negative', pack({}, { durationSec: -3 }), /"durationSec" must be at least 0/],
  ])('rejects %s with a friendly message', (_label, json, re) => {
    expect(() => parseManifest(json, URL_)).toThrow(ManifestError);
    expect(() => parseManifest(json, URL_)).toThrow(re);
  });

  it('rejects duplicate song ids and duplicate channels', () => {
    const two = pack() as { songs: unknown[] };
    two.songs.push({ ...(two.songs[0] as object) });
    expect(() => parseManifest(two, URL_)).toThrow(/song id "song-1" is used twice/);
    const dup = pack({}, { stems: [{ file: 'a.wav', name: 'A', channel: 3 }, { file: 'b.wav', name: 'B', channel: 3 }] });
    expect(() => parseManifest(dup, URL_)).toThrow(/channel 3 is used twice \(stems 1 and 2\)/);
  });

  it('reports the JSON path in the error', () => {
    try {
      parseManifest(pack({}, {}, { name: undefined }), URL_);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ManifestError);
      expect((e as ManifestError).path).toBe('songs[0].stems[0].name');
    }
  });

  it('requires an http(s) manifest URL', () => {
    expect(() => parseManifest(pack(), 'file:///pack.json')).toThrow(/manifest URL/);
  });

  it('trims text fields and drops empty optional ones', () => {
    const p = parseManifest(pack({ title: '  Spaced  ' }, { key: '' }), URL_);
    expect(p.title).toBe('Spaced');
    expect(p.songs[0]!.key).toBeUndefined();
  });

  it('parseManifestText reports broken JSON', () => {
    expect(() => parseManifestText('{not json', URL_)).toThrow(/not valid JSON/);
    expect(parseManifestText(JSON.stringify(pack()), URL_).songs).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('songBytes sums or returns null when a size is unknown', () => {
    const p = parseManifest(pack(), URL_);
    expect(songBytes(p.songs[0]!)).toBe(3000);
    expect(songBytes(parseManifest(pack({}, {}, { bytes: undefined }), URL_).songs[0]!)).toBeNull();
  });

  it('formats bytes and durations', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2_500)).toBe('2.5 kB');
    expect(formatBytes(64_000)).toBe('64 kB');
    expect(formatBytes(1_234_567)).toBe('1.2 MB');
    expect(formatBytes(84_000_000)).toBe('84 MB');
    expect(formatBytes(1_500_000_000)).toBe('1.50 GB');
    expect(formatBytes(-1)).toBe('');
    expect(formatDuration(215)).toBe('3:35');
    expect(formatDuration(60)).toBe('1:00');
  });

  it('classifies links by extension', () => {
    expect(isAudioUrl('https://x.org/a/Kick.WAV?x=1')).toBe(true);
    expect(isAudioUrl('https://x.org/pack.json')).toBe(false);
    expect(isZipUrl('https://x.org/song.zip')).toBe(true);
    expect(urlFileName('https://x.org/a/01%20Kick.wav?q=1#f')).toBe('01 Kick.wav');
  });

  it('singleFilePack wraps one audio link as a one-stem song', () => {
    const p = singleFilePack('https://cdn.example.net/songs/Lead%20Vox.flac');
    expect(p.songs).toHaveLength(1);
    const s = p.songs[0]!;
    expect(s.title).toBe('Lead Vox');
    expect(s.stems[0]!.url).toBe('https://cdn.example.net/songs/Lead%20Vox.flac');
    expect(s.stems[0]!.name).toBe('Lead Vox');
    expect(s.licence).toBe('Unknown licence');
    expect(s.artist).toBe('cdn.example.net');
    expect(() => singleFilePack('ftp://x/y.wav')).toThrow(ManifestError);
  });
});

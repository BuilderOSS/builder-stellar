import { describe, expect, it } from 'vitest';

import { RELEASE_NOTES, releaseNotesBetween, releaseNotesText } from './release-notes';

describe('releaseNotesBetween', () => {
  it('lists every release a skipped upgrade brings, oldest first', () => {
    const versions = releaseNotesBetween('governor', '0.2.0', '0.6.1').map((entry) => entry.version);
    expect(versions).toEqual(['0.5.0', '0.6.0', '0.6.1']);
  });

  it('leaves out the running version and anything after the target', () => {
    expect(releaseNotesBetween('token', '0.6.0', '0.6.1').map((entry) => entry.version)).toEqual(['0.6.1']);
    expect(releaseNotesBetween('token', '0.4.0', '0.6.0').map((entry) => entry.version)).toEqual(['0.6.0']);
  });

  it('compares versions by number, not as text', () => {
    expect(releaseNotesBetween('auction', '0.10.0', '0.6.1')).toEqual([]);
  });

  it("falls back to the target's note when the running version is unknown", () => {
    expect(releaseNotesBetween('treasury', null, '0.6.1')).toEqual([
      { version: '0.6.1', note: RELEASE_NOTES.treasury!['0.6.1'] }
    ]);
  });
});

describe('releaseNotesText', () => {
  it('keeps a single note as it is and leads several with their versions', () => {
    expect(releaseNotesText('claims', '0.6.0', '0.6.1')).toBe(RELEASE_NOTES.claims!['0.6.1']);
    const text = releaseNotesText('claims', '0.4.0', '0.6.1');
    expect(text).toBe(`0.6.0: ${RELEASE_NOTES.claims!['0.6.0']}\n\n0.6.1: ${RELEASE_NOTES.claims!['0.6.1']}`);
  });

  it('is null when no release in the range has a note', () => {
    expect(releaseNotesText('metadata', '0.6.1', '0.6.1')).toBeNull();
  });
});

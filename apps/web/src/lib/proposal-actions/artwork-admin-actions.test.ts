import { describe, expect, it } from 'vitest';

import { SAFE_TEXT_MESSAGE } from '@/lib/contract-text';

import {
  addArtworkPropertiesHandler,
  type ArtworkPropertiesDraft,
  artworkSettingHandlers,
  updateDaoProfileHandler,
  validateArtworkProperties,
  validateArtworkSetting,
  validateDaoProfileDraft
} from './artwork-admin-actions';
import type { BuildContext } from './types';

const batch: ArtworkPropertiesDraft = {
  names: ['Head'],
  items: [{ name: 'One', property_id: 0, is_new_property: true }],
  ipfsGroup: { base_uri: 'ipfs://collection', extension: '.png' }
};
describe('metadata admin ABI handlers for lead registration', () => {
  it('uses current struct/vector arguments without encoding or invented caller fields', () => {
    expect(validateArtworkProperties(batch).valid).toBe(true);
    expect(
      addArtworkPropertiesHandler.buildCallVector(batch, { config: { metadataContractId: 'metadata' } } as BuildContext)
    ).toEqual({ target: 'metadata', function: 'add_properties', args: [batch.names, batch.items, batch.ipfsGroup] });
  });
  it('rejects empty and oversized calls, orphan new properties, and invalid references', () => {
    expect(validateArtworkProperties({ ...batch, items: [] }).valid).toBe(false);
    expect(validateArtworkProperties({ ...batch, items: Array(31).fill(batch.items[0]) }).valid).toBe(false);
    expect(validateArtworkProperties({ ...batch, names: ['Head', 'Body'] }).valid).toBe(false);
    expect(validateArtworkProperties({ ...batch, items: [{ ...batch.items[0], property_id: 16 }] }).valid).toBe(false);
    expect(
      validateArtworkProperties({ ...batch, ipfsGroup: { base_uri: 'javascript:bad', extension: '.svg' } }).valid
    ).toBe(false);
  });
  it('allows append-only calls with no new properties', () => {
    expect(
      validateArtworkProperties({
        ...batch,
        names: [],
        items: [{ ...batch.items[0], property_id: 4, is_new_property: false }]
      }).valid
    ).toBe(true);
  });
  it('refuses names and IPFS directories the contract would refuse', () => {
    for (const name of ['say "hi"', 'bidi\u202e', 'del\u007f', 'a'.repeat(65)]) {
      expect(validateArtworkProperties({ ...batch, names: [name] }).valid).toBe(false);
      expect(validateArtworkProperties({ ...batch, items: [{ ...batch.items[0], name }] }).valid).toBe(false);
    }
    expect(validateArtworkProperties({ ...batch, names: ['Caf\u00e9 \u{1f3a9}'] }).valid).toBe(true);
    expect(
      validateArtworkProperties({ ...batch, ipfsGroup: { base_uri: 'ipfs://bafy/\u202e', extension: '.png' } }).valid
    ).toBe(false);
    expect(
      validateArtworkProperties({ ...batch, ipfsGroup: { base_uri: `ipfs://${'a'.repeat(250)}`, extension: '.png' } })
        .valid
    ).toBe(false);
  });
  it('names the fix for a long or unsafe artwork directory before the format rule', () => {
    const long = validateArtworkProperties({
      ...batch,
      ipfsGroup: { base_uri: `ipfs://${'a'.repeat(250)}`, extension: '.png' }
    });
    expect(long).toEqual({ valid: false, message: expect.stringContaining('Use at most 256 bytes.') });
    const unsafe = validateArtworkProperties({
      ...batch,
      ipfsGroup: { base_uri: 'ipfs://bafy/"x', extension: '.png' }
    });
    expect(unsafe).toEqual({ valid: false, message: expect.stringContaining(SAFE_TEXT_MESSAGE) });
    const format = validateArtworkProperties({ ...batch, ipfsGroup: { base_uri: 'https://x', extension: '.png' } });
    expect(format).toEqual({
      valid: false,
      message: 'Use an ipfs:// artwork directory and .png, .jpg, .jpeg, or .webp extension.'
    });
  });
  it('restricts the renderer URL and maps it to the current ABI', () => {
    for (const value of ['javascript:alert(1)', 'ipfs://renderer', 'https://r.example/"q', 'https://r.example/\u202e'])
      expect(validateArtworkSetting(value, 'set-artwork-renderer').valid, value).toBe(false);
    expect(validateArtworkSetting('https://renderer.example', 'set-artwork-renderer').valid).toBe(true);
    expect(validateArtworkSetting('http://localhost:3000/api/render', 'set-artwork-renderer').valid).toBe(true);
    expect(
      artworkSettingHandlers.map(
        (handler) =>
          handler.buildCallVector({ value: 'https://example.test' }, {
            config: { metadataContractId: 'metadata' }
          } as BuildContext).function
      )
    ).toEqual(['update_renderer_base']);
  });
  it('replaces the whole profile at a named revision', () => {
    const profile = JSON.stringify({ description: 'Hi', links: [], image: 'ipfs://img' });
    expect(validateDaoProfileDraft({ expectedSeq: 3, profile }).valid).toBe(true);
    expect(validateDaoProfileDraft({ expectedSeq: -1, profile }).valid).toBe(false);
    expect(validateDaoProfileDraft({ expectedSeq: 3, profile: '' }).valid).toBe(false);
    expect(
      validateDaoProfileDraft({ expectedSeq: 3, profile: JSON.stringify({ description: 'x'.repeat(5000) }) }).valid
    ).toBe(false);
    expect(
      updateDaoProfileHandler.buildCallVector({ expectedSeq: 3, profile }, {
        config: { metadataContractId: 'metadata' }
      } as BuildContext)
    ).toEqual({ target: 'metadata', function: 'update_profile', args: [3, profile] });
  });
});

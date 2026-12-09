import { describe, expect, it } from 'vitest';
import { formatAddress, links, parseAddress } from '../src/address.js';

describe('addresses', () => {
  it.each([
    ['part:U6', { kind: 'part', id: 'U6' }],
    ['pad:U6/3', { kind: 'pad', id: 'U6/3' }],
    ['net:/VSYS', { kind: 'net', id: '/VSYS' }],
    ['track:5f1c-22', { kind: 'track', id: '5f1c-22' }],
    ['point:106.9,100@F.Cu', { kind: 'point', id: '106.9,100', layer: 'F.Cu' }],
    ['check:rails', { kind: 'check', id: 'rails' }],
    ['finding:rails/vsys-sag', { kind: 'finding', id: 'rails/vsys-sag' }],
    ['row:rails//VSYS', { kind: 'row', id: 'rails//VSYS' }],
    ['chart:magnet/0/closes', { kind: 'chart', id: 'magnet/0/closes' }],
    ['change:c7', { kind: 'change', id: 'c7' }],
    ['thread:t12', { kind: 'thread', id: 't12' }],
    ['message:t12/m3', { kind: 'message', id: 't12/m3' }],
    ['job:j3', { kind: 'job', id: 'j3' }],
    ['view:layout@B.Cu', { kind: 'view', id: 'layout', layer: 'B.Cu' }],
  ])('%s round-trips', (s, a) => {
    expect(parseAddress(s)).toEqual(a);
    expect(formatAddress(parseAddress(s)!)).toBe(s);
  });
  it.each(['nope', 'part:', 'point:a,b', 'bogus:U6', 'view:sideways', 'part:U6 extra'])('rejects %s', (s) => {
    expect(parseAddress(s)).toBeNull();
  });
  it('finds cl: links in text', () => {
    expect(links('see [U6](cl:part:U6) and [x](https://e) and [r](cl:net:/VSYS)')).toEqual(['part:U6', 'net:/VSYS']);
  });
});

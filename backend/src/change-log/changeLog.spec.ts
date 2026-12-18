import {
  canonicalJson,
  chainOf,
  entryJson,
  FIRST_PREVIOUS_CHAIN,
  firstBrokenLink,
} from './changeLog';

const begin = {
  seq: 1,
  format: 1,
  at: '2026-03-14T10:42:07.120Z',
  entity: 'snapshot',
  id: 'begin',
  data: { resendId: null },
};

describe('canonicalJson', () => {
  it('sorts keys at every level and leaves arrays in order', () => {
    expect(
      canonicalJson({ b: 1, a: { d: [3, { z: 1, y: null }], c: 'x' } }),
    ).toBe('{"a":{"c":"x","d":[3,{"y":null,"z":1}]},"b":1}');
  });

  it('gives the same text whatever order the keys came in', () => {
    const reordered = {
      data: { resendId: null },
      id: 'begin',
      entity: 'snapshot',
      at: '2026-03-14T10:42:07.120Z',
      format: 1,
      seq: 1,
    };
    expect(canonicalJson(reordered)).toBe(canonicalJson(begin));
  });

  it('escapes strings as JSON does', () => {
    expect(canonicalJson({ name: 'Zoë "Z" \n' })).toBe(
      '{"name":"Zoë \\"Z\\" \\n"}',
    );
  });
});

describe('chainOf', () => {
  it('hashes the previous chain, the seq and the hash of the entry', () => {
    // printf '%s' '<canonical JSON>' | shasum -a 256, then
    // printf '%s' '<64 zeros>:1:<that hash>' | shasum -a 256
    expect(chainOf(FIRST_PREVIOUS_CHAIN, begin)).toBe(
      '059c327962ec81303c339402d4da404d8745b27a98cde42ad9d563969b25cab7',
    );
  });

  it('changes with any field of the entry or the chain before it', () => {
    const chain = chainOf(FIRST_PREVIOUS_CHAIN, begin);
    expect(chainOf(FIRST_PREVIOUS_CHAIN, { ...begin, seq: 2 })).not.toBe(chain);
    expect(
      chainOf(FIRST_PREVIOUS_CHAIN, { ...begin, data: { resendId: 'x' } }),
    ).not.toBe(chain);
    expect(chainOf('1'.repeat(64), begin)).not.toBe(chain);
  });
});

describe('firstBrokenLink', () => {
  const row = (seq: number, entityId: string, previous: string) => {
    const fields = {
      seq: BigInt(seq),
      format: 1,
      at: new Date('2026-03-14T10:42:07.120Z'),
      entity: 'room',
      entityId,
      data: { name: entityId },
    };
    return { ...fields, chain: chainOf(previous, entryJson(fields)) };
  };

  it('finds the first entry whose chain does not follow', () => {
    const first = row(1, 'a', FIRST_PREVIOUS_CHAIN);
    const second = row(2, 'b', first.chain);
    const third = row(3, 'c', second.chain);
    expect(firstBrokenLink([first, second, third])).toBeNull();
    expect(
      firstBrokenLink([first, { ...second, data: { name: 'changed' } }, third]),
    ).toBe(2n);
    expect(firstBrokenLink([second, third], first.chain)).toBeNull();
  });
});

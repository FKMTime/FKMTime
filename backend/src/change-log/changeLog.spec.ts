import {
  canonicalJson,
  chainOf,
  entryJson,
  FIRST_PREVIOUS_CHAIN,
  firstBrokenLink,
  planEntries,
  PlannedEntry,
  visibleIn,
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

describe('visibleIn', () => {
  it('sees transactions that finished before the snapshot', () => {
    expect(visibleIn(99n, '100:105:101,103')).toBe(true);
    expect(visibleIn(102n, '100:105:101,103')).toBe(true);
  });

  it('does not see transactions running at the snapshot or after it', () => {
    expect(visibleIn(101n, '100:105:101,103')).toBe(false);
    expect(visibleIn(105n, '100:105:101,103')).toBe(false);
    expect(visibleIn(200n, '100:100:')).toBe(false);
  });
});

describe('planEntries', () => {
  const at = new Date('2026-03-14T10:42:07.120Z');
  const write = (entityId: string, name: string, xid: bigint) => ({
    entity: 'room',
    entityId,
    data: { name },
    at,
    xid,
    readAt: null,
    streamId: null,
  });
  const read = (entityId: string, name: string, readAt: string) => ({
    entity: 'room',
    entityId,
    data: { name },
    at,
    xid: null,
    readAt,
    streamId: null,
  });
  const names = (planned: PlannedEntry[]) =>
    planned.map(
      (entry) => `${entry.entityId}:${(entry.data as { name: string }).name}`,
    );

  it('keeps a snapshot entry that saw the last write', () => {
    const planned = planEntries(
      [write('a', 'new', 100n), read('a', 'new', '101:101:')],
      new Map(),
    );
    expect(names(planned)).toEqual(['a:new', 'a:new']);
  });

  it('repeats a write the snapshot entry was read before', () => {
    // The snapshot read room a while transaction 100 was still running, and
    // 100 was chained first
    const planned = planEntries(
      [write('a', 'new', 100n), read('a', 'old', '100:101:100')],
      new Map(),
    );
    expect(names(planned)).toEqual(['a:new', 'a:old', 'a:new']);
    expect(planned[2].xid).toBe(100n);
  });

  it('repeats a write chained in an earlier batch', () => {
    const written = new Map([
      ['room\u0000a', { data: { name: 'new' }, at, xid: 100n }],
    ]);
    const planned = planEntries([read('a', 'old', '100:101:100')], written);
    expect(names(planned)).toEqual(['a:old', 'a:new']);
  });

  it('leaves other records alone', () => {
    const planned = planEntries(
      [write('a', 'new', 100n), read('b', 'b', '100:101:100')],
      new Map(),
    );
    expect(names(planned)).toEqual(['a:new', 'b:b']);
  });
});

import { applyCompetitionBests, parseWcaRecords } from './wcaRecords';

// Invented record values, shaped like the WCA's GET /api/v0/records
const response = {
  world_records: { '333': { single: 401, average: 512 } },
  continental_records: { _Europe: { '333': { single: 455, average: 560 } } },
  national_records: {
    Poland: {
      '333': { single: 588, average: 701 },
      '444bf': { single: 15230 },
    },
    'Not A Country': { '333': { single: 1000 } },
  },
};

describe('parseWcaRecords (SPEC-017)', () => {
  it('stores world, continental and national records', () => {
    expect(parseWcaRecords(response)).toEqual(
      expect.arrayContaining([
        {
          eventId: '333',
          type: 'single',
          scope: 'world',
          regionId: 'world',
          value: 401,
        },
        {
          eventId: '333',
          type: 'average',
          scope: 'continent',
          regionId: '_Europe',
          value: 560,
        },
        {
          eventId: '444bf',
          type: 'single',
          scope: 'country',
          regionId: 'PL',
          value: 15230,
        },
      ]),
    );
  });

  it("keys national records by the ISO2 code people carry, not the WCA's country id", () => {
    const national = parseWcaRecords(response).filter(
      (record) => record.scope === 'country',
    );

    expect(new Set(national.map((record) => record.regionId))).toEqual(
      new Set(['PL']),
    );
  });

  it('skips a missing average and a country it does not know', () => {
    const records = parseWcaRecords(response);

    expect(records).toHaveLength(7);
    expect(
      records.some((r) => r.eventId === '444bf' && r.type === 'average'),
    ).toBe(false);
  });

  it('refuses a body that is not the records response', () => {
    expect(() => parseWcaRecords({ error: 'Not found' })).toThrow(
      'unexpected shape',
    );
  });
});

describe('applyCompetitionBests (SPEC-017)', () => {
  const stored = parseWcaRecords(response);
  const find = (
    records: ReturnType<typeof applyCompetitionBests>,
    scope: string,
    regionId: string,
  ) =>
    records.find(
      (r) =>
        r.eventId === '333' &&
        r.type === 'single' &&
        r.scope === scope &&
        r.regionId === regionId,
    );

  it('keeps the stored records when nothing here beat them', () => {
    const records = applyCompetitionBests(stored, [
      { eventId: '333', type: 'single', value: 900, countryIso2: 'PL' },
    ]);

    expect(find(records, 'country', 'PL')).toMatchObject({
      value: 588,
      setHere: false,
    });
  });

  it('counts a national record set earlier at this competition', () => {
    const records = applyCompetitionBests(stored, [
      { eventId: '333', type: 'single', value: 570, countryIso2: 'PL' },
    ]);

    expect(find(records, 'country', 'PL')).toMatchObject({
      value: 570,
      setHere: true,
    });
    expect(find(records, 'continent', '_Europe')).toMatchObject({
      value: 455,
      setHere: false,
    });
  });

  it('carries a better result up to the continental and world records', () => {
    const records = applyCompetitionBests(stored, [
      { eventId: '333', type: 'single', value: 390, countryIso2: 'PL' },
    ]);

    expect(find(records, 'continent', '_Europe')?.value).toBe(390);
    expect(find(records, 'world', 'world')?.value).toBe(390);
  });

  it('leaves a tie alone: an equal result is the stored record, not a new one', () => {
    const records = applyCompetitionBests(stored, [
      { eventId: '333', type: 'single', value: 588, countryIso2: 'PL' },
    ]);

    expect(find(records, 'country', 'PL')?.setHere).toBe(false);
  });

  it('ignores DNFs and the events whose values are not plain times', () => {
    const fmc = {
      eventId: '333fm',
      type: 'average',
      scope: 'world',
      regionId: 'world',
      value: 2500,
    } as const;
    const records = applyCompetitionBests(
      [...stored, fmc],
      [
        { eventId: '333', type: 'single', value: -1, countryIso2: 'PL' },
        { eventId: '333fm', type: 'average', value: 2400, countryIso2: 'PL' },
      ],
    );
    expect(records).toContainEqual({ ...fmc, setHere: false });

    expect(records.filter((r) => r.setHere)).toEqual([]);
  });

  it('tags nothing without the WCA records: a first result is not a world record', () => {
    expect(
      applyCompetitionBests(
        [],
        [{ eventId: '333', type: 'single', value: 1520, countryIso2: 'PL' }],
      ),
    ).toEqual([]);
  });

  it('makes no record at all in an event the WCA keeps none for', () => {
    const records = applyCompetitionBests(stored, [
      { eventId: 'fto', type: 'single', value: 3000, countryIso2: 'PL' },
    ]);

    expect(records.filter((r) => r.eventId === 'fto')).toEqual([]);
  });

  it("counts a country's first result in an event as its national record", () => {
    const records = applyCompetitionBests(stored, [
      { eventId: '333', type: 'single', value: 900, countryIso2: 'SE' },
    ]);

    expect(find(records, 'country', 'SE')).toMatchObject({
      value: 900,
      setHere: true,
    });
  });
});

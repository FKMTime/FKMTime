import { personalBestBefore } from './personalBest';

describe('personalBestBefore (SPEC-017)', () => {
  const wcaBests = [
    { eventId: '333', type: 'single', best: 912 },
    { eventId: '333', type: 'average', best: 1183 },
    { eventId: '222', type: 'single', best: 301 },
  ];

  it("takes the WCIF's personal bests for the event", () => {
    expect(personalBestBefore(wcaBests, '333', [])).toEqual({
      single: 912,
      average: 1183,
    });
  });

  it('has nothing to beat in an event the competitor never did', () => {
    expect(personalBestBefore(wcaBests, 'pyram', [])).toEqual({
      single: null,
      average: null,
    });
    expect(personalBestBefore(undefined, '333', [])).toEqual({
      single: null,
      average: null,
    });
  });

  it('lowers them by better results in earlier rounds here', () => {
    expect(
      personalBestBefore(wcaBests, '333', [
        { single: 897, average: 1204 },
        { single: 950, average: 1150 },
      ]),
    ).toEqual({ single: 897, average: 1150 });
  });

  it('counts an earlier round for an event without a WCA best', () => {
    expect(
      personalBestBefore(wcaBests, '222', [{ single: 455, average: 512 }]),
    ).toEqual({ single: 301, average: 512 });
  });

  it('never takes a DNF, a DNS or a missing average for a best', () => {
    expect(
      personalBestBefore([], '333', [
        { single: -1, average: -1 },
        { single: -2, average: null },
      ]),
    ).toEqual({ single: null, average: null });
  });

  it('reads `value` where a WCIF names the field that way', () => {
    expect(
      personalBestBefore(
        [{ eventId: '333', type: 'single', value: 1020 }],
        '333',
        [],
      ),
    ).toEqual({ single: 1020, average: null });
  });
});

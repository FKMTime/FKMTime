import { BadRequestException } from '@nestjs/common';

import { defaultProgram, parseProgram } from './program';

describe('parseProgram', () => {
  it('fills in the slides a rotation leaves out, switched off', () => {
    expect(
      parseProgram({
        kind: 'rotation',
        slides: [{ type: 'results', enabled: true, seconds: 30 }],
      }),
    ).toEqual({
      kind: 'rotation',
      slides: [
        { type: 'live', enabled: false, seconds: 15 },
        { type: 'results', enabled: true, seconds: 30 },
        { type: 'h2h', enabled: false, seconds: 15 },
        { type: 'nowNext', enabled: false, seconds: 15 },
        { type: 'volunteers', enabled: false, seconds: 15 },
        { type: 'schedule', enabled: false, seconds: 15 },
        { type: 'startingSoon', enabled: false, seconds: 15 },
      ],
    });
  });

  it('pins the new slides without a round', () => {
    for (const type of ['nowNext', 'volunteers', 'schedule', 'startingSoon']) {
      expect(
        parseProgram({ kind: 'pinned', slide: { type, roundId: '333-r1' } }),
      ).toEqual({ kind: 'pinned', slide: { type } });
    }
  });

  it("keeps today's slides on by default and the new ones off", () => {
    const program = defaultProgram();
    expect(program.kind === 'rotation' && program.slides).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'live', enabled: true }),
        expect.objectContaining({ type: 'schedule', enabled: false }),
      ]),
    );
  });

  it('refuses a rotation with nothing switched on', () => {
    expect(() =>
      parseProgram({
        kind: 'rotation',
        slides: [{ type: 'live', enabled: false, seconds: 15 }],
      }),
    ).toThrow('Switch on at least one slide');
  });

  it.each([4, 301, 7.5])('refuses a slide up for %s seconds', (seconds) => {
    expect(() =>
      parseProgram({
        kind: 'rotation',
        slides: [{ type: 'live', enabled: true, seconds }],
      }),
    ).toThrow(BadRequestException);
  });

  it('pins a round, and needs a round for results', () => {
    expect(
      parseProgram({
        kind: 'pinned',
        slide: { type: 'results', roundId: '333-r1', extra: 1 },
      }),
    ).toEqual({
      kind: 'pinned',
      slide: { type: 'results', roundId: '333-r1' },
    });
    expect(parseProgram({ kind: 'pinned', slide: { type: 'live' } })).toEqual({
      kind: 'pinned',
      slide: { type: 'live' },
    });
    expect(() =>
      parseProgram({ kind: 'pinned', slide: { type: 'results' } }),
    ).toThrow('Pick a round to pin');
  });

  it('keeps Top only on results slides alone', () => {
    expect(
      parseProgram({
        kind: 'rotation',
        slides: [
          { type: 'live', enabled: true, seconds: 15, topOnly: true },
          { type: 'results', enabled: true, seconds: 15, topOnly: true },
        ],
      }),
    ).toEqual({
      kind: 'rotation',
      slides: [
        { type: 'live', enabled: true, seconds: 15 },
        { type: 'results', enabled: true, seconds: 15, topOnly: true },
        { type: 'h2h', enabled: false, seconds: 15 },
        { type: 'nowNext', enabled: false, seconds: 15 },
        { type: 'volunteers', enabled: false, seconds: 15 },
        { type: 'schedule', enabled: false, seconds: 15 },
        { type: 'startingSoon', enabled: false, seconds: 15 },
      ],
    });
    expect(
      parseProgram({
        kind: 'pinned',
        slide: { type: 'results', roundId: '333-r1', topOnly: true },
      }),
    ).toEqual({
      kind: 'pinned',
      slide: { type: 'results', roundId: '333-r1', topOnly: true },
    });
    expect(
      parseProgram({
        kind: 'pinned',
        slide: { type: 'h2h', roundId: '333-r1', topOnly: true },
      }),
    ).toEqual({ kind: 'pinned', slide: { type: 'h2h', roundId: '333-r1' } });
  });

  it('trims a message and drops an empty subtitle', () => {
    expect(
      parseProgram({ kind: 'message', text: '  Lunch  ', subtitle: ' ' }),
    ).toEqual({ kind: 'message', text: 'Lunch', subtitle: null });
    expect(() =>
      parseProgram({ kind: 'message', text: 'x'.repeat(201) }),
    ).toThrow('at most 200');
  });

  it('refuses what a screen cannot show', () => {
    expect(() => parseProgram({ kind: 'video' })).toThrow(BadRequestException);
    expect(() => parseProgram(null)).toThrow(BadRequestException);
  });

  it('accepts the default program', () => {
    expect(parseProgram(defaultProgram())).toEqual(defaultProgram());
  });
});

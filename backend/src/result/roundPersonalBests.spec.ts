import { careerOf } from './roundPersonalBests';

describe('careerOf', () => {
  it('knows a newcomer has done nothing yet', () => {
    expect(careerOf(null, 4242, null)).toEqual({
      competitions: 0,
      podiums: 0,
      records: { national: 0, continental: 0, world: 0 },
    });
  });

  it("doesn't guess for someone not fetched yet or created on site", () => {
    expect(careerOf('2031QUEL01', 4242, null)).toBeNull();
    expect(careerOf(null, null, null)).toBeNull();
  });
});

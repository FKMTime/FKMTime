import { activityName } from './activityName';

describe('activityName', () => {
  it('names a round of an event the WCA helpers know', () => {
    expect(activityName('skewb-r1')).toBe('Skewb, Round 1');
  });

  it('names a group', () => {
    expect(activityName('333-r2-g3')).toBe('3x3x3 Cube, Round 2, Group 3');
  });

  it("names an official event the WCA helpers don't know yet", () => {
    expect(activityName('fto-r1-g2')).toBe(
      'Face Turning Octahedron, Round 1, Group 2',
    );
  });

  it('names an unofficial event', () => {
    expect(activityName('mirror-r1')).toBe('Mirror blocks, Round 1');
  });

  it('falls back to the code for something that is not an activity code', () => {
    expect(activityName('other-lunch')).toBe('other-lunch');
  });
});

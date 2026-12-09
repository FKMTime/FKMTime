import {
  CARD_ASSIGN_MIN_FIRMWARE,
  firmwareSupportsCardAssign,
} from './cardAssign';

describe('firmwareSupportsCardAssign', () => {
  it('starts at the release that ships card mode', () => {
    expect(firmwareSupportsCardAssign(CARD_ASSIGN_MIN_FIRMWARE)).toBe(true);
    expect(firmwareSupportsCardAssign('3.6.1')).toBe(true);
    expect(firmwareSupportsCardAssign('3.10.0')).toBe(true);
    expect(firmwareSupportsCardAssign('4.0.0')).toBe(true);
  });

  it('refuses older releases', () => {
    expect(firmwareSupportsCardAssign('3.5.7')).toBe(false);
    expect(firmwareSupportsCardAssign('3.4.99')).toBe(false);
    expect(firmwareSupportsCardAssign('2.9.0')).toBe(false);
  });

  it('reads release tags with a leading "v"', () => {
    expect(firmwareSupportsCardAssign('v3.5.7')).toBe(false);
    expect(firmwareSupportsCardAssign('v3.5.8')).toBe(true);
  });

  it('counts a dev build as having card mode', () => {
    expect(firmwareSupportsCardAssign('D3.5.7-a1b2c3d')).toBe(true);
    expect(firmwareSupportsCardAssign('a1b2c3d')).toBe(true);
    expect(firmwareSupportsCardAssign('3.5.8-dev')).toBe(true);
  });

  it('refuses a station that never said its version', () => {
    expect(firmwareSupportsCardAssign(null)).toBe(false);
    expect(firmwareSupportsCardAssign(undefined)).toBe(false);
    expect(firmwareSupportsCardAssign('')).toBe(false);
  });
});

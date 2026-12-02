import { isStationSoundEnabled } from './buzzer-volume';

const inRoom = (...currentGroupIds: string[]) => ({
  customRoundId: null,
  room: { currentGroupIds },
});

describe('isStationSoundEnabled', () => {
  it('beeps in a sighted round', () => {
    expect(isStationSoundEnabled(true, inRoom('333-r1-g1'))).toBe(true);
  });

  it.each(['333bf-r1-g1', '444bf-r1-g2', '555bf-r1-g1', '333mbf-r1-g1'])(
    'mutes the station in %s',
    (groupId) => {
      expect(isStationSoundEnabled(true, inRoom(groupId))).toBe(false);
    },
  );

  it('keeps beeping while the room also runs a sighted round', () => {
    expect(
      isStationSoundEnabled(true, inRoom('333bf-r1-g1', 'pyram-r1-g2')),
    ).toBe(true);
  });

  it('follows the round a station was pointed at, not its room', () => {
    const pointed = {
      customRoundId: '444bf-r1',
      room: { currentGroupIds: ['333-r1-g1'] },
    };
    expect(isStationSoundEnabled(true, pointed)).toBe(false);

    const pointedAway = {
      customRoundId: '333-r1',
      room: { currentGroupIds: ['333bf-r1-g1'] },
    };
    expect(isStationSoundEnabled(true, pointedAway)).toBe(true);
  });

  it('beeps while the room runs nothing', () => {
    expect(isStationSoundEnabled(true, inRoom())).toBe(true);
  });

  it('stays silent when sound is off for the competition', () => {
    expect(isStationSoundEnabled(false, inRoom('333-r1-g1'))).toBe(false);
  });
});

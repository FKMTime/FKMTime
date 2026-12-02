import { mutesStations } from '../events';
import { getStationRoundIds, StationForRounds } from './stationRounds';

// The range the V4 firmware accepts; it clamps anything outside it
export const BUZZER_VOLUME_MIN = 0;
export const BUZZER_VOLUME_MAX = 25;

/**
 * Whether a station beeps on a card scan: the competition's sound switch, but
 * off while every round the station runs is in an event that mutes stations
 * (blindfolded). A room running a blindfolded and a sighted round still beeps.
 */
export const isStationSoundEnabled = (
  soundEnabled: boolean,
  station: StationForRounds,
) => {
  const eventIds = getStationRoundIds(station).map((r) => r.split('-r')[0]);
  const muted = eventIds.length > 0 && eventIds.every(mutesStations);
  return soundEnabled && !muted;
};

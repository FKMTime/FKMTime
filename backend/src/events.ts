// Highest time penalty a station lets the judge give, in seconds. Events that
// the WCA Regulations cap lower (clock: +14) set their own maxPenalty.
export const DEFAULT_MAX_PENALTY = 16;

//Unofficial events supported by FKMTime are included here as well.
export const eventsData: {
  id: string;
  name: string;
  icon: string;
  shortName?: string;
  shortNameForDevice?: string;
  useInspection?: boolean;
  /** Stations beep on no card scan while running the event, e.g. blindfolded */
  muteStations?: boolean;
  maxPenalty?: number;
  isUnofficial?: boolean;
  usualScramblesCount?: number;
  usualExtraScramblesCount?: number;
}[] = [
  {
    id: '333',
    name: '3x3x3 Cube',
    shortName: '3x3',
    icon: 'event-333',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: '222',
    name: '2x2x2 Cube',
    shortName: '2x2',
    icon: 'event-222',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: '444',
    name: '4x4x4 Cube',
    shortName: '4x4',
    icon: 'event-444',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: '555',
    name: '5x5x5 Cube',
    shortName: '5x5',
    icon: 'event-555',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: '666',
    name: '6x6x6 Cube',
    shortName: '6x6',
    icon: 'event-666',
    useInspection: true,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 2,
  },
  {
    id: '777',
    name: '7x7x7 Cube',
    shortName: '7x7',
    icon: 'event-777',
    useInspection: true,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 2,
  },
  {
    id: '333bf',
    name: '3x3x3 Blindfolded',
    shortName: '3BLD',
    icon: 'event-333bf',
    useInspection: false,
    muteStations: true,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 2,
  },
  {
    id: '333fm',
    name: '3x3x3 Fewest Moves',
    shortName: '3x3 FM',
    icon: 'event-333fm',
    useInspection: false,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 0,
  },
  {
    id: '333oh',
    name: '3x3 One-Handed',
    shortName: '3x3 OH',
    icon: 'event-333oh',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'minx',
    name: 'Megaminx',
    icon: 'event-minx',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'pyram',
    name: 'Pyraminx',
    icon: 'event-pyram',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'clock',
    name: 'Clock',
    icon: 'event-clock',
    useInspection: true,
    maxPenalty: 14,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'skewb',
    name: 'Skewb',
    icon: 'event-skewb',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'sq1',
    name: 'Square-1',
    shortName: 'SQ-1',
    icon: 'event-sq1',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: '444bf',
    name: '4x4x4 Blindfolded',
    shortName: '4BLD',
    icon: 'event-444bf',
    useInspection: false,
    muteStations: true,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 2,
  },
  {
    id: '555bf',
    name: '5x5x5 Blindfolded',
    shortName: '5BLD',
    icon: 'event-555bf',
    useInspection: false,
    muteStations: true,
    usualScramblesCount: 3,
    usualExtraScramblesCount: 2,
  },
  {
    id: '333mbf',
    name: '3x3x3 Multi-Blind',
    shortName: 'MBLD',
    icon: 'event-333mbf',
    useInspection: false,
    muteStations: true,
  },
  {
    id: 'fto',
    name: 'Face Turning Octahedron',
    shortName: 'FTO',
    icon: 'unofficial-fto',
    useInspection: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
  {
    id: 'mirror',
    name: 'Mirror blocks',
    shortName: 'Mirror',
    icon: 'unofficial-333_mirror_blocks',
    useInspection: true,
    isUnofficial: true,
    usualScramblesCount: 5,
    usualExtraScramblesCount: 2,
  },
];

export const isUnofficialEvent = (eventId: string) => {
  return eventsData.find((event) => event.id === eventId)?.isUnofficial;
};

export const mutesStations = (eventId: string) =>
  eventsData.find((event) => event.id === eventId)?.muteStations ?? false;

export const getMaxPenalty = (eventId: string) => {
  return (
    eventsData.find((event) => event.id === eventId)?.maxPenalty ??
    DEFAULT_MAX_PENALTY
  );
};

export const getEventShortName = (eventId: string) => {
  const event = eventsData.find((e) => e.id === eventId);
  return event?.shortName || event?.name;
};

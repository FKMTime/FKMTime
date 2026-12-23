import { continentOfIso2, WCA_COUNTRIES } from 'src/wca/wcaCountries';

export type RecordType = 'single' | 'average';
export type RecordScope = 'world' | 'continent' | 'country';

/** One record as stored and as the live solving board reads it (SPEC-017) */
export interface StoredRecord {
  eventId: string;
  type: RecordType;
  scope: RecordScope;
  /** "world", a WCA continent id ("_Europe") or a country's ISO2 ("PL") */
  regionId: string;
  value: number;
}

type EventRecords = Record<
  string,
  Partial<Record<RecordType, number | null | undefined>>
>;

/** The body of the WCA's GET /api/v0/records */
export interface WcaRecordsResponse {
  world_records: EventRecords;
  continental_records: Record<string, EventRecords>;
  national_records: Record<string, EventRecords>;
}

export const WORLD = 'world';

const isRecordsResponse = (body: unknown): body is WcaRecordsResponse =>
  !!body &&
  typeof body === 'object' &&
  ['world_records', 'continental_records', 'national_records'].every(
    (key) =>
      typeof (body as Record<string, unknown>)[key] === 'object' &&
      (body as Record<string, unknown>)[key] !== null,
  );

const toRecords = (
  events: EventRecords,
  scope: RecordScope,
  regionId: string,
): StoredRecord[] =>
  Object.entries(events).flatMap(([eventId, types]) =>
    (['single', 'average'] as const).flatMap((type) => {
      const value = types?.[type];
      return typeof value === 'number' && value > 0
        ? [{ eventId, type, scope, regionId, value }]
        : [];
    }),
  );

/**
 * The WCA's records as rows: national records move from the WCA's country
 * ids ("Poland") to the ISO2 codes people carry ("PL"); a country the table
 * doesn't know yet is skipped rather than stored under a name nobody has
 */
export const parseWcaRecords = (body: unknown): StoredRecord[] => {
  if (!isRecordsResponse(body)) {
    throw new Error('The WCA records response has an unexpected shape');
  }
  return [
    ...toRecords(body.world_records, 'world', WORLD),
    ...Object.entries(body.continental_records).flatMap(
      ([continentId, events]) => toRecords(events, 'continent', continentId),
    ),
    ...Object.entries(body.national_records).flatMap(([countryId, events]) => {
      const country = WCA_COUNTRIES[countryId];
      return country ? toRecords(events, 'country', country.iso2) : [];
    }),
  ];
};

/** A competitor's result, enough to tell whether it beat a record */
export interface CompetitionBest {
  eventId: string;
  type: RecordType;
  value: number;
  countryIso2: string | null;
}

/**
 * Events whose encoded values aren't plain "lower is better" times this
 * comparison could get wrong: FMC averages are stored ×100 and multi-blind
 * packs points and time into one number. Their stored records still apply.
 */
const COMPARED_EVENTS_EXCLUDED = new Set(['333fm', '333mbf', '333mbo']);

/**
 * The records as they stand during the competition: the stored ones, beaten
 * where a competitor already entered a better single or average here, so a
 * second competitor only gets a tag by beating the new one (SPEC-017)
 */
export const applyCompetitionBests = (
  records: StoredRecord[],
  bests: CompetitionBest[],
): (StoredRecord & { setHere: boolean })[] => {
  const key = (r: Omit<StoredRecord, 'value'>) =>
    `${r.eventId}|${r.type}|${r.scope}|${r.regionId}`;
  const merged = new Map<string, StoredRecord & { setHere: boolean }>(
    records.map((record) => [key(record), { ...record, setHere: false }]),
  );
  // Without the WCA's records (never fetched, an offline venue) nothing
  // here is known to be a record; the first result would otherwise "be" one
  if (records.length === 0) return [];
  // Every event the WCA keeps records for has a world record; unofficial ones
  // have none, and there a country's first result is no record either
  const eventsWithRecords = new Set(
    records.filter((r) => r.scope === 'world').map((r) => r.eventId),
  );
  /**
   * Lowers a record a competitor beat. Only a national record may be new:
   * a first result in a country is one, but every event with records has a
   * world and continental one
   */
  const offer = (candidate: StoredRecord, mayBeNew: boolean) => {
    const current = merged.get(key(candidate));
    if (current ? candidate.value < current.value : mayBeNew) {
      merged.set(key(candidate), { ...candidate, setHere: true });
    }
  };
  for (const best of bests) {
    if (best.value <= 0 || COMPARED_EVENTS_EXCLUDED.has(best.eventId)) continue;
    if (!eventsWithRecords.has(best.eventId)) continue;
    const base = { eventId: best.eventId, type: best.type, value: best.value };
    offer({ ...base, scope: 'world', regionId: WORLD }, false);
    if (!best.countryIso2) continue;
    offer({ ...base, scope: 'country', regionId: best.countryIso2 }, true);
    const continentId = continentOfIso2(best.countryIso2);
    if (continentId)
      offer({ ...base, scope: 'continent', regionId: continentId }, false);
  }
  return [...merged.values()];
};

/**
 * A competitor's best single and average in one event, as WCA encodes them;
 * null where they have none yet
 */
export interface PersonalBest {
  single: number | null;
  average: number | null;
}

/**
 * A WCIF personal best. The WCIF names its value `best`; the wcif-helpers
 * and @wca/helpers types call it `value`, so both are read.
 */
export interface WcifPersonalBest {
  eventId: string;
  type: string;
  best?: number;
  value?: number;
}

const lowest = (values: (number | null | undefined)[]) => {
  const solved = values.filter((v): v is number => v != null && v > 0);
  return solved.length > 0 ? Math.min(...solved) : null;
};

/**
 * What a competitor has to beat for a personal record in a round (SPEC-017):
 * their WCA personal bests from the WCIF, lowered by their results in the
 * event's earlier rounds here, which the WCA doesn't count until the
 * competition's results are posted. DNFs and DNSs are never a best.
 */
export const personalBestBefore = (
  wcaBests: WcifPersonalBest[] | undefined,
  eventId: string,
  earlierRounds: { single: number; average: number | null }[],
): PersonalBest => {
  const fromWca = (type: 'single' | 'average') => {
    const best = (wcaBests ?? []).find(
      (pb) => pb.eventId === eventId && pb.type === type,
    );
    return best?.best ?? best?.value;
  };
  return {
    single: lowest([fromWca('single'), ...earlierRounds.map((r) => r.single)]),
    average: lowest([
      fromWca('average'),
      ...earlierRounds.map((r) => r.average),
    ]),
  };
};

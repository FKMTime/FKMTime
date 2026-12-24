/** An invented account the dummy WCA signs in with `code` */
export interface DummyWcaAccount {
  code: string;
  token: string;
  wcaId: string;
  wcaUserId: number;
  name: string;
}

/** The competition the dummy WCA generates, which the test seed loads */
export interface GeneratedCompetition {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  timezone: string;
  accounts: Record<
    'delegate' | 'organizer' | 'outsider' | 'admin',
    DummyWcaAccount
  >;
}

/** Ask the dummy WCA which competition and accounts it serves */
export const getGeneratedCompetition =
  async (): Promise<GeneratedCompetition> => {
    const response = await fetch(`${process.env.WCA_ORIGIN}/dummy/generated`);
    if (!response.ok) {
      throw new Error(`The dummy WCA answered ${response.status}`);
    }
    return response.json();
  };

export const deleteDummyCompetition = async (id: string) => {
  await fetch(`${process.env.WCA_ORIGIN}/dummy/competitions/${id}/delete`, {
    method: 'POST',
    redirect: 'manual',
  });
};

/** Another competition on the dummy WCA; delete it when done */
export const createDummyCompetition = async (name: string) => {
  const startDate = new Date().toISOString().slice(0, 10);
  const id = `${name.replace(/ /g, '')}${startDate.slice(0, 4)}`;
  await deleteDummyCompetition(id);
  const response = await fetch(`${process.env.WCA_ORIGIN}/dummy/competitions`, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({
      name,
      start_date: startDate,
      competitors: '12',
      rooms: '1',
      days: '1',
      event_333: '1',
    }),
  });
  if (response.status >= 400) {
    throw new Error(`The dummy WCA answered ${response.status}`);
  }
  const wcif = await fetch(
    `${process.env.WCA_ORIGIN}/api/v0/competitions/${id}/wcif/version/2`,
  );
  if (!wcif.ok) throw new Error(`The dummy WCA answered ${wcif.status}`);
  const { persons } = (await wcif.json()) as {
    persons: { registrantId: number | null }[];
  };
  return {
    id,
    registrantIds: persons.flatMap((person) => person.registrantId ?? []),
  };
};

import { readFileSync } from 'fs';
import { join } from 'path';

import {
  changeLogErrors,
  changeLogSchemaFiles,
} from '../test-utils/change-log-schema';
import type { ChangeAck } from './types';

const example = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, 'examples', name), 'utf8'));

describe('cloud contract', () => {
  it('has every schema the change log uses', () => {
    expect(changeLogSchemaFiles()).toEqual(
      [
        'ack',
        'batch',
        'competition',
        'device',
        'entry',
        'manual-incident',
        'noteworthy-incident',
        'person',
        'result',
        'room',
        'snapshot',
        'staff-activity',
        'warning',
      ].map((name) => `${name}.schema.json`),
    );
  });

  it('accepts the example batch and answer', () => {
    expect(changeLogErrors('batch.schema.json', example('batch.json'))).toEqual(
      [],
    );
    expect(changeLogErrors('ack.schema.json', example('ack.json'))).toEqual([]);
  });

  it('covers every entity in the example batch', () => {
    const entities = new Set(
      example('batch.json').entries.map(
        (entry: { entity: string }) => entry.entity,
      ),
    );
    expect([...entities].sort()).toEqual(
      [
        'competition',
        'device',
        'manualIncident',
        'noteworthyIncident',
        'person',
        'result',
        'room',
        'snapshot',
        'staffActivity',
        'warning',
      ].sort(),
    );
  });

  it('refuses an entry whose data does not match its entity', () => {
    const batch = example('batch.json');
    const room = batch.entries.find(
      (entry: { entity: string }) => entry.entity === 'room',
    );
    room.data = { name: 'Main room' };
    expect(changeLogErrors('batch.schema.json', batch)).not.toEqual([]);
  });

  it.each([
    'competitor',
    'staff-judge',
    'staff-runner',
    'staff-scrambler',
    'staff-delegate',
  ])('accepts a person assigned as %s', (assignmentCode) => {
    const person = example('batch.json').entries.find(
      (entry: { entity: string }) => entry.entity === 'person',
    );
    person.data.groups = [{ groupId: '333-r1-g1', assignmentCode }];
    expect(changeLogErrors('entry.schema.json', person)).toEqual([]);
  });

  it('refuses an unknown entity and a format it does not know', () => {
    const entry = example('batch.json').entries[1];
    expect(
      changeLogErrors('entry.schema.json', { ...entry, entity: 'user' }),
    ).not.toEqual([]);
    expect(
      changeLogErrors('entry.schema.json', { ...entry, format: 2 }),
    ).not.toEqual([]);
  });
});

describe('cloud contract types', () => {
  it('match the schemas', () => {
    const answer = {
      ack: 12,
      ackChain: null,
      resend: { id: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e' },
      rejected: [7],
    } satisfies ChangeAck;
    expect(changeLogErrors('ack.schema.json', answer)).toEqual([]);
  });
});

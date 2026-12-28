import { DbService } from 'src/db/db.service';

import { logChanges } from '../change-log/changeLog';
import { AttemptStatus, AttemptType } from '../generated/prisma/client';
import { AttemptEditLogService } from './attempt-edit-log.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));

describe('AttemptEditLogService', () => {
  const snapshot = {
    id: 'attempt-1',
    value: 1500,
    penalty: 0,
    status: AttemptStatus.STANDARD,
    type: AttemptType.STANDARD_ATTEMPT,
    attemptNumber: 1,
    replacedBy: null,
    judgeId: null,
    scramblerId: null,
    deviceId: null,
    comment: null,
  };

  let prisma: Record<string, any>;
  let service: AttemptEditLogService;

  beforeEach(() => {
    (logChanges as jest.Mock).mockClear();
    prisma = {
      attemptEditLog: { create: jest.fn() },
      attempt: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ resultId: 'result-1' }),
      },
    };
    prisma.$transaction = jest.fn().mockImplementation((work) => work(prisma));
    service = new AttemptEditLogService(prisma as unknown as DbService);
  });

  it("logs the attempt's result when it writes on its own", async () => {
    await service.log(snapshot, new Date(), 'user-1', 'Updated');

    expect(prisma.attemptEditLog.create).toHaveBeenCalled();
    expect(logChanges).toHaveBeenCalledWith(prisma, { result: ['result-1'] });
  });

  it("leaves the log to the caller's transaction", async () => {
    const create = jest.fn();
    await service.log(snapshot, new Date(), 'user-1', 'Updated', {
      db: { attemptEditLog: { create } } as never,
      afterCommit: jest.fn(),
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(prisma.attemptEditLog.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(logChanges).not.toHaveBeenCalled();
  });
});

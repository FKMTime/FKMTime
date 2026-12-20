import { Injectable } from '@nestjs/common';
import { DbService, runInTransaction, Tx } from 'src/db/db.service';

import { logChanges } from '../change-log/changeLog';
import { AttemptStatus, AttemptType } from '../generated/prisma/client';

export interface AttemptSnapshot {
  id: string;
  value: number;
  penalty: number | null;
  status: AttemptStatus;
  type: AttemptType;
  attemptNumber: number;
  replacedBy: number | null;
  judgeId: string | null;
  scramblerId: string | null;
  deviceId: string | null;
  comment: string | null;
}

@Injectable()
export class AttemptEditLogService {
  constructor(private readonly prisma: DbService) {}

  async log(
    snapshot: AttemptSnapshot,
    editedAt: Date,
    editedById: string | null,
    logComment: string,
    tx?: Tx,
  ) {
    // In a caller's transaction, the caller logs the attempt's result
    if (!tx) {
      return runInTransaction(this.prisma, async (own) => {
        await this.log(snapshot, editedAt, editedById, logComment, own);
        const { resultId } = await own.db.attempt.findUniqueOrThrow({
          where: { id: snapshot.id },
          select: { resultId: true },
        });
        await logChanges(own.db, { result: [resultId] });
      });
    }
    await tx.db.attemptEditLog.create({
      data: {
        attemptId: snapshot.id,
        editedAt,
        editedById: editedById ?? undefined,
        comment: logComment,
        value: snapshot.value,
        penalty: snapshot.penalty,
        status: snapshot.status,
        type: snapshot.type,
        attemptNumber: snapshot.attemptNumber,
        replacedBy: snapshot.replacedBy,
        judgeId: snapshot.judgeId ?? undefined,
        scramblerId: snapshot.scramblerId ?? undefined,
        deviceId: snapshot.deviceId ?? undefined,
        attemptComment: snapshot.comment,
      },
    });
  }

  async getLogForAttempt(attemptId: string) {
    return this.prisma.attemptEditLog.findMany({
      where: { attemptId },
      orderBy: { editedAt: 'asc' },
      include: {
        editedBy: { select: { id: true, fullName: true, avatarUrl: true } },
        judge: { select: { id: true, name: true } },
        scrambler: { select: { id: true, name: true } },
        device: { select: { id: true, name: true } },
      },
    });
  }
}

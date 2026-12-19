import { chainAll } from 'src/change-log/changeLog';
import { DbService } from 'src/db/db.service';

/**
 * The change log's table once every pending entry is chained, so a test
 * reads what a write logged without waiting for the chainer's next round
 */
export const chainedLog = async (db: DbService) => {
  await chainAll(db);
  return db.changeLogEntry;
};

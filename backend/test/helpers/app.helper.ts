import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ChangeLogService } from 'src/change-log/changeLog.service';
import { DbService } from 'src/db/db.service';

import { AppModule } from '../../src/app.module';
import { loginWithFKMTimeAccount } from './auth.helper';

export const createTestApp = async (): Promise<{
  app: INestApplication;
  db: DbService;
  adminToken: string;
}> => {
  const moduleFixture: TestingModule = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  await app.init();
  // Tests read the log, so they start once its first snapshot is written
  await app.get(ChangeLogService).started;

  const db = moduleFixture.get<DbService>(DbService);
  const { token } = await loginWithFKMTimeAccount(app, {
    username: 'admin',
    password: 'admin',
  });

  return { app, db, adminToken: token };
};

import { Test, TestingModule } from '@nestjs/testing';

import { DbService } from '../db/db.service';
import { WcaService } from '../wca/wca.service';
import { ContestsService } from './contests.service';

describe('ContestsService', () => {
  let service: ContestsService;
  const getAttemptsToEnterToWcaLive = jest.fn();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContestsService,
        {
          provide: DbService,
          useValue: {
            competition: {
              findFirstOrThrow: jest.fn(),
            },
          },
        },
        {
          provide: WcaService,
          useValue: {
            getAttemptsToEnterToWcaLive,
          },
        },
      ],
    }).compile();

    service = module.get<ContestsService>(ContestsService);
  });

  it('omits the registrant ID when sending a scorecard to CubingContests', async () => {
    const attempts = [{ result: 1234 }, { result: 1345 }];
    getAttemptsToEnterToWcaLive.mockReturnValue({
      competitionId: 'TestOpen2026',
      eventId: 'mirror',
      roundNumber: 1,
      results: [{ registrantId: 7, wcaId: 'WCA123', attempts }],
    });
    const post = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(null, { status: 201 }));
    try {
      await service.enterWholeScorecardToCubingContests({});
      expect(post).toHaveBeenCalledTimes(1);
      const [, options] = post.mock.calls[0];
      expect(JSON.parse(String(options?.body)).results).toEqual([
        { wcaId: 'WCA123', attempts },
      ]);
    } finally {
      post.mockRestore();
    }
  });

  describe('mapAttempts', () => {
    it('should map attempts correctly', () => {
      const attempts = [{ result: 1234 }, { result: 1345 }, { result: 1456 }];

      const mapped = service['mapAttempts'](attempts);

      expect(mapped).toEqual([
        { result: 1234 },
        { result: 1345 },
        { result: 1456 },
      ]);
    });
  });
});

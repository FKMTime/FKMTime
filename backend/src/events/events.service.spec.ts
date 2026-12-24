import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { logChanges } from '../change-log/changeLog';
import { SyncService } from '../competition/sync.service';
import { DbService } from '../db/db.service';
import { EventsService } from './events.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));

describe('EventsService', () => {
  let service: EventsService;
  let dbService: DbService;
  let syncService: SyncService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventsService,
        {
          provide: DbService,
          useValue: {
            $transaction: jest.fn(),
            unofficialEvent: {
              findMany: jest.fn(),
              findFirst: jest.fn(),
              create: jest.fn(),
              update: jest.fn(),
              delete: jest.fn(),
            },
            result: {
              findFirst: jest.fn(),
            },
            competition: {
              findFirst: jest.fn().mockResolvedValue({ wcaId: 'Example2026' }),
            },
          },
        },
        {
          provide: SyncService,
          useValue: {
            addUnofficialEventsToWcif: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<EventsService>(EventsService);
    dbService = module.get<DbService>(DbService);
    (dbService.$transaction as jest.Mock).mockImplementation((work) =>
      work(dbService),
    );
    (logChanges as jest.Mock).mockClear();
    syncService = module.get<SyncService>(SyncService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAllEvents', () => {
    it('should return all events', () => {
      const result = service.getAllEvents();
      expect(result).toBeDefined();
      expect(Array.isArray(result)).toBe(true);
    });
  });

  describe('getUnofficialEvents', () => {
    it('should return all unofficial events', async () => {
      const mockEvents = [
        { id: 'event1', eventId: 'mirror', wcif: {} },
        { id: 'event2', eventId: '444custom', wcif: {} },
      ];
      jest
        .spyOn(dbService.unofficialEvent, 'findMany')
        .mockResolvedValue(mockEvents as any);

      const result = await service.getUnofficialEvents();

      expect(result).toEqual(mockEvents);
      expect(dbService.unofficialEvent.findMany).toHaveBeenCalled();
    });
  });

  describe('createUnofficialEvent', () => {
    it('should create a new unofficial event', async () => {
      const eventData = {
        eventId: 'mirror',
        rounds: [{ id: 'round1', format: 'a' }],
      };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(null);
      jest
        .spyOn(dbService.unofficialEvent, 'create')
        .mockResolvedValue({} as any);
      jest.spyOn(syncService, 'addUnofficialEventsToWcif').mockResolvedValue();

      const result = await service.createUnofficialEvent(eventData);

      expect(result).toEqual({
        message: 'Unofficial event created successfully.',
      });
      expect(dbService.unofficialEvent.create).toHaveBeenCalledWith({
        data: {
          eventId: 'mirror',
          wcif: {
            id: 'mirror',
            rounds: eventData.rounds,
            extensions: [],
            qualification: null,
          },
        },
      });
      expect(syncService.addUnofficialEventsToWcif).toHaveBeenCalled();
      // The competition lists its unofficial events
      expect(logChanges).toHaveBeenCalledWith(dbService, {
        competition: ['Example2026'],
      });
    });

    it('refuses to add one before a competition is imported', async () => {
      jest.spyOn(dbService.competition, 'findFirst').mockResolvedValue(null);

      await expect(
        service.createUnofficialEvent({ eventId: 'mirror', rounds: [] }),
      ).rejects.toMatchObject({
        status: 409,
        message: 'Import the competition before adding unofficial events',
      });
      expect(dbService.unofficialEvent.create).not.toHaveBeenCalled();
    });

    it('should throw error if unofficial event already exists', async () => {
      const eventData = {
        eventId: 'mirror',
        rounds: [{ id: 'round1', format: 'a' }],
      };
      const existingEvent = { id: 'event1', eventId: 'mirror' };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(existingEvent as any);

      await expect(service.createUnofficialEvent(eventData)).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('updateUnofficialEvent', () => {
    it('should update an unofficial event', async () => {
      const eventId = 'event1';
      const updateData = {
        wcif: {
          id: 'mirror',
          rounds: [{ id: 'round1', format: 'a' }],
          extensions: [],
          qualification: null,
        },
      };
      const existingEvent = { id: eventId, eventId: 'mirror' };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(existingEvent as any);
      jest
        .spyOn(dbService.unofficialEvent, 'update')
        .mockResolvedValue({} as any);
      jest.spyOn(syncService, 'addUnofficialEventsToWcif').mockResolvedValue();

      const result = await service.updateUnofficialEvent(eventId, updateData);

      expect(result).toEqual({
        message: 'Unofficial event updated successfully.',
      });
      expect(dbService.unofficialEvent.update).toHaveBeenCalledWith({
        where: { id: eventId },
        data: { wcif: updateData.wcif },
      });
      expect(syncService.addUnofficialEventsToWcif).toHaveBeenCalled();
    });

    it('should throw error if unofficial event does not exist', async () => {
      const eventId = 'nonexistent';
      const updateData = { wcif: {} };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(null);

      await expect(
        service.updateUnofficialEvent(eventId, updateData),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('deleteUnofficialEvent', () => {
    it('should delete an unofficial event', async () => {
      const eventId = 'event1';
      const existingEvent = { id: eventId, eventId: 'mirror' };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(existingEvent as any);
      jest.spyOn(dbService.result, 'findFirst').mockResolvedValue(null);
      jest
        .spyOn(dbService.unofficialEvent, 'delete')
        .mockResolvedValue({} as any);
      jest.spyOn(syncService, 'addUnofficialEventsToWcif').mockResolvedValue();

      const result = await service.deleteUnofficialEvent(eventId);

      expect(result).toEqual({
        message: 'Unofficial event deleted successfully.',
      });
      expect(dbService.unofficialEvent.delete).toHaveBeenCalledWith({
        where: { id: eventId },
      });
      expect(syncService.addUnofficialEventsToWcif).toHaveBeenCalled();
    });

    it('should throw error if unofficial event does not exist', async () => {
      const eventId = 'nonexistent';

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(null);

      await expect(service.deleteUnofficialEvent(eventId)).rejects.toThrow(
        HttpException,
      );
    });

    it('should throw error if unofficial event has results', async () => {
      const eventId = 'event1';
      const existingEvent = { id: eventId, eventId: 'mirror' };
      const mockResult = { id: 'result1', eventId: 'mirror' };

      jest
        .spyOn(dbService.unofficialEvent, 'findFirst')
        .mockResolvedValue(existingEvent as any);
      jest
        .spyOn(dbService.result, 'findFirst')
        .mockResolvedValue(mockResult as any);

      await expect(service.deleteUnofficialEvent(eventId)).rejects.toThrow(
        HttpException,
      );
    });
  });
});

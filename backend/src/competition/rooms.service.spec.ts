import { HttpException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { AppGateway } from '../app.gateway';
import { logChanges } from '../change-log/changeLog';
import { DbService } from '../db/db.service';
import { DelegateGrantService } from '../delegate-grant/delegateGrant.service';
import { DeviceService } from '../device/device.service';
import { IntegratedLiveRoundsService } from '../integrated-live/integratedLiveRounds.service';
import { SocketController } from '../socket/socket.controller';
import { RoomsService } from './rooms.service';

jest.mock('../change-log/changeLog', () => ({
  ...jest.requireActual('../change-log/changeLog'),
  logChanges: jest.fn(),
}));

describe('RoomsService', () => {
  let service: RoomsService;
  let dbService: DbService;
  let socketController: SocketController;
  const onRoundStarted = jest.fn().mockResolvedValue(undefined);
  const handleRoomGroupsStarted = jest.fn().mockResolvedValue(undefined);
  const announceUncoveredGroups = jest.fn().mockResolvedValue(undefined);
  const announce = jest.fn();
  const roomsUpdated = jest.fn();

  beforeEach(async () => {
    onRoundStarted.mockClear();
    announce.mockClear();
    roomsUpdated.mockClear();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RoomsService,
        {
          provide: DbService,
          useValue: {
            room: {
              findMany: jest.fn(),
              update: jest.fn(),
            },
            competition: {
              findFirst: jest.fn(),
            },
            $transaction: jest.fn(),
          },
        },
        {
          provide: SocketController,
          useValue: {
            sendServerStatus: jest.fn(),
          },
        },
        {
          provide: IntegratedLiveRoundsService,
          useValue: { onRoundStarted },
        },
        {
          provide: DeviceService,
          useValue: { handleRoomGroupsStarted },
        },
        {
          provide: DelegateGrantService,
          useValue: {
            syncWithRooms: jest.fn().mockResolvedValue(undefined),
            announceUncoveredGroups,
            useGroupEnteredAt: jest.fn(),
          },
        },
        {
          provide: AppGateway,
          useValue: { announce, roomsUpdated },
        },
      ],
    }).compile();

    service = module.get<RoomsService>(RoomsService);
    dbService = module.get<DbService>(DbService);
    (dbService.$transaction as jest.Mock).mockImplementation((work) =>
      work(dbService),
    );
    (logChanges as jest.Mock).mockClear();
    socketController = module.get<SocketController>(SocketController);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAllRooms', () => {
    it('should return all rooms', async () => {
      const mockRooms = [
        { id: 'room1', name: 'Room 1', currentGroupIds: [] },
        { id: 'room2', name: 'Room 2', currentGroupIds: [] },
      ];

      jest
        .spyOn(dbService.room, 'findMany')
        .mockResolvedValue(mockRooms as any);

      const result = await service.getAllRooms();

      expect(result).toEqual(mockRooms);
      expect(dbService.room.findMany).toHaveBeenCalled();
    });
  });

  describe('updateRooms', () => {
    it('should update rooms successfully', async () => {
      const updateData = {
        rooms: [
          {
            id: 'room1',
            currentGroupIds: ['333-r1-g1', '222-r1-g1'],
          },
        ],
      };

      jest.spyOn(dbService.room, 'findMany').mockResolvedValue([]);
      jest.spyOn(socketController, 'sendServerStatus').mockResolvedValue();

      const result = await service.updateRooms(updateData);

      expect(result).toEqual({ message: 'Rooms updated' });
      expect(dbService.$transaction).toHaveBeenCalled();
      expect(logChanges).toHaveBeenCalledWith(dbService, { room: ['room1'] });
      expect(socketController.sendServerStatus).toHaveBeenCalled();
      // Each started round may need opening in WCA Integrated Live Results
      expect(onRoundStarted.mock.calls).toEqual([['333-r1'], ['222-r1']]);
      // Delegates hear about a next group none of them is free for (SPEC-015)
      expect(announceUncoveredGroups).toHaveBeenCalled();
    });

    describe('tutorial stations (SPEC-012)', () => {
      const today = '2026-03-31T23:59:59.999Z';
      const wcif = {
        persons: [],
        schedule: {
          venues: [
            {
              timezone: 'UTC',
              rooms: [
                {
                  activities: [
                    {
                      activityCode: '333-r1',
                      childActivities: [
                        { activityCode: '333-r1-g1', startTime: today },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      const flush = () => new Promise((resolve) => setImmediate(resolve));

      beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(Date.parse(today));
        handleRoomGroupsStarted.mockClear();
        (dbService.competition.findFirst as jest.Mock).mockResolvedValue({
          wcif,
        });
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("ends tutorial mode on the room's first group of the day", async () => {
        jest
          .spyOn(dbService.room, 'findMany')
          .mockResolvedValue([
            { id: 'room1', startedGroupIds: [], currentGroupIds: [] },
          ] as any);

        await service.updateRooms({
          rooms: [{ id: 'room1', currentGroupIds: ['333-r1-g1'] }],
        });
        await flush();

        expect(handleRoomGroupsStarted).toHaveBeenCalledWith('room1', true);
      });

      it('only reminds about it on a later group that day', async () => {
        jest.spyOn(dbService.room, 'findMany').mockResolvedValue([
          {
            id: 'room1',
            startedGroupIds: ['333-r1-g1'],
            currentGroupIds: ['333-r1-g1'],
          },
        ] as any);

        await service.updateRooms({
          rooms: [{ id: 'room1', currentGroupIds: ['333-r1-g2'] }],
        });
        await flush();

        expect(handleRoomGroupsStarted).toHaveBeenCalledWith('room1', false);
      });

      it('does nothing when no group starts', async () => {
        jest.spyOn(dbService.room, 'findMany').mockResolvedValue([
          {
            id: 'room1',
            startedGroupIds: ['333-r1-g1'],
            currentGroupIds: ['333-r1-g1'],
          },
        ] as any);

        await service.updateRooms({
          rooms: [{ id: 'room1', currentGroupIds: [] }],
        });
        await flush();

        expect(handleRoomGroupsStarted).not.toHaveBeenCalled();
      });
    });

    it('remembers every group a room has started', async () => {
      jest
        .spyOn(dbService.room, 'findMany')
        .mockResolvedValue([
          { id: 'room1', startedGroupIds: ['333-r1-g1', '333-r1-g3'] },
        ] as any);

      await service.updateRooms({
        rooms: [{ id: 'room1', currentGroupIds: ['333-r1-g3', '222-r1-g1'] }],
      });

      expect(dbService.room.update).toHaveBeenCalledWith({
        where: { id: 'room1' },
        data: {
          currentGroupIds: ['333-r1-g3', '222-r1-g1'],
          startedGroupIds: ['333-r1-g1', '333-r1-g3', '222-r1-g1'],
        },
      });
    });

    describe('group announcements on the venue screens (SPEC-022)', () => {
      const wcif = {
        persons: [
          {
            name: 'Selma Ostrander',
            assignments: [{ activityId: 11, assignmentCode: 'competitor' }],
          },
          {
            name: 'Jarek Brimwell',
            assignments: [{ activityId: 11, assignmentCode: 'competitor' }],
          },
          {
            name: 'Ida Ferncastle',
            assignments: [{ activityId: 11, assignmentCode: 'staff-judge' }],
          },
        ],
        schedule: {
          venues: [
            {
              timezone: 'UTC',
              rooms: [
                {
                  name: 'Main hall',
                  activities: [
                    {
                      activityCode: '333-r1',
                      childActivities: [
                        {
                          id: 11,
                          activityCode: '333-r1-g1',
                          startTime: '2026-12-13T10:00:00Z',
                        },
                        {
                          id: 12,
                          activityCode: '333-r1-g2',
                          startTime: '2026-12-13T10:20:00Z',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      };
      const room = { id: 'room1', name: 'Main hall', color: '#16a34a' };
      const flush = () => new Promise((resolve) => setImmediate(resolve));

      beforeEach(() => {
        (dbService.competition.findFirst as jest.Mock).mockResolvedValue({
          wcif,
        });
      });

      const startGroup = async (
        groupId: string,
        before: { startedGroupIds: string[]; currentGroupIds: string[] },
      ) => {
        (dbService.room.findMany as jest.Mock)
          .mockResolvedValueOnce([{ id: 'room1', ...before }])
          .mockResolvedValue([room]);
        await service.updateRooms({
          rooms: [{ id: 'room1', currentGroupIds: [groupId] }],
        });
        await flush();
      };

      it('announces a group the room starts, then the next one', async () => {
        await startGroup('333-r1-g1', {
          startedGroupIds: [],
          currentGroupIds: [],
        });

        expect(roomsUpdated).toHaveBeenCalled();
        expect(announce.mock.calls.map(([a]) => a)).toEqual([
          expect.objectContaining({
            kind: 'groupStarted',
            roomId: 'room1',
            roomName: 'Main hall',
            groupId: '333-r1-g1',
            competitors: ['Jarek Brimwell', 'Selma Ostrander'],
            next: expect.objectContaining({
              groupId: '333-r1-g2',
              startTime: '2026-12-13T10:20:00Z',
            }),
          }),
          expect.objectContaining({
            kind: 'groupNext',
            groupId: '333-r1-g2',
            competitors: [],
          }),
        ]);
      });

      it('stays quiet for a group that was already started', async () => {
        await startGroup('333-r1-g1', {
          startedGroupIds: ['333-r1-g1'],
          currentGroupIds: ['333-r1-g2'],
        });

        expect(announce).not.toHaveBeenCalled();
        // The screens still pick up the room's groups at once
        expect(roomsUpdated).toHaveBeenCalled();
      });
    });

    it('should throw error if two groups from same round', async () => {
      const updateData = {
        rooms: [
          {
            id: 'room1',
            currentGroupIds: ['333-r1-g1', '333-r1-g2'],
          },
        ],
      };

      await expect(service.updateRooms(updateData)).rejects.toThrow(
        HttpException,
      );
    });

    it('should throw error if two groups from same event', async () => {
      const updateData = {
        rooms: [
          {
            id: 'room1',
            currentGroupIds: ['333-r1-g1', '333-r2-g1'],
          },
        ],
      };

      await expect(service.updateRooms(updateData)).rejects.toThrow(
        HttpException,
      );
    });
  });
});

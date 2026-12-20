import { forwardRef, HttpException, Inject } from '@nestjs/common';
import { AvatarCacheService } from 'src/avatar/avatarCache.service';
import { startStream } from 'src/change-log/changeLog';
import { ADMIN_WCA_USER_IDS } from 'src/constants';
import { DbService } from 'src/db/db.service';
import { PersonHistoryService } from 'src/person-history/person-history.service';
import { RecordsService } from 'src/records/records.service';
import { SocketController } from 'src/socket/socket.controller';
import { assertWcaCompetitionFound, WcaService } from 'src/wca/wca.service';
import { avatarUrlFromWcif, wcifRoleToAttendanceRole } from 'src/wcif-helpers';
import { Assignment, Person } from 'wcif-helpers';
import { getGroupInfoByActivityId } from 'wcif-helpers';

import {
  Prisma,
  Role,
  SendingResultsFrequency,
} from '../generated/prisma/client';

export class ImportService {
  constructor(
    @Inject(forwardRef(() => DbService))
    private readonly prisma: DbService,
    private readonly wcaService: WcaService,
    @Inject(forwardRef(() => SocketController))
    private readonly socketController: SocketController,
    private readonly recordsService: RecordsService,
    private readonly avatarCacheService: AvatarCacheService,
    private readonly personHistoryService: PersonHistoryService,
  ) {}

  async importCompetition(wcaId: string, userId: string) {
    const existingCompetition = await this.prisma.competition.findFirst();
    if (existingCompetition) {
      throw new HttpException('Competition already exists', 400);
    }
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
      },
    });
    // The signed-in account was removed since its token was issued
    if (!user) throw new HttpException('User not found', 404);
    const wcifPublic = await this.wcaService.getWcif(wcaId, undefined, true);
    assertWcaCompetitionFound(wcifPublic.statusCode);
    // The private WCIF needs a WCA token; an FKMTime account without one
    // imports from the public WCIF, as sync does
    const wcif = user.wcaAccessToken
      ? await this.wcaService.getWcif(wcaId, user.wcaAccessToken)
      : wcifPublic;
    const competitionInfo = await this.wcaService.getCompetitionInfo(wcaId);

    // Work out the importer's roles before touching any data, so a refused
    // or failed import leaves the existing users in place
    let roles: Role[] | null = null;
    // Before the import anyone who signs in with the WCA gets a role, so only
    // the WCA's own check (or an admin account made by whoever runs the
    // instance) may decide which competition this instance belongs to
    if (!user.wcaAccessToken && !user.roles.includes(Role.ADMIN)) {
      throw new HttpException(
        'Sign in with the WCA to import a competition',
        403,
      );
    }
    if (user.wcaAccessToken) {
      if (
        user.wcaUserId !== null &&
        ADMIN_WCA_USER_IDS.includes(user.wcaUserId)
      ) {
        roles = [...user.roles, Role.ADMIN];
      } else {
        roles = [];
        if (
          competitionInfo.delegates.some(
            (delegate) => delegate.id === user.wcaUserId,
          )
        ) {
          roles.push(Role.DELEGATE);
        }
        if (
          competitionInfo.organizers.some(
            (organizer) => organizer.id === user.wcaUserId,
          )
        ) {
          roles.push(Role.ORGANIZER);
        }
        if (roles.length === 0) {
          throw new HttpException(
            'You are not allowed to import this competition',
            403,
          );
        }
      }
    }

    await this.prisma.user.deleteMany({
      where: {
        id: {
          not: userId,
        },
      },
    });
    if (roles) {
      await this.prisma.user.update({
        where: {
          id: user.id,
        },
        data: {
          roles,
        },
      });
    }

    const fkmToken = new Int32Array(1);
    crypto.getRandomValues(fkmToken);
    const competition = await this.prisma.competition.create({
      data: {
        name: wcifPublic.name,
        wcaId: wcifPublic.id,
        countryIso2: wcifPublic.countryIso2,
        wcif: wcifPublic,
        wcifFetchedAt: new Date(),
        sendingResultsFrequency: SendingResultsFrequency.AFTER_SOLVE,
        // Decides where official results go (SPEC-006)
        wcaScoretakingSoftware:
          typeof competitionInfo.scoretaking_software === 'string'
            ? competitionInfo.scoretaking_software
            : null,
        wcaScoretakingCheckedAt: new Date(),
        wifiSsid: '',
        wifiPassword: '',
        fkmToken: fkmToken[0],
      },
    });
    await this.prisma.person.createMany({
      data: wcif.persons
        .filter(
          (p: Person) =>
            p.registrantId && p.registration?.status === 'accepted',
        )
        .map((person: Person) => ({
          wcaId: person.wcaId,
          name: person.name,
          registrantId: person.registrantId,
          wcaRegistrationId: person.registration?.wcaRegistrationId ?? null,
          wcaUserId: person.wcaUserId ?? null,
          gender: person.gender,
          countryIso2: person.countryIso2,
          avatarUrl: avatarUrlFromWcif(person),
          canCompete: person.registration && person.registration.isCompeting,
          birthdate: person.wcaId
            ? null
            : person.birthdate && new Date(person.birthdate),
        })),
    });
    const rooms: { name: string; color: string }[] = [];

    for (const venue of wcifPublic.schedule.venues) {
      for (const room of venue.rooms) {
        rooms.push({
          name: room.name,
          color: room.color,
        });
      }
    }
    const persons = await this.prisma.person.findMany();
    const staffActivities: Prisma.StaffActivityCreateManyInput[] = [];
    wcifPublic.persons
      .filter((p) => p.registration && p.registration.status === 'accepted')
      .forEach((person: Person) => {
        const personFromDb = persons.find(
          (p) => p.registrantId === person.registrantId,
        );
        // Not imported above (no registrant id), so nobody to assign
        if (!personFromDb) return;
        person.assignments.forEach((assignment: Assignment) => {
          const group = getGroupInfoByActivityId(
            assignment.activityId,
            wcifPublic,
          );
          // An assignment to an activity the schedule doesn't have
          if (!group) return;
          staffActivities.push({
            personId: personFromDb.id,
            role: wcifRoleToAttendanceRole(assignment.assignmentCode),
            groupId: group.activityCode,
            isAssigned: true,
          });
        });
      });
    // One statement for every assignment: one query per assignment inside a
    // transaction ran into Prisma's 5 s timeout on large competitions
    await this.prisma.staffActivity.createMany({
      data: staffActivities,
      skipDuplicates: true,
    });
    await this.prisma.room.createMany({
      data: rooms,
    });
    // The import replaces the whole competition, so the change log starts a
    // new stream from a snapshot of it rather than logging each write
    await startStream(this.prisma);
    await this.socketController.sendServerStatus();
    // Not awaited: the import is done, and a WCA that's slow or down only
    // means the records come with the daily refresh or the Setup button
    void this.recordsService.refreshQuietly();
    // Likewise: until the copies are in, the boards link to the WCA's avatars
    void this.avatarCacheService.refreshQuietly();
    // Until the cloud answers, nobody counts as at their first FKMTime
    // competition
    void this.personHistoryService.refreshQuietly();
    return competition;
  }
}

import { forwardRef, HttpException, Inject } from '@nestjs/common';
import { AvatarCacheService } from 'src/avatar/avatarCache.service';
import {
  mergeChanges,
  personDeletionChanges,
  wcifChanges,
} from 'src/change-log/cascades';
import { Changes, logChanges } from 'src/change-log/changeLog';
import { DbService, runInTransaction } from 'src/db/db.service';
import { isUnofficialEvent } from 'src/events';
import { PersonService } from 'src/person/person.service';
import { PersonHistoryService } from 'src/person-history/person-history.service';
import { PhoneKeyService } from 'src/phone-key/phone-key.service';
import { assertWcaCompetitionFound, WcaService } from 'src/wca/wca.service';
import { WcaCareerService } from 'src/wca-career/wca-career.service';
import { avatarUrlFromWcif, wcifRoleToAttendanceRole } from 'src/wcif-helpers';
import { Assignment, Person } from 'wcif-helpers';
import { getGroupInfoByActivityId } from 'wcif-helpers';

import { StaffActivityStatus, StaffRole } from '../generated/prisma/client';
import { CompetitionService } from './competition.service';

type PersonSyncData = {
  registrantId: number;
  // Needed to send results to WCA Integrated Live Results (SPEC-006)
  wcaRegistrationId?: number | null;
  wcaUserId?: number | null;
  name: string;
  wcaId: string | null;
  gender: string;
  countryIso2: string;
  avatarUrl: string | null;
};

/** Whether syncing would change anything; undefined fields are left alone */
const hasPersonChanged = (
  existing: Record<string, unknown>,
  incoming: PersonSyncData,
) =>
  Object.entries(incoming).some(([key, value]) => {
    if (value === undefined) return false;
    return (existing[key] ?? null) !== (value ?? null);
  });

export class SyncService {
  constructor(
    @Inject(forwardRef(() => DbService))
    private readonly prisma: DbService,
    private readonly wcaService: WcaService,
    private readonly competitionService: CompetitionService,
    @Inject(forwardRef(() => PersonService))
    private readonly personService: PersonService,
    private readonly avatarCacheService: AvatarCacheService,
    private readonly phoneKeyService: PhoneKeyService,
    private readonly personHistoryService: PersonHistoryService,
    private readonly wcaCareerService: WcaCareerService,
  ) {}

  async updateWcif(wcaId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: {
        id: userId,
      },
    });
    // The signed-in account was removed since its token was issued
    if (!user) throw new HttpException('User not found', 404);
    // People, rooms and assignments below belong to the whole instance, so
    // only the competition it holds may be synced into them
    const imported = await this.prisma.competition.findFirst({
      select: { wcaId: true },
    });
    if (!imported) throw new HttpException('Competition not found', 404);
    if (imported.wcaId !== wcaId) {
      throw new HttpException(
        'Only the imported competition can be synced',
        400,
      );
    }
    const wcifPublic = await this.wcaService.getWcif(wcaId, undefined, true);
    assertWcaCompetitionFound(wcifPublic.statusCode);
    // The private WCIF has registration status, the public one only the
    // basics. It has birthdates too, which are never stored.
    let personsData: PersonSyncData[];
    let removedRegistrantIds: number[] = [];
    if (user.wcaUserId) {
      const wcif = await this.wcaService.getWcif(
        wcaId,
        user.wcaAccessToken ?? undefined,
      );
      if (wcif.statusCode === 403) {
        throw new HttpException("You don't have access to that WCIF", 403);
      } else if (wcif.statusCode === 401) {
        throw new HttpException('WCA token expired. Please log in again.', 401);
      }
      personsData = wcif.persons
        .filter(
          (person: Person) =>
            person.registrantId && person.registration?.status === 'accepted',
        )
        .map((person: Person) => ({
          registrantId: person.registrantId,
          wcaRegistrationId: person.registration?.wcaRegistrationId,
          wcaUserId: person.wcaUserId,
          name: person.name,
          wcaId: person.wcaId,
          gender: person.gender,
          countryIso2: person.countryIso2,
          avatarUrl: avatarUrlFromWcif(person),
        }));
      // Registrations that were never accepted have no registrant id and so
      // were never imported
      removedRegistrantIds = wcif.persons
        .filter(
          (person: Person) =>
            person.registrantId &&
            person.registration &&
            person.registration.status !== 'accepted',
        )
        .map((person: Person) => person.registrantId);
    } else {
      personsData = wcifPublic.persons
        .filter((person: Person) => person.registrantId)
        .map((person: Person) => ({
          registrantId: person.registrantId,
          wcaRegistrationId: person.registration?.wcaRegistrationId,
          wcaUserId: person.wcaUserId,
          name: person.name,
          wcaId: person.wcaId,
          gender: person.gender,
          countryIso2: person.countryIso2,
          avatarUrl: avatarUrlFromWcif(person),
        }));
    }

    const currentRooms = await this.prisma.room.findMany();
    const rooms: { name: string; color: string }[] = [];

    for (const venue of wcifPublic.schedule.venues) {
      for (const room of venue.rooms) {
        if (!currentRooms.some((r) => r.name === room.name)) {
          rooms.push({
            name: room.name,
            color: room.color,
          });
        }
      }
    }

    await runInTransaction(this.prisma, async ({ db }) => {
      const createdRooms = await db.room.createManyAndReturn({
        data: rooms,
        skipDuplicates: true,
        select: { id: true },
      });
      await logChanges(db, { room: createdRooms.map((room) => room.id) });
    });

    // Persons first: assignments below need every new person's id. Only new
    // and changed persons are written, so a sync of a large competition stays
    // a handful of queries instead of one per competitor.
    const existingPersons = new Map(
      (await this.prisma.person.findMany()).map((person) => [
        person.registrantId,
        person,
      ]),
    );
    const personsToCreate = personsData.filter(
      (person) => !existingPersons.has(person.registrantId),
    );
    const personsToUpdate = personsData.filter((person) => {
      const existing = existingPersons.get(person.registrantId);
      return existing && hasPersonChanged(existing, person);
    });
    await runInTransaction(
      this.prisma,
      async ({ db }) => {
        const createdPersons = await db.person.createManyAndReturn({
          data: personsToCreate,
          skipDuplicates: true,
          select: { id: true },
        });
        const changedPersonIds = createdPersons.map((person) => person.id);
        for (const { registrantId, ...data } of personsToUpdate) {
          const person = await db.person.update({
            where: { registrantId },
            data,
            select: { id: true },
          });
          changedPersonIds.push(person.id);
        }
        let deletion: Changes = {};
        if (removedRegistrantIds.length > 0) {
          const removedPersons = await db.person.findMany({
            where: { registrantId: { in: removedRegistrantIds } },
            select: { id: true },
          });
          deletion = await personDeletionChanges(
            db,
            removedPersons.map((person) => person.id),
          );
          await db.person.deleteMany({
            where: { registrantId: { in: removedRegistrantIds } },
          });
        }
        await logChanges(
          db,
          mergeChanges({ person: changedPersonIds }, deletion),
        );
      },
      { timeout: 60_000 },
    );
    this.personService.invalidateCardCache();
    // Not awaited: new and changed avatars are downloaded in the background
    void this.avatarCacheService.refreshQuietly();

    const personIdByRegistrantId = new Map(
      (
        await this.prisma.person.findMany({
          select: { id: true, registrantId: true },
        })
      ).map((person) => [person.registrantId, person.id]),
    );
    const assignments: {
      personId: string;
      groupId: string;
      role: StaffRole;
    }[] = [];
    wcifPublic.persons.forEach((person: Person) => {
      const personId = personIdByRegistrantId.get(person.registrantId);
      // Not accepted, so not imported
      if (!personId) return;
      person.assignments.forEach((assignment: Assignment) => {
        const group = getGroupInfoByActivityId(
          assignment.activityId,
          wcifPublic,
        );
        // An assignment to an activity the schedule doesn't have
        if (!group) return;
        assignments.push({
          personId,
          groupId: group.activityCode,
          role: wcifRoleToAttendanceRole(
            assignment.assignmentCode,
          ) as StaffRole,
        });
      });
    });
    const activityKey = (a: {
      personId: string;
      groupId: string;
      role: string;
    }) => `${a.personId}|${a.groupId}|${a.role}`;
    // Every person, not only those with assignments: someone whose last
    // assignment was taken away in the WCIF still has rows to clean up
    const existingActivities = new Map(
      (
        await this.prisma.staffActivity.findMany({
          select: {
            id: true,
            personId: true,
            groupId: true,
            role: true,
            isAssigned: true,
            status: true,
          },
        })
      ).map((activity) => [activityKey(activity), activity]),
    );
    const activitiesToCreate = assignments
      .filter((assignment) => !existingActivities.has(activityKey(assignment)))
      .map((assignment) => ({ ...assignment, isAssigned: true }));
    const activityIdsToAssign = assignments.flatMap((assignment) => {
      const activity = existingActivities.get(activityKey(assignment));
      return activity && !activity.isAssigned ? [activity.id] : [];
    });
    // Assignments removed from the WCIF. One nobody showed up for is dropped;
    // one with recorded attendance stays as an unassigned row, like a walk-in
    const wcifActivityKeys = new Set(assignments.map(activityKey));
    const removedActivities = [...existingActivities.values()].filter(
      (activity) =>
        activity.isAssigned && !wcifActivityKeys.has(activityKey(activity)),
    );
    const activityIdsToDelete = removedActivities
      .filter((activity) => activity.status === StaffActivityStatus.ABSENT)
      .map((activity) => activity.id);
    const activityIdsToUnassign = removedActivities
      .filter((activity) => activity.status !== StaffActivityStatus.ABSENT)
      .map((activity) => activity.id);
    const personIdOfActivity = new Map(
      [...existingActivities.values()].map((activity) => [
        activity.id,
        activity.personId,
      ]),
    );
    await runInTransaction(
      this.prisma,
      async ({ db }) => {
        const createdActivities = await db.staffActivity.createManyAndReturn({
          data: activitiesToCreate,
          skipDuplicates: true,
          select: { id: true, personId: true },
        });
        await db.staffActivity.updateMany({
          where: { id: { in: activityIdsToAssign } },
          data: { isAssigned: true },
        });
        await db.staffActivity.deleteMany({
          where: { id: { in: activityIdsToDelete } },
        });
        await db.staffActivity.updateMany({
          where: { id: { in: activityIdsToUnassign } },
          data: { isAssigned: false },
        });
        // Every one of these changes its person's assigned groups
        const changedActivityIds = [
          ...activityIdsToAssign,
          ...activityIdsToDelete,
          ...activityIdsToUnassign,
        ];
        await logChanges(db, {
          staffActivity: [
            ...createdActivities.map((activity) => activity.id),
            ...changedActivityIds,
          ],
          person: [
            ...createdActivities.map((activity) => activity.personId),
            ...changedActivityIds.flatMap((id) => {
              const personId = personIdOfActivity.get(id);
              return personId ? [personId] : [];
            }),
          ],
        });
      },
      { timeout: 60_000 },
    );
    const previousWcif = await runInTransaction(this.prisma, async ({ db }) => {
      const previous = await db.competition.findFirst({
        where: { wcaId },
        select: { wcif: true },
      });
      const competitions = await db.competition.updateManyAndReturn({
        where: { wcaId },
        data: {
          name: wcifPublic.name,
          countryIso2: wcifPublic.countryIso2,
          wcif: wcifPublic,
          wcifFetchedAt: new Date(),
        },
        select: { wcaId: true },
      });
      await logChanges(
        db,
        mergeChanges(
          {
            competition: competitions.map((competition) => competition.wcaId),
          },
          await wcifChanges(
            db,
            previous?.wcif,
            wcifPublic,
            (eventId) => !isUnofficialEvent(eventId),
          ),
        ),
      );
      return previous?.wcif;
    });
    await this.addUnofficialEventsToWcif(previousWcif);
    // A failed read keeps the last value; the sync itself has succeeded
    await this.competitionService
      .refreshWcaScoretakingSoftware()
      .catch(() => undefined);
    // Not awaited: phones of people the sync added are linked in the
    // background
    void this.phoneKeyService.refreshQuietly();
    // Likewise the earlier FKMTime competitions of people the sync added
    void this.personHistoryService.refreshQuietly();
    void this.wcaCareerService.refreshQuietly();
  }

  /**
   * Puts the unofficial events into the stored WCIF. `previousWcif` is the
   * WCIF before a sync replaced it, so rounds the sync only dropped and this
   * puts back don't count as changed.
   */
  async addUnofficialEventsToWcif(previousWcif?: unknown) {
    await runInTransaction(this.prisma, async ({ db }) => {
      const unofficialEvents = await db.unofficialEvent.findMany();
      const competition = await db.competition.findFirst();
      if (!competition) {
        throw new HttpException('Competition not found', 404);
      }
      const wcifPublic = JSON.parse(JSON.stringify(competition.wcif));
      wcifPublic.events = wcifPublic.events.filter(
        (event) => !isUnofficialEvent(event.id),
      );
      unofficialEvents
        .filter((event) => isUnofficialEvent(event.eventId))
        .forEach((event) => {
          wcifPublic.events.push(event.wcif);
        });
      await db.competition.update({
        where: { id: competition.id },
        data: { wcif: wcifPublic },
      });
      await logChanges(
        db,
        await wcifChanges(
          db,
          previousWcif ?? competition.wcif,
          wcifPublic,
          isUnofficialEvent,
        ),
      );
    });
    this.competitionService.invalidateWcifCache();
  }
}

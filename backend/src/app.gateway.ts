import { Logger, UseGuards } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';

import { AttendanceGroupGuard } from './attendance/attendanceGroup.guard';
import { DelegateGuard } from './auth/guards/delegate.guard';
import { DelegateOrGrantGuard } from './auth/guards/delegateOrGrant.guard';
import { OrganizerGuard } from './auth/guards/organizer.guard';
import { SignedInGuard } from './auth/guards/signedIn.guard';
import { StageLeaderGuard } from './auth/guards/stageLeader.guard';
import { AUTO_SETUP_DURATION_MS } from './competition/autoSetup';
import type { GroupAnnouncement } from './competition/groupAnnouncement';
import { roundIdRegex } from './constants';
import type { UncoveredGroup } from './delegate-grant/delegateCoverage';
import { DeviceRequest } from './device/dto/requestToConnect.dto';
import type { DeviceErrorEvent } from './device/stationError.service';
import type { DeviceSignalEvent } from './device/stationSignal.service';
import type { TutorialNotice } from './device/tutorial';
import type { PersonalBest } from './result/personalBest';

/** The last attempt a station entered, kept to show after it resets */
export interface LastSolve {
  personName: string;
  /** Centiseconds, before the penalty */
  value: number;
  /** Seconds added, as stored on attempts; -1 for DNF */
  penalty: number;
  /** Which solve of the round it was; an extra counts its own */
  attemptNumber: number;
  isExtra: boolean;
}

/** The competitor's round so far, for the solves and forecast (SPEC-017) */
export interface LiveRound {
  eventId: string;
  /** The WCIF round format: "a", "m", "1", "2", "3" */
  format: string;
  /** Counted attempts in order, as WCA encodes them; -1 DNF, -2 DNS */
  attempts: number[];
  /**
   * The competitor's best single and average in the event before this
   * round, for PR tags; null where they have none (SPEC-017)
   */
  personalBest: PersonalBest;
}

/**
 * A station whose attempt waits for a delegate (SPEC-017). Staff only: sent
 * to the incidents room, never with the public station packets.
 */
export interface StationIncident {
  espId: number | null;
  deviceName: string;
  attemptId: string;
  /** When the attempt was entered, ISO 8601 */
  createdAt: string;
}

/**
 * A penalty the judge picked on the station, not submitted yet (SPEC-017):
 * seconds added (0, 2, 4, … up to the event's maximum) or -1 for DNF
 */
export type PendingPenalty = number;

/**
 * Bluetooth on the machine the connector runs on, which auto setup needs
 * (SPEC-018). `disabled` is on purpose, `no_adapter` is a fault.
 */
export type BluetoothState = 'ok' | 'no_adapter' | 'disabled';

/**
 * Panels picking a station as the card scanner. The card assign
 * service listens, so a session can follow its panel's connection without
 * the gateway depending on the service
 */
export interface CardAssignSocketListener {
  joined(socketId: string, userId: string, deviceId: string): void;
  left(socketId: string, deviceId: string): void;
  disconnected(socketId: string): void;
}

export interface StationInfo {
  espId: number;
  deviceName: string;
  roomId: string | null;
  personName: string | null;
  registrantId: number | null;
  /** The competitor's WCA avatar thumbnail; null without one (SPEC-017) */
  avatarUrl: string | null;
  /** For record tags: national and continental records follow it */
  countryIso2: string | null;
  round: LiveRound | null;
  pendingPenalty: PendingPenalty | null;
  groupId: string | null;
  time: number | null;
  inspection: number | null;
  /** Whether the solve timer is running; null when the firmware doesn't say */
  timerRunning: boolean | null;
  /** Whether inspection is running; null when the firmware doesn't say */
  inspectionRunning: boolean | null;
  cumulativeLimitCentiseconds: number | null;
  cumulativeRemainingCentiseconds: number | null;
  serverReceivedAt: number;
  lastSolve: LastSolve | null;
}

/** The attempt a resultEntered event is about, when it's a new one */
export interface EnteredAttempt {
  resultId: string;
  /** The attempt's place in the round; an extra takes the one it replaces */
  attemptNumber: number;
}

const MAX_ROUND_ID_LENGTH = 40;
/** Far more rounds than any page follows at once */
const MAX_PUBLIC_ROUND_ROOMS = 20;
const roundIdPattern = new RegExp(roundIdRegex);

/**
 * Joins a round's results or head-to-head room. Anyone may, without signing
 * in, so only round ids are taken and one connection holds a limited number
 * of these rooms.
 */
const joinPublicRound = (
  socket: Socket,
  kind: 'results' | 'h2h',
  roundId: unknown,
) => {
  if (
    typeof roundId !== 'string' ||
    roundId.length > MAX_ROUND_ID_LENGTH ||
    !roundIdPattern.test(roundId)
  )
    return;
  const joined = [...socket.rooms].filter(
    (room) => room.startsWith('results-') || room.startsWith('h2h-'),
  );
  // Joining a room again changes nothing, so it needs no check of its own
  if (joined.length >= MAX_PUBLIC_ROUND_ROOMS) return;
  socket.join(`${kind}-${roundId}`);
};

@WebSocketGateway({
  namespace: '/',
  transports: ['websocket'],
  cors: {
    origin: '*',
  },
})
export class AppGateway implements OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  deviceRequests: DeviceRequest[] = [];
  /** When auto setup switches itself off, in ms since epoch; null while off */
  autoSetupEndsAt: number | null = null;
  /** Null while unknown: no connector, or one that doesn't report it */
  private bluetooth: BluetoothState | null = null;
  private stations: Map<number, StationInfo> = new Map();
  private lastSolves: Map<number, LastSolve> = new Map();
  private stationIncidents: StationIncident[] = [];
  private attemptsChangedListeners: (() => void)[] = [];
  private cardAssignListeners: CardAssignSocketListener[] = [];
  private logger = new Logger(`AppGateway`);

  /* ====================== */
  /* ======= Results ====== */
  /* ====================== */
  @SubscribeMessage('joinResults')
  async handleJoinResults(
    @ConnectedSocket() socket: Socket,
    @MessageBody('roundId') roundId: unknown,
  ) {
    joinPublicRound(socket, 'results', roundId);
  }

  @SubscribeMessage('leaveResults')
  async handleLeaveResults(
    @ConnectedSocket() socket: Socket,
    @MessageBody('roundId') roundId: string,
  ) {
    socket.leave(`results-${roundId}`);
  }

  /* ====================== */
  /* ===== Head to head === */
  /* ====================== */
  // Open to anyone, like joinResults: the event only says what to refetch
  @SubscribeMessage('joinH2h')
  async handleJoinH2h(
    @ConnectedSocket() socket: Socket,
    @MessageBody('roundId') roundId: unknown,
  ) {
    joinPublicRound(socket, 'h2h', roundId);
  }

  @SubscribeMessage('leaveH2h')
  async handleLeaveH2h(
    @ConnectedSocket() socket: Socket,
    @MessageBody('roundId') roundId: string,
  ) {
    socket.leave(`h2h-${roundId}`);
  }

  // Server-side only: a head-to-head round's bracket, plan or a match changed
  // (SPEC-001); matchId is null when the change isn't one match's
  handleH2hUpdated(roundId: string, matchId: string | null = null) {
    this.server.to(`h2h-${roundId}`).emit('h2hUpdated', { roundId, matchId });
  }

  // Server-side only: a round started but isn't open in WCA Integrated Live
  // Results; blockers say what argues against opening it yet
  handleRoundShouldBeOpened(roundId: string, blockers: string[]) {
    this.server
      .to(`competition`)
      .emit('roundShouldBeOpened', { roundId, blockers });
  }

  // Server-side only: a round was opened or closed, or someone added to one
  handleIntegratedLiveRoundsChanged() {
    this.server.to(`competition`).emit('integratedLiveRoundsChanged');
  }

  // Server-side only: the WCA live results connection was made, ended or broke
  handleIntegratedLiveConnectionChanged() {
    this.server.to(`competition`).emit('integratedLiveConnectionChanged');
  }

  // Server-side only: the WCA website now names another scoretaking tool
  handleScoretakingSoftwareChanged(officialResultsDestination: string) {
    this.server
      .to(`competition`)
      .emit('scoretakingSoftwareChanged', { officialResultsDestination });
  }

  // Server-side only: called after a result is saved, never by clients.
  // With the attempt just entered, a results slide lights up its cell
  // (SPEC-022); older clients ignore the payload
  handleResultEntered(roundId: string, entered?: EnteredAttempt) {
    this.handleStatisticsUpdated();
    this.server.to(`results-${roundId}`).emit('resultEntered', entered ?? null);
  }

  /* ====================== */
  /* ======= Devices ====== */
  /* ====================== */
  @SubscribeMessage('joinDevices')
  @UseGuards(OrganizerGuard)
  async handleJoinDevices(@ConnectedSocket() socket: Socket) {
    socket.join(`device`);
    this.sendDeviceRequests(socket);
    socket.emit('autoSetupStatus', this.autoSetupStatus());
  }

  // Server-side only: auto setup was switched on, off, or ran out
  setAutoSetupEndsAt(endsAt: number | null) {
    this.autoSetupEndsAt = endsAt;
    this.server.to(`device`).emit('autoSetupStatus', this.autoSetupStatus());
  }

  // Server-side only: the connector reported Bluetooth, or went away (SPEC-018)
  setBluetoothState(bluetooth: BluetoothState | null) {
    if (bluetooth === this.bluetooth) return;
    this.bluetooth = bluetooth;
    this.server.to(`device`).emit('autoSetupStatus', this.autoSetupStatus());
  }

  // Time left rather than the deadline, so a panel whose clock is off by a
  // few minutes still counts down correctly
  private autoSetupStatus() {
    return {
      remainingMs:
        this.autoSetupEndsAt === null
          ? null
          : Math.max(0, this.autoSetupEndsAt - Date.now()),
      durationMs: AUTO_SETUP_DURATION_MS,
      bluetooth: this.bluetooth,
    };
  }

  @SubscribeMessage('leaveDevices')
  @UseGuards(OrganizerGuard)
  async handleLeaveDevices(@ConnectedSocket() socket: Socket) {
    socket.leave(`device`);
  }

  @SubscribeMessage('deviceUpdated')
  @UseGuards(OrganizerGuard)
  handleDeviceUpdated() {
    this.server.to(`device`).emit('deviceUpdated');
  }

  // Server-side only: a station's Wi-Fi signal, patched in place on the
  // Devices page instead of refetching the list like deviceUpdated (SPEC-008)
  handleDeviceSignal(signal: DeviceSignalEvent) {
    this.server.to(`device`).emit('deviceSignal', signal);
  }

  // Server-side only: a station's last error, patched in place on the
  // Devices page like deviceSignal (SPEC-010)
  handleDeviceError(event: DeviceErrorEvent) {
    this.server.to(`device`).emit('deviceError', event);
  }

  // The sidebar's count of devices waiting to connect: only the count, so it
  // doesn't get every station's signal like the devices room does
  @SubscribeMessage('joinDeviceRequests')
  @UseGuards(OrganizerGuard)
  async handleJoinDeviceRequests(@ConnectedSocket() socket: Socket) {
    socket.join(`device-requests`);
    socket.emit('deviceRequestCount', this.deviceRequestCount());
  }

  @SubscribeMessage('leaveDeviceRequests')
  @UseGuards(OrganizerGuard)
  async handleLeaveDeviceRequests(@ConnectedSocket() socket: Socket) {
    socket.leave(`device-requests`);
  }

  private deviceRequestCount() {
    return { count: this.deviceRequests.length };
  }

  private broadcastDeviceRequests() {
    this.server.to(`device`).emit('deviceRequests', this.deviceRequests);
    this.server
      .to(`device-requests`)
      .emit('deviceRequestCount', this.deviceRequestCount());
  }

  @SubscribeMessage('deviceRequests')
  @UseGuards(OrganizerGuard)
  sendDeviceRequests(@ConnectedSocket() socket: Socket) {
    socket.emit('deviceRequests', this.deviceRequests);
  }

  @UseGuards(OrganizerGuard)
  handleDeviceRequest(device: DeviceRequest) {
    const pending = this.deviceRequests.find(
      (req) => req.espId === device.espId,
    );
    if (
      pending &&
      pending.signKey === device.signKey &&
      pending.type === device.type &&
      pending.hw === device.hw &&
      pending.existingDevice?.id === device.existingDevice?.id
    )
      return;
    // a reset device asks again with a new sign key; approving the old request would
    // store a key the device no longer has, so only its latest request is kept
    this.deviceRequests = [
      ...this.deviceRequests.filter((req) => req.espId !== device.espId),
      device,
    ];
    this.broadcastDeviceRequests();
  }

  getDeviceRequest(espId: number) {
    return this.deviceRequests.find((req) => req.espId === espId);
  }

  @SubscribeMessage('removeDeviceRequest')
  @UseGuards(OrganizerGuard)
  handleRemoveDeviceRequest(@MessageBody() data: { espId: number }) {
    this.deviceRequests = this.deviceRequests.filter(
      (device) => device.espId !== data.espId,
    );
    this.broadcastDeviceRequests();
  }

  @UseGuards(OrganizerGuard)
  handleAddDeviceToDb(deviceId: number) {
    this.deviceRequests = this.deviceRequests.filter(
      (device) => device.espId !== deviceId,
    );
    this.broadcastDeviceRequests();
  }

  /* ====================== */
  /* ===== Card assign ==== */
  /* ====================== */
  // The panel's Assign cards page with a station as the card scanner
  // (card mode): signed-in users, like assigning a card
  @SubscribeMessage('joinCardAssign')
  @UseGuards(SignedInGuard)
  async handleJoinCardAssign(
    @ConnectedSocket() socket: Socket,
    @MessageBody('deviceId') deviceId: string,
  ) {
    if (typeof deviceId !== 'string') return;
    socket.join(`card-assign-${deviceId}`);
    const userId: string = socket.data.userId;
    this.cardAssignListeners.forEach((listener) =>
      listener.joined(socket.id, userId, deviceId),
    );
  }

  @SubscribeMessage('leaveCardAssign')
  @UseGuards(SignedInGuard)
  async handleLeaveCardAssign(
    @ConnectedSocket() socket: Socket,
    @MessageBody('deviceId') deviceId: string,
  ) {
    if (typeof deviceId !== 'string') return;
    socket.leave(`card-assign-${deviceId}`);
    this.cardAssignListeners.forEach((listener) =>
      listener.left(socket.id, deviceId),
    );
  }

  onCardAssignSocket(listener: CardAssignSocketListener) {
    this.cardAssignListeners.push(listener);
  }

  // Server-side only: a card was assigned or refused on a station in card mode
  handleCardAssignEvent(deviceId: string, event: string, payload: object) {
    this.server.to(`card-assign-${deviceId}`).emit(event, payload);
  }

  handleDisconnect(socket: Socket) {
    this.cardAssignListeners.forEach((listener) =>
      listener.disconnected(socket.id),
    );
  }

  /* ====================== */
  /* ==== Competition ===== */
  /* ====================== */
  @SubscribeMessage('joinCompetition')
  @UseGuards(OrganizerGuard)
  async handleJoinCompetition(@ConnectedSocket() socket: Socket) {
    socket.join(`competition`);
  }

  @SubscribeMessage('leaveCompetition')
  @UseGuards(OrganizerGuard)
  async handleLeaveCompetition(@ConnectedSocket() socket: Socket) {
    socket.leave(`competition`);
  }

  /* ====================== */
  /* ==== Statistics ===== */
  /* ====================== */
  @SubscribeMessage('joinStatistics')
  @UseGuards(OrganizerGuard)
  async handleJoinStatistics(@ConnectedSocket() socket: Socket) {
    socket.join(`statistics`);
  }

  @SubscribeMessage('leaveStatistics')
  @UseGuards(OrganizerGuard)
  async handleLeaveStatistics(@ConnectedSocket() socket: Socket) {
    socket.leave(`statistics`);
  }

  handleStatisticsUpdated() {
    this.server.to(`competition`).emit('statisticsUpdated');
  }

  /* ====================== */
  /* ===== Attendance ===== */
  /* ====================== */
  @SubscribeMessage('joinAttendance')
  @UseGuards(AttendanceGroupGuard)
  async handleJoinAttendance(
    @ConnectedSocket() socket: Socket,
    @MessageBody('groupId') groupId: string,
  ) {
    socket.join(`attendance-${groupId}`);
  }

  @SubscribeMessage('leaveAttendance')
  @UseGuards(StageLeaderGuard)
  async handleLeaveAttentance(
    @ConnectedSocket() socket: Socket,
    @MessageBody('groupId') groupId: string,
  ) {
    socket.leave(`attendance-${groupId}`);
  }

  handleNewAttendance(groupId: string, competitorId: string) {
    this.server.to(`attendance-${groupId}`).emit('newAttendance', {
      competitorId,
    });
    // The missing volunteers slide on the venue screens (SPEC-022)
    this.server.to('live-solving').emit('attendanceUpdated');
  }

  /* ====================== */
  /* ====== Incidents ===== */
  /* ====================== */
  // Users with delegate access for a group too (SPEC-013); their panel shows
  // only the incidents their access covers
  @SubscribeMessage('joinIncidents')
  @UseGuards(DelegateOrGrantGuard)
  async handleJoinIncidents(@ConnectedSocket() socket: Socket) {
    socket.join(`incidents`);
    socket.emit('stationIncidents', this.stationIncidents);
  }

  @SubscribeMessage('leaveIncidents')
  @UseGuards(DelegateOrGrantGuard)
  async handleLeaveIncidents(@ConnectedSocket() socket: Socket) {
    socket.leave(`incidents`);
  }

  // Server-side only: the user's last delegate access ended (SPEC-013). Their
  // connection stays, for everything else they may still see
  async removeFromIncidents(userId: string) {
    const sockets = await this.server.in(`incidents`).fetchSockets();
    for (const socket of sockets) {
      if (socket.data.session?.userId !== userId) continue;
      socket.leave(`incidents`);
      // No more updates come, so the last list must not stay on screen
      socket.emit('stationIncidents', []);
    }
  }

  /* ====================== */
  /* === Delegate access == */
  /* ====================== */

  /** Every signed-in panel: told when a delegate gives or ends its access */
  @SubscribeMessage('joinDelegateAccess')
  @UseGuards(SignedInGuard)
  async handleJoinDelegateAccess(@ConnectedSocket() socket: Socket) {
    socket.join(`user-${socket.data.userId}`);
  }

  /** Delegates watching what users with access for a group do */
  @SubscribeMessage('joinDelegateGrants')
  @UseGuards(DelegateGuard)
  async handleJoinDelegateGrants(@ConnectedSocket() socket: Socket) {
    socket.join(`delegate-grants`);
  }

  @SubscribeMessage('leaveDelegateGrants')
  @UseGuards(DelegateGuard)
  async handleLeaveDelegateGrants(@ConnectedSocket() socket: Socket) {
    socket.leave(`delegate-grants`);
  }

  // Server-side only: a grant was given, changed, started or ended
  handleDelegateGrantChanged(userId: string) {
    this.server.to(`user-${userId}`).emit('delegateGrantChanged');
    this.server.to(`delegate-grants`).emit('delegateGrantsChanged');
  }

  // Server-side only: groups every delegate competes in, which nobody has
  // delegate access for (SPEC-015)
  handleNoFreeDelegate(groups: UncoveredGroup[]) {
    this.server.to(`delegate-grants`).emit('noFreeDelegate', { groups });
  }

  // Server-side only: a user with delegate access did something
  handleDelegateGrantAction(action: { grantId: string; id: string }) {
    this.server.to(`delegate-grants`).emit('delegateGrantAction', {
      id: action.id,
      grantId: action.grantId,
    });
  }

  // Server-side only: called when a station calls a delegate
  handleNewIncident(
    deviceName: string,
    competitorName: string,
    attemptId: string,
    isTutorial = false,
  ) {
    this.logger.log(
      `New ${isTutorial ? 'tutorial ' : ''}incident on station ${deviceName} - ${competitorName}`,
    );
    // Only a tutorial call carries the flag, so real incidents are unchanged
    this.notifyAttemptsChanged();
    this.server.to(`incidents`).emit('newIncident', {
      id: attemptId,
      deviceName,
      competitorName,
      ...(isTutorial && { isTutorial: true }),
    });
  }

  // Server-side only: a tutorial incident was resolved, deleted or expired
  // (SPEC-012); the open lists refetch as after an attempt edit
  handleIncidentsChanged() {
    this.notifyAttemptsChanged();
    this.server.to(`incidents`).emit('attemptUpdated');
  }

  // Server-side only: a group started while a station is still in tutorial
  // mode, or the room's first group of the day ended one (SPEC-012)
  handleTutorialNotice(notice: TutorialNotice) {
    this.server.to(`incidents`).emit('tutorialNotice', notice);
  }

  @SubscribeMessage('attemptUpdated')
  @UseGuards(DelegateGuard)
  handleAttemptUpdated() {
    this.notifyAttemptsChanged();
    this.handleStatisticsUpdated();
    this.server.to(`incidents`).emit('attemptUpdated');
  }

  /**
   * Called whenever attempts may have changed status: a new incident, an
   * edit in the panel, a tutorial incident cleared. The station incidents
   * service listens, so it can re-read them without the gateway depending
   * on it
   */
  onAttemptsChanged(listener: () => void) {
    this.attemptsChangedListeners.push(listener);
  }

  private notifyAttemptsChanged() {
    this.attemptsChangedListeners.forEach((listener) => listener());
  }

  /** The stations with an unresolved attempt; sent to staff when it changes */
  setStationIncidents(incidents: StationIncident[]) {
    if (JSON.stringify(incidents) === JSON.stringify(this.stationIncidents)) {
      return;
    }
    this.stationIncidents = incidents;
    this.server.to(`incidents`).emit('stationIncidents', incidents);
  }

  /* ====================== */
  /* ==== Live Solving ==== */
  /* ====================== */
  @SubscribeMessage('joinLiveSolving')
  async handleJoinLiveSolving(@ConnectedSocket() socket: Socket) {
    socket.join('live-solving');
    socket.emit('currentStations', Array.from(this.stations.values()));
  }

  @SubscribeMessage('leaveLiveSolving')
  async handleLeaveLiveSolving(@ConnectedSocket() socket: Socket) {
    socket.leave('live-solving');
  }

  broadcastCurrentTimeInfo(info: Omit<StationInfo, 'lastSolve'>) {
    this.emitStation({
      ...info,
      lastSolve: this.lastSolves.get(info.espId) ?? null,
    });
  }

  recordLastSolve(espId: number, lastSolve: LastSolve) {
    this.lastSolves.set(espId, lastSolve);
    // A station not heard from yet picks it up with its first packet
    const station = this.stations.get(espId);
    if (station) this.emitStation({ ...station, lastSolve });
  }

  /** Drops a retired or deleted station from live solving */
  forgetStation(espId: number) {
    this.lastSolves.delete(espId);
    if (!this.stations.delete(espId)) return;
    this.server.to('live-solving').emit('stationRemoved', { espId });
  }

  /**
   * Takes a station off live solving while it times a tutorial solve, keeping
   * its last real solve for when it comes back (SPEC-012)
   */
  hideStation(espId: number) {
    if (!this.stations.delete(espId)) return;
    this.server.to('live-solving').emit('stationRemoved', { espId });
  }

  /**
   * A room starting a group, to every venue screen (SPEC-022). The public
   * TV is in the live solving room, so it hears it without signing in.
   */
  announce(announcement: GroupAnnouncement) {
    this.server.to('live-solving').emit('announcement', announcement);
  }

  /** The rooms' groups changed: screens refetch them instead of waiting for their poll */
  roomsUpdated() {
    this.server.to('live-solving').emit('roomsUpdated');
  }

  private emitStation(info: StationInfo) {
    this.stations.set(info.espId, info);
    this.server.to('live-solving').emit('currentTimeInfo', info);
  }
}

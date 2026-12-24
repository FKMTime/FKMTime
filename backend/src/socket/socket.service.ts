import { forwardRef, Inject, Injectable } from '@nestjs/common';
import type * as net from 'net';
import { PersonService } from 'src/person/person.service';
import { PersonForDeviceService } from 'src/person/personForDevice.service';
import { PhoneProof, PhoneTapService } from 'src/phone-key/phone-tap.service';
import { ResultFromDeviceService } from 'src/result/resultFromDevice.service';
import { getRoundInfoFromWcif } from 'wcif-helpers';

import { AppGateway, LiveRound, PendingPenalty } from '../app.gateway';
import { AttendanceService } from '../attendance/attendance.service';
import { CreateAttendaceDto } from '../attendance/dto/createAttendance.dto';
import { CompetitionService } from '../competition/competition.service';
import { AssignCardDto } from '../device/cardAssign';
import { CardAssignService } from '../device/cardAssign.service';
import { DeviceService } from '../device/device.service';
import { DeviceConnectedDto } from '../device/dto/deviceConnected.dto';
import { RequestToConnectDto } from '../device/dto/requestToConnect.dto';
import { UpdateBatteryPercentageDto } from '../device/dto/updateBatteryPercentage.dto';
import { StationErrorService } from '../device/stationError.service';
import {
  StationLinkDto,
  StationSignalService,
} from '../device/stationSignal.service';
import { TUTORIAL_GROUP_ID } from '../device/tutorial';
import { CheckIfAttemptEnteredDto } from '../result/dto/checkIfAttemptEntered.dto';
import { EnterAttemptDto } from '../result/dto/enterAttempt.dto';
import { ResultService } from '../result/result.service';
import { ConnectorStatusService } from './connectorStatus.service';
import { ConnectorStatusDto } from './dto/connectorStatus.dto';
import { CurrentTimeInfoDto } from './dto/currentTimeInfo.dto';

/**
 * The judge's pick as the board shows it: seconds added in steps of 2, as
 * the station's penalty button cycles them (0, +2, +4, …), or -1 for DNF.
 * Anything else (a corrupt or future value) shows no penalty rather than a
 * wrong one. The station sends it as an i8, so 126 is the most it can be.
 */
export const toPendingPenalty = (
  penalty: number | null | undefined,
): PendingPenalty | null =>
  penalty != null &&
  Number.isInteger(penalty) &&
  (penalty === -1 || (penalty >= 0 && penalty <= 126 && penalty % 2 === 0))
    ? penalty
    : null;

@Injectable()
export class SocketService {
  constructor(
    @Inject(forwardRef(() => ResultService))
    private readonly resultService: ResultService,
    @Inject(forwardRef(() => ResultFromDeviceService))
    private readonly resultFromDeviceService: ResultFromDeviceService,
    @Inject(forwardRef(() => DeviceService))
    private readonly deviceService: DeviceService,
    private readonly attendanceService: AttendanceService,
    @Inject(forwardRef(() => CompetitionService))
    private readonly competitionService: CompetitionService,
    private readonly personForDevice: PersonForDeviceService,
    private readonly personService: PersonService,
    @Inject(forwardRef(() => AppGateway))
    private readonly appGateway: AppGateway,
    @Inject(forwardRef(() => StationSignalService))
    private readonly stationSignal: StationSignalService,
    @Inject(forwardRef(() => StationErrorService))
    private readonly stationErrors: StationErrorService,
    @Inject(forwardRef(() => CardAssignService))
    private readonly cardAssign: CardAssignService,
    @Inject(forwardRef(() => PhoneTapService))
    private readonly phoneTaps: PhoneTapService,
    private readonly connectorStatus: ConnectorStatusService,
  ) {}

  async enterAttempt(data: EnterAttemptDto) {
    const reply = await this.resultFromDeviceService.enterAttempt(data);
    return this.stationErrors.handleReply(data.espId, reply);
  }

  async requestToConnectDevice(data: RequestToConnectDto) {
    return await this.deviceService.requestToConnect(data);
  }

  async updateBatteryPercentage(data: UpdateBatteryPercentageDto) {
    return await this.deviceService.updateBatteryPercentage(data);
  }

  async deviceConnected(data: DeviceConnectedDto) {
    if (typeof data?.espId === 'number') {
      this.cardAssign.stationConnected(data.espId);
    }
    const response = await this.deviceService.updateFirmwareVersion(data);
    if (!response.error) {
      await this.competitionService.sendBuzzerVolume(data.espId);
    }
    return response;
  }

  async createAttendance(data: CreateAttendaceDto) {
    const rejected = await this.phoneTaps.check(
      String(data.cardId),
      data.espId,
      data.phone,
    );
    if (rejected) return this.stationErrors.handleReply(data.espId, rejected);
    const reply = await this.attendanceService.createAttendance(data);
    return this.stationErrors.handleReply(data.espId, reply);
  }

  async getServerStatus() {
    return await this.competitionService.serverStatus();
  }

  async getAutoSetupSettings() {
    return await this.competitionService.getAutoSetupSettings();
  }

  async getPersonInfo(
    cardId: string,
    espId: number,
    isCompetitor: boolean,
    phone?: PhoneProof,
  ) {
    const rejected = await this.phoneTaps.check(cardId, espId, phone);
    if (rejected) return this.stationErrors.handleReply(espId, rejected);
    const reply = await this.personForDevice.getPersonInfo(
      cardId,
      espId,
      isCompetitor,
    );
    return this.stationErrors.handleReply(espId, reply);
  }

  async checkIfAttemptEntered(data: CheckIfAttemptEnteredDto) {
    return await this.resultService.checkIfAttemptEntered(data);
  }

  /** The backend failed while handling a station's request (SPEC-010) */
  recordInternalError(espId: unknown, message: string) {
    if (typeof espId !== 'number') return;
    this.stationErrors.record(espId, { key: 'internalError' }, message);
  }

  handleStationLink(data: StationLinkDto) {
    this.stationSignal.recordLink(data);
    // The access point still sees it: online, whatever it's doing
    if (typeof data?.espId === 'number') {
      this.cardAssign.recordStationPacket(data.espId);
    }
  }

  /** What the connector on this connection says about itself (SPEC-018) */
  handleConnectorStatus(data: ConnectorStatusDto, source: net.Socket) {
    this.connectorStatus.record(data, source);
  }

  /** A connection from the connector closed or broke */
  handleConnectorDisconnected(source: net.Socket) {
    this.connectorStatus.disconnected(source);
  }

  /** A card tapped on a station in card mode */
  async assignCard(data: AssignCardDto) {
    return this.cardAssign.assignFromStation(data);
  }

  async handleCurrentTimeInfo(data: CurrentTimeInfoDto) {
    // A competitor's card scanned or a timer running: card mode would cut
    // into their attempt
    this.cardAssign.recordStationPacket(
      data.espId,
      data.competitor != null ||
        data.timerRunning === true ||
        data.inspectionRunning === true,
    );
    // Absent from older firmware and connectors, null while unknown
    if (data.rssi != null) {
      this.stationSignal.recordRssi(data.espId, data.rssi);
    }
    const device = await this.deviceService.getStationByEspIdCached(data.espId);
    // A retired station that's still switched on stays off live solving
    if (device?.retiredAt) return;
    // So does a tutorial solve: it isn't a result (SPEC-012)
    if (data.groupId === TUTORIAL_GROUP_ID) {
      this.appGateway.hideStation(data.espId);
      return;
    }
    const deviceName = device?.name ?? `Station ${data.espId}`;

    let personName: string | null = null;
    let registrantId: number | null = null;
    let personId: string | null = null;
    let avatarUrl: string | null = null;
    let countryIso2: string | null = null;

    if (data.competitor != null) {
      const person = await this.personService.getPersonByCardIdCached(
        data.competitor.toString(),
      );
      if (person) {
        personName = person.name;
        registrantId = person.registrantId ?? null;
        personId = person.id;
        avatarUrl = person.avatarUrl ?? null;
        countryIso2 = person.countryIso2 ?? null;
      }
    }

    let cumulativeLimitCentiseconds: number | null = null;
    let cumulativeRemainingCentiseconds: number | null = null;
    let round: LiveRound | null = null;

    if (data.groupId && personId) {
      const roundId = data.groupId.split('-g')[0];
      const wcif = await this.competitionService.getWcifCached();
      const roundInfo = getRoundInfoFromWcif(roundId, wcif);

      if (roundInfo) {
        round = {
          eventId: roundId.split('-r')[0],
          format: roundInfo.format,
          attempts: await this.resultService.getLiveRoundAttempts(
            personId,
            roundId,
          ),
          personalBest: await this.resultService.getLivePersonalBest(
            personId,
            registrantId,
            roundId,
            wcif,
          ),
        };
      }

      const timeLimit = roundInfo?.timeLimit;
      const cumulativeRoundIds = timeLimit?.cumulativeRoundIds ?? [];

      if (timeLimit && cumulativeRoundIds.length > 0) {
        const roundsIds =
          cumulativeRoundIds.length > 1 ? cumulativeRoundIds : [roundId];
        const used = await this.resultService.getCumulativeSumForMultipleRounds(
          personId,
          roundsIds,
        );
        cumulativeLimitCentiseconds = timeLimit.centiseconds;
        cumulativeRemainingCentiseconds = Math.max(
          0,
          timeLimit.centiseconds - used,
        );
      }
    }

    this.appGateway.broadcastCurrentTimeInfo({
      espId: data.espId,
      deviceName,
      roomId: device?.roomId ?? null,
      personName,
      registrantId,
      avatarUrl,
      countryIso2,
      round,
      pendingPenalty: toPendingPenalty(data.penalty),
      groupId: data.groupId ?? null,
      time: data.time ?? null,
      inspection: data.inspection ?? null,
      timerRunning: data.timerRunning ?? null,
      inspectionRunning: data.inspectionRunning ?? null,
      cumulativeLimitCentiseconds,
      cumulativeRemainingCentiseconds,
      serverReceivedAt: Date.now(),
    });
  }
}

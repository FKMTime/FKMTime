import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { GetUser } from 'src/auth/decorator/getUser.decorator';
import { JwtAuthDto } from 'src/auth/dto/jwt-auth.dto';
import { DelegateGuard } from 'src/auth/guards/delegate.guard';
import { DelegateOrGrantGuard } from 'src/auth/guards/delegateOrGrant.guard';
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';
import { DelegateGrantService } from 'src/delegate-grant/delegateGrant.service';
import { ParseRoundIdPipe } from 'src/roundId.pipe';

import { Role } from '../generated/prisma/client';
import { AssignDnsDto, AssignDnsInRoundDto } from './dto/assignDns.dto';
import { DoubleCheckDto } from './dto/doubleCheck.dto';
import { RemoveResultDto } from './dto/removeResult.dto';
import { ResultService } from './result.service';

@UseGuards(AuthGuard('jwt'))
@Controller('result')
export class ResultController {
  constructor(
    private readonly resultService: ResultService,
    private readonly delegateGrants: DelegateGrantService,
  ) {}

  @Get('round/:roundId')
  async getAllResultsByRoundId(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
    @Query('search') search: string,
  ) {
    return this.resultService.getAllResultsByRound(roundId, search);
  }

  // Read-only: the result is created when the scorecard is saved
  @UseGuards(DelegateGuard)
  @Get('round/:roundId/person/:personId')
  async getResultByRoundIdAndPersonId(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
    @Param('personId') personId: string,
  ) {
    return this.resultService.getResultForScorecard(personId, roundId);
  }

  @UseGuards(DelegateGuard)
  @Get('round/:roundId/double-check')
  async getResultsToDoubleCheckByRoundId(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
  ) {
    return this.resultService.getResultsToDoubleCheckByRoundId(roundId);
  }

  /** Fills the remaining attempts of several results with DNS, all or none */
  @HttpCode(HttpStatus.OK)
  @UseGuards(OrganizerGuard)
  @Post('round/:roundId/assign-dns')
  async assignDnsInRound(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
    @Body() data: AssignDnsInRoundDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return this.resultService.assignDnsOnRemainingAttemptsInRound(
      roundId,
      data.resultIds,
      user.userId,
    );
  }

  /** Rounds that are over with scorecards still missing attempts, for Home */
  @UseGuards(DelegateGuard)
  @Get('unfinished-rounds')
  async getRoundsWithUnfinishedScorecards() {
    return this.resultService.getRoundsWithUnfinishedScorecards();
  }

  @UseGuards(DelegateGuard)
  @Get('round/:roundId/missing-persons')
  async getPersonsWithNoResultsByRoundId(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
  ) {
    return this.resultService.getPersonsWithNoResultsByRoundId(roundId);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(DelegateGuard)
  @Post('double-check')
  async doubleCheckResultsByRoundId(
    @Body() data: DoubleCheckDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return this.resultService.doubleCheckResult(data, user.userId);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(DelegateGuard)
  @Delete('round/:roundId/double-check')
  async undoDoubleCheckResultsByRoundId(
    @Param('roundId', ParseRoundIdPipe) roundId: string,
  ) {
    return this.resultService.undoDoubleCheckResultsByRoundId(roundId);
  }

  @UseGuards(AuthGuard('jwt'))
  @Get('person/:id')
  async getAllResultsByPersonId(
    @Param('id') id: string,
    @GetUser() user: JwtAuthDto,
  ) {
    const isDelegate =
      user.roles.includes(Role.DELEGATE) || user.roles.includes(Role.ADMIN);
    return this.resultService.getAllResultsByPerson(id, isDelegate);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(DelegateGuard)
  @Post(':id/remove')
  async removeResult(
    @Param('id') id: string,
    @Body() data: RemoveResultDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return await this.resultService.removeResult(id, data.reason, user.userId);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(DelegateGuard)
  @Post(':id/bring-back')
  async bringBackResult(@Param('id') id: string) {
    return await this.resultService.bringBackResult(id);
  }

  @UseGuards(DelegateGuard)
  @Get('checks')
  async getResultsChecks(@Query('roundId') roundId: string) {
    return await this.resultService.getResultsChecks(roundId);
  }

  // Also for users with delegate access for a group, for results it covers
  @UseGuards(DelegateOrGrantGuard)
  @Get(':id')
  async getResultById(@Param('id') id: string, @GetUser() user: JwtAuthDto) {
    await this.delegateGrants.authorizeRead(user, { resultId: id });
    return await this.resultService.getResultById(id);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(OrganizerGuard)
  @Post(':id/assign-dns')
  async assignDnsOnRemainingAttempts(
    @Param('id') id: string,
    @Body() data: AssignDnsDto,
    @GetUser() user: JwtAuthDto,
  ) {
    return await this.resultService.assignDnsOnRemainingAttempts(
      id,
      user.userId,
      data,
    );
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(DelegateGuard)
  @Delete(':id')
  async deleteResultById(@Param('id') id: string) {
    return await this.resultService.deleteResultById(id);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(DelegateGuard)
  @Post('round/:roundId/enter')
  async sendRound(@Param('roundId', ParseRoundIdPipe) roundId: string) {
    return await this.resultService.sendRound(roundId);
  }

  @HttpCode(HttpStatus.OK)
  @UseGuards(DelegateGuard)
  @Get(':id/enter')
  async sendResult(@Param('id') id: string) {
    return await this.resultService.sendResult(id);
  }

  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(DelegateGuard)
  @Delete('group/:id/restart')
  async restartGroup(@Param('id') id: string) {
    return await this.resultService.restartGroup(id);
  }
}

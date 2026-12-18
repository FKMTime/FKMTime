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
import { OrganizerGuard } from 'src/auth/guards/organizer.guard';

import type { GroupAnnouncement } from '../competition/groupAnnouncement';
import type { ManualAnnouncement } from './announcement.service';
import { ScreenCommand } from './dto/screen.dto';
import { ScreenService, ScreenSettings } from './screen.service';

/** Every screen, managed or public, is in the live solving room */
const LIVE_SOLVING_ROOM = 'live-solving';
/** The panel's Screens page listens here */
export const SCREENS_ROOM = 'screens';
export const screenRoom = (id: string) => `screen-${id}`;

/**
 * Venue screens (SPEC-022). A screen is a public browser with no account:
 * it joins with the token it got when it was added, or asks for a pairing
 * code while it has none.
 */
@WebSocketGateway()
export class ScreenGateway implements OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(ScreenGateway.name);

  constructor(private readonly screenService: ScreenService) {}

  @SubscribeMessage('joinScreen')
  async handleJoinScreen(
    @ConnectedSocket() socket: Socket,
    @MessageBody() body: { token?: unknown } | undefined,
  ) {
    const token = typeof body?.token === 'string' ? body.token : null;
    if (token) {
      const settings = await this.screenService.connect(token, socket.id);
      if (!settings) {
        socket.emit('screenRevoked');
        return;
      }
      socket.data.screenId = settings.id;
      await socket.join(screenRoom(settings.id));
      socket.emit('screenProgram', settings);
    } else {
      socket.emit('screenPairing', this.screenService.requestCode(socket.id));
    }
    this.broadcast();
  }

  @SubscribeMessage('screenStatus')
  handleScreenStatus(
    @ConnectedSocket() socket: Socket,
    @MessageBody() status: unknown,
  ) {
    const screenId = socket.data.screenId as string | undefined;
    if (!screenId) return;
    this.screenService.recordStatus(screenId, status);
    this.broadcast();
  }

  @SubscribeMessage('joinScreens')
  @UseGuards(OrganizerGuard)
  async handleJoinScreens(@ConnectedSocket() socket: Socket) {
    await socket.join(SCREENS_ROOM);
  }

  @SubscribeMessage('leaveScreens')
  @UseGuards(OrganizerGuard)
  async handleLeaveScreens(@ConnectedSocket() socket: Socket) {
    await socket.leave(SCREENS_ROOM);
  }

  async handleDisconnect(socket: Socket) {
    const changed = await this.screenService
      .dropSocket(socket.id, socket.data?.screenId)
      .catch((error) => {
        this.logger.warn(`Couldn't drop a screen socket: ${error}`);
        return false;
      });
    if (changed) this.broadcast();
  }

  /** Hand the token to the screen that showed the code */
  async paired(socketId: string, token: string, settings: ScreenSettings) {
    const socket = this.server.sockets.sockets.get(socketId);
    if (!socket) return;
    socket.data.screenId = settings.id;
    await socket.join(screenRoom(settings.id));
    await this.screenService.markOnline(settings.id, socketId);
    socket.emit('screenPaired', { token, settings });
  }

  program(settings: ScreenSettings) {
    this.server.to(screenRoom(settings.id)).emit('screenProgram', settings);
  }

  command(id: string, kind: ScreenCommand) {
    this.server.to(screenRoom(id)).emit('screenCommand', { kind });
  }

  revoked(id: string) {
    this.server.to(screenRoom(id)).emit('screenRevoked');
    this.server.in(screenRoom(id)).socketsLeave(screenRoom(id));
  }

  broadcast() {
    this.server.to(SCREENS_ROOM).emit('screensUpdated');
  }

  /**
   * To every screen: managed and public ones are all in the live solving
   * room, and each keeps the ones meant for it. The panel refetches its list.
   */
  announce(announcement: ManualAnnouncement | GroupAnnouncement) {
    this.server.to(LIVE_SOLVING_ROOM).emit('announcement', announcement);
    this.announcementsUpdated();
  }

  announcementCleared(id: string) {
    this.server.to(LIVE_SOLVING_ROOM).emit('announcementCleared', { id });
    this.announcementsUpdated();
  }

  /** The panel refetches the announcements up now */
  announcementsUpdated() {
    this.server.to(SCREENS_ROOM).emit('announcementsUpdated');
  }

  announcementSettingsUpdated() {
    this.server.to(SCREENS_ROOM).emit('announcementSettingsUpdated');
  }

  /** The panel refetches the saved messages */
  announcementPresetsUpdated() {
    this.server.to(SCREENS_ROOM).emit('announcementPresetsUpdated');
  }

  /** The panel refetches the scenes and which one is on */
  scenesUpdated() {
    this.server.to(SCREENS_ROOM).emit('scenesUpdated');
  }
}

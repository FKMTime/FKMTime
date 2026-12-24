import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-jwt';

import { AuthService, isCurrentTokenVersion } from '../auth.service';
import { JwtAuthDto } from '../dto/jwt-auth.dto';

const { SECRET } = process.env;

const extractFromHeader = (req: any): string | null => {
  if (req.hasOwnProperty('handshake')) {
    return req.handshake.auth.token;
  }
  if (req && req.headers && req.headers.authorization) {
    return req.headers.authorization.split(' ')[1];
  }
  return null;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly authService: AuthService) {
    super({
      jwtFromRequest: extractFromHeader,
      secretOrKey: SECRET,
    });
  }

  async validate(payload: any): Promise<JwtAuthDto> {
    const { userId } = payload;

    if (!userId) {
      throw new UnauthorizedException('Invalid token payload');
    }

    const [user, isEnded] = await Promise.all([
      this.authService.userExists(userId),
      this.authService.isSessionEnded(payload.jti),
    ]);

    if (!user) {
      throw new UnauthorizedException('User not found');
    }
    if (isEnded || !isCurrentTokenVersion(payload, user)) {
      throw new UnauthorizedException('Session ended');
    }

    return {
      userId,
      roles: user.roles,
      exp: payload.exp,
      sessionId: payload.jti,
    };
  }
}

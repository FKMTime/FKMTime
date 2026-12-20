import { forwardRef, Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ScramblingDeviceModule } from 'src/scrambling-device/scrambling-device.module';

import { CloudModule } from '../cloud/cloud.module';
import { WcaModule } from '../wca/wca.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { LoginModule } from './login/login.module';
import { JwtStrategy } from './strategy/jwt.strategy';
import { TeamSignInController } from './teamSignIn.controller';
import { TeamSignInService } from './teamSignIn.service';
import { WcaController } from './wca/wca.controller';

const { SECRET } = process.env;

@Global()
@Module({
  imports: [
    forwardRef(() => LoginModule),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({
      secret: SECRET,
      signOptions: { expiresIn: 3600 * 8 },
    }),
    LoginModule,
    CloudModule,
    WcaModule,
    ScramblingDeviceModule,
  ],
  controllers: [AuthController, WcaController, TeamSignInController],
  providers: [AuthService, JwtStrategy, TeamSignInService],
  exports: [AuthService, JwtStrategy, PassportModule],
})
export class AuthModule {}

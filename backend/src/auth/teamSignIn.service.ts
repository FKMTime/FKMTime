import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as oauth from 'oauth4webapi';

import { CloudAuthService } from '../cloud/cloud-auth.service';
import { DbService } from '../db/db.service';
import { Prisma, Role } from '../generated/prisma/client';
import { AuthService } from './auth.service';

interface PendingLogin {
  proof: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  expires: number;
}

const unavailable = () =>
  new ServiceUnavailableException(
    'Cannot reach FKMTime Auth. Try again or use a panel account.',
  );
const refused = () =>
  new ForbiddenException(
    'Team sign-in requires a verified FKMTime team account with a passkey or two-factor sign-in.',
  );
const restart = () =>
  new BadRequestException('Start team sign-in again from this tab.');

@Injectable()
export class TeamSignInService implements OnModuleInit {
  private readonly pending = new Map<string, PendingLogin>();

  constructor(
    private readonly cloud: CloudAuthService,
    private readonly db: DbService,
    private readonly auth: AuthService,
  ) {}

  // Older panels kept no record of which WCA admins were granted manually.
  // Concurrent starts contend for the same row. Only the winner resets roles.
  async onModuleInit() {
    await this.db.$executeRaw`
      WITH first_start AS (
        INSERT INTO data_upgrades (name) VALUES ('reset-wca-admins')
        ON CONFLICT DO NOTHING RETURNING name
      )
      UPDATE users
      SET roles = array_remove(roles, 'ADMIN'::"Role"),
          token_version = token_version + 1, updated_at = NOW()
      WHERE EXISTS (SELECT 1 FROM first_start)
        AND wca_user_id IS NOT NULL AND 'ADMIN'::"Role" = ANY(roles)
    `;
  }

  enabled() {
    return this.cloud.isConfigured();
  }

  private provider() {
    if (!this.enabled()) throw unavailable();
    const origin = this.cloud.origin();
    const url = URL.parse(origin);
    if (!url || url.origin !== origin) throw unavailable();
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
      throw unavailable();
    const issuer = origin + '/api/auth';
    return {
      server: {
        issuer,
        token_endpoint: issuer + '/oauth2/token',
        jwks_uri: issuer + '/jwks',
      },
      client: {
        client_id: process.env.FKMTIME_AUTH_CLIENT_ID ?? '',
        id_token_signed_response_alg: 'EdDSA',
        [oauth.clockTolerance]: 0,
      },
      options: {
        [oauth.allowInsecureRequests]: local,
        signal: AbortSignal.timeout(8000),
      },
    };
  }

  async start(origin: string) {
    // The provider checks this exact address against the panel registration.
    const panel = URL.parse(origin);
    if (
      !panel ||
      panel.origin !== origin ||
      !['http:', 'https:'].includes(panel.protocol)
    )
      throw restart();
    const { server, client, options } = this.provider();
    // Keep the password form within reach if the venue is offline.
    const keys = await fetch(server.jwks_uri, {
      signal: options.signal,
      redirect: 'error',
    }).catch(() => null);
    if (!keys?.ok) throw unavailable();
    await keys.body?.cancel();

    for (const [key, request] of this.pending) {
      if (request.expires <= Date.now()) this.pending.delete(key);
    }
    if (this.pending.size >= 500) throw unavailable();
    const state = oauth.generateRandomState();
    const login = {
      // Only this tab gets the proof. Unlike state it never travels in a URL.
      proof: oauth.generateRandomState(),
      nonce: oauth.generateRandomNonce(),
      verifier: oauth.generateRandomCodeVerifier(),
      redirectUri: origin + '/auth/team',
      expires: Date.now() + 10 * 60_000,
    };
    const url = new URL(server.issuer + '/oauth2/authorize');
    url.search = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: login.redirectUri,
      scope: 'openid profile email',
      state,
      nonce: login.nonce,
      code_challenge_method: 'S256',
      code_challenge: await oauth.calculatePKCECodeChallenge(login.verifier),
    }).toString();
    this.pending.set(state, login);
    return { url: url.href, proof: login.proof };
  }

  async finish(origin: string, state: string, proof: string, code: string) {
    const login = this.pending.get(state);
    this.pending.delete(state);
    if (
      !login ||
      login.proof !== proof ||
      login.expires <= Date.now() ||
      login.redirectUri !== origin + '/auth/team'
    )
      throw restart();

    const { server, client, options } = this.provider();
    let claims: oauth.IDToken | undefined;
    try {
      const params = oauth.validateAuthResponse(
        server,
        client,
        new URLSearchParams({ state, code }),
        state,
      );
      const response = await oauth.authorizationCodeGrantRequest(
        server,
        client,
        oauth.ClientSecretPost(process.env.FKMTIME_AUTH_CLIENT_SECRET ?? ''),
        params,
        login.redirectUri,
        login.verifier,
        options,
      );
      if (response.status >= 500) throw unavailable();
      const tokens = await oauth.processAuthorizationCodeResponse(
        server,
        client,
        response,
        {
          expectedNonce: login.nonce,
          requireIdToken: true,
        },
      );
      await oauth.validateApplicationLevelSignature(server, response, options);
      claims = oauth.getValidatedIdTokenClaims(tokens);
    } catch (error) {
      // Provider errors can contain credentials. Never forward or log them.
      if (
        options.signal.aborted ||
        error instanceof TypeError ||
        error instanceof ServiceUnavailableException
      )
        throw unavailable();
      throw refused();
    }
    if (
      typeof claims?.sub !== 'string' ||
      !claims.sub.trim() ||
      claims.aud !== client.client_id ||
      claims.email_verified !== true ||
      claims.fkm_team !== true
    )
      throw refused();

    const identity = { issuer: server.issuer, subject: claims.sub };
    const fullName =
      typeof claims.name === 'string' && claims.name.trim()
        ? claims.name.trim()
        : 'FKMTime team member';
    const save = () =>
      this.db.teamIdentity.upsert({
        where: { issuer_subject: identity },
        create: {
          ...identity,
          user: { create: { fullName, roles: [Role.ADMIN] } },
        },
        update: { user: { update: { fullName } } },
        select: {
          user: {
            select: {
              id: true,
              username: true,
              fullName: true,
              roles: true,
              tokenVersion: true,
            },
          },
        },
      });
    // Two tabs may complete a first sign-in together (nested Prisma upsert).
    const { user } = await save().catch((error) => {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return save();
      throw error;
    });
    const { tokenVersion, ...profile } = user;
    return {
      token: await this.auth.generateAuthJwt({
        userId: user.id,
        roles: user.roles,
        tokenVersion,
      }),
      userInfo: { ...profile, teamAccount: true },
    };
  }
}

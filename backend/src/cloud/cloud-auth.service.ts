import { Injectable } from '@nestjs/common';

/** How long a token request may take */
const TOKEN_TIMEOUT_MS = 15_000;
/** A token is replaced this long before it expires */
const EXPIRY_MARGIN_MS = 60_000;

interface CachedToken {
  value: string;
  expiresAt: number;
}

/**
 * Signs this instance in to the FKMTime cloud with OAuth client credentials
 * (FKMTIME_AUTH_URL, FKMTIME_AUTH_CLIENT_ID, FKMTIME_AUTH_CLIENT_SECRET).
 * Without them every cloud feature is off.
 */
@Injectable()
export class CloudAuthService {
  private token: CachedToken | null = null;
  private pending: Promise<string> | null = null;

  isConfigured(): boolean {
    return !!(
      process.env.FKMTIME_AUTH_URL &&
      process.env.FKMTIME_AUTH_CLIENT_ID &&
      process.env.FKMTIME_AUTH_CLIENT_SECRET
    );
  }

  /** The cloud's origin, without a trailing slash */
  origin(): string {
    const url = process.env.FKMTIME_AUTH_URL;
    if (!url || !this.isConfigured()) {
      throw new Error('The FKMTime cloud is not configured');
    }
    return url.replace(/\/+$/, '');
  }

  /** A bearer token, cached until shortly before it expires */
  async getToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now()) {
      return this.token.value;
    }
    // Callers at the same moment share one request
    this.pending ??= this.requestToken().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  /** Drops the cached token, e.g. after the cloud answered 401 */
  invalidateToken(): void {
    this.token = null;
  }

  private async requestToken(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: process.env.FKMTIME_AUTH_CLIENT_ID ?? '',
      client_secret: process.env.FKMTIME_AUTH_CLIENT_SECRET ?? '',
      scope: 'venue',
    });
    const response = await fetch(`${this.origin()}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `The token request failed with status ${response.status}`,
      );
    }
    const data = (await response.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof data.access_token !== 'string' || !data.access_token) {
      throw new Error('The token response has no access token');
    }
    const expiresInMs =
      typeof data.expires_in === 'number' && data.expires_in > 0
        ? data.expires_in * 1000
        : 0;
    this.token = {
      value: data.access_token,
      expiresAt: Date.now() + Math.max(expiresInMs - EXPIRY_MARGIN_MS, 0),
    };
    return data.access_token;
  }
}

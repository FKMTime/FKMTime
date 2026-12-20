import { generateKeyPairSync, KeyObject } from 'crypto';
import { once } from 'events';
import * as http from 'http';
import { AddressInfo } from 'net';
import { phoneIdFromPublicKey } from 'src/phone-key/phoneKey';

/** One key as the FKMTime cloud lists it */
export interface FakeCloudKey {
  wcaUserId: number;
  phoneId: string;
  publicKey: string;
  createdAt: string;
}

/** One person's earlier FKMTime competitions as the cloud lists them */
export interface FakeCloudPersonHistory {
  wcaUserId: number;
  competed: number;
  judged: number;
  scrambled: number;
  ran: number;
}

/** A P-256 key pair and how the cloud would list its public half */
export const newPhone = (
  wcaUserId: number,
  createdAt = '2026-01-10T09:00:00.000Z',
) => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  const compressed = compressedPublicKey(publicKey);
  const key: FakeCloudKey = {
    wcaUserId,
    phoneId: phoneIdFromPublicKey(compressed),
    publicKey: compressed.toString('base64url'),
    createdAt,
  };
  return { key, compressed, privateKey };
};

export const compressedPublicKey = (publicKey: KeyObject) => {
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x as string, 'base64url');
  const y = Buffer.from(jwk.y as string, 'base64url');
  return Buffer.concat([Buffer.from([0x02 + (y[y.length - 1] & 1)]), x]);
};

/**
 * The FKMTime cloud's token, phone-keys and person-history endpoints on a local port, with
 * the list, the answers and every request open to the test.
 */
export class FakeCloud {
  keys: FakeCloudKey[] = [];
  etag = '"v1"';
  /** Status the phone-keys endpoint answers with instead of the list */
  failWith: number | null = null;
  /** How many phone-keys requests still get 401 */
  unauthorizedResponses = 0;
  tokenRequests: URLSearchParams[] = [];
  keyRequests: http.IncomingHttpHeaders[] = [];
  history: FakeCloudPersonHistory[] = [];
  /** Status the person-history endpoint answers with instead of the list */
  historyFailWith: number | null = null;
  /** How many person-history requests still get 401 */
  historyUnauthorizedResponses = 0;
  historyRequests: http.IncomingHttpHeaders[] = [];
  teamKey?: object;
  teamToken?: (form: URLSearchParams) => string | null;
  private tokenCounter = 0;

  private constructor(private readonly server: http.Server) {}

  static async start(): Promise<FakeCloud> {
    let cloud: FakeCloud | null = null;
    const server = http.createServer((req, res) => {
      if (!cloud) throw new Error('The fake cloud is not ready');
      void cloud.handle(req, res);
    });
    cloud = new FakeCloud(server);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return cloud;
  }

  get origin() {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** Points the backend at this cloud */
  configure() {
    process.env.FKMTIME_AUTH_URL = this.origin;
    process.env.FKMTIME_AUTH_CLIENT_ID = 'venue-test-client';
    process.env.FKMTIME_AUTH_CLIENT_SECRET = 'venue-test-secret';
  }

  static unconfigure() {
    delete process.env.FKMTIME_AUTH_URL;
    delete process.env.FKMTIME_AUTH_CLIENT_ID;
    delete process.env.FKMTIME_AUTH_CLIENT_SECRET;
  }

  async close() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString();

    if (req.url === '/api/auth/jwks' && this.teamKey) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [this.teamKey] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/api/auth/oauth2/token') {
      const form = new URLSearchParams(body);
      if (this.teamToken && form.get('grant_type') === 'authorization_code') {
        const id_token = this.teamToken(form);
        res.writeHead(id_token ? 200 : 400, {
          'Content-Type': 'application/json',
        });
        res.end(
          JSON.stringify(
            id_token
              ? { id_token, access_token: 'user-token', token_type: 'Bearer' }
              : { error: 'invalid_grant' },
          ),
        );
        return;
      }
      this.tokenRequests.push(form);
      this.tokenCounter++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: `token-${this.tokenCounter}`,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'venue',
        }),
      );
      return;
    }
    if (req.method === 'GET' && req.url === '/api/venue/v1/phone-keys') {
      this.keyRequests.push(req.headers);
      if (
        this.unauthorizedResponses > 0 ||
        req.headers.authorization !== `Bearer token-${this.tokenCounter}`
      ) {
        this.unauthorizedResponses = Math.max(
          0,
          this.unauthorizedResponses - 1,
        );
        res.writeHead(401).end();
        return;
      }
      if (this.failWith) {
        res.writeHead(this.failWith).end();
        return;
      }
      if (req.headers['if-none-match'] === this.etag) {
        res.writeHead(304, { ETag: this.etag }).end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        ETag: this.etag,
      });
      res.end(
        JSON.stringify({ competitionId: 'DummyCompetition', keys: this.keys }),
      );
      return;
    }
    if (req.method === 'GET' && req.url === '/api/venue/v1/person-history') {
      this.historyRequests.push(req.headers);
      if (
        this.historyUnauthorizedResponses > 0 ||
        req.headers.authorization !== `Bearer token-${this.tokenCounter}`
      ) {
        this.historyUnauthorizedResponses = Math.max(
          0,
          this.historyUnauthorizedResponses - 1,
        );
        res.writeHead(401).end();
        return;
      }
      if (this.historyFailWith) {
        res.writeHead(this.historyFailWith).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ persons: this.history }));
      return;
    }
    res.writeHead(404).end();
  }
}

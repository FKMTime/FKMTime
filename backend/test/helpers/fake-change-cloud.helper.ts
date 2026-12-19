import { once } from 'events';
import * as http from 'http';
import { AddressInfo } from 'net';

/** A batch as the cloud received it: the raw body and its parsed form */
export interface ReceivedBatch {
  raw: string;
  body: {
    competitionId: string;
    generation: number;
    streamId: string;
    fromSeq: number;
    toSeq: number;
    toChain: string | null;
    fromChain: string;
    entries: Array<{
      seq: number;
      entity: string;
      id: string;
      data: unknown;
    }>;
  };
  authorization: string | undefined;
}

export type FakeAnswer = {
  status: number;
  body?: unknown;
  /** Answers once this settles, to hold a request open */
  after?: Promise<unknown>;
};

/**
 * The FKMTime cloud's token and change-log endpoints on a local port. Every
 * batch is acknowledged in full unless a scripted answer is queued.
 */
export class FakeChangeCloud {
  batches: ReceivedBatch[] = [];
  tokenRequests = 0;
  /** Answers for the next batches, in order, before acknowledging again */
  answers: Array<FakeAnswer | ((batch: ReceivedBatch) => FakeAnswer)> = [];

  private constructor(private readonly server: http.Server) {}

  static async start(): Promise<FakeChangeCloud> {
    let cloud: FakeChangeCloud | null = null;
    const server = http.createServer((req, res) => {
      if (!cloud) throw new Error('The fake cloud is not ready');
      void cloud.handle(req, res);
    });
    cloud = new FakeChangeCloud(server);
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
    const raw = Buffer.concat(chunks).toString('utf8');

    if (req.method === 'POST' && req.url === '/api/auth/oauth2/token') {
      this.tokenRequests++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          access_token: `token-${this.tokenRequests}`,
          token_type: 'Bearer',
          expires_in: 3600,
          scope: 'venue',
        }),
      );
      return;
    }
    if (req.method === 'POST' && req.url === '/api/venue/v1/changes') {
      const batch: ReceivedBatch = {
        raw,
        body: JSON.parse(raw),
        authorization: req.headers.authorization,
      };
      this.batches.push(batch);
      const next = this.answers.shift();
      const answer = next
        ? typeof next === 'function'
          ? next(batch)
          : next
        : {
            status: 200,
            body: {
              ack: batch.body.toSeq,
              ackChain: batch.body.toChain,
              resend: null,
              rejected: [],
            },
          };
      await answer.after;
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(answer.body === undefined ? '' : JSON.stringify(answer.body));
      return;
    }
    res.writeHead(404).end();
  }
}

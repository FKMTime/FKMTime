import { CloudAuthService } from './cloud-auth.service';

const ENV_KEYS = [
  'FKMTIME_AUTH_URL',
  'FKMTIME_AUTH_CLIENT_ID',
  'FKMTIME_AUTH_CLIENT_SECRET',
] as const;

const tokenResponse = (token: string, expiresIn = 3600) =>
  new Response(
    JSON.stringify({
      access_token: token,
      token_type: 'Bearer',
      expires_in: expiresIn,
      scope: 'venue',
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

describe('CloudAuthService', () => {
  const saved = Object.fromEntries(
    ENV_KEYS.map((key) => [key, process.env[key]]),
  );
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.FKMTIME_AUTH_URL = 'https://cloud.example.test/';
    process.env.FKMTIME_AUTH_CLIENT_ID = 'client';
    process.env.FKMTIME_AUTH_CLIENT_SECRET = 'secret';
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('is off until all three settings are there', () => {
    const service = new CloudAuthService();
    expect(service.isConfigured()).toBe(true);
    expect(service.origin()).toBe('https://cloud.example.test');

    delete process.env.FKMTIME_AUTH_CLIENT_SECRET;

    expect(service.isConfigured()).toBe(false);
    expect(() => service.origin()).toThrow();
  });

  it('asks for a token with client credentials and keeps it', async () => {
    fetchMock.mockResolvedValue(tokenResponse('first'));
    const service = new CloudAuthService();

    expect(await service.getToken()).toBe('first');
    expect(await service.getToken()).toBe('first');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://cloud.example.test/api/auth/oauth2/token');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: 'client_credentials',
      client_id: 'client',
      client_secret: 'secret',
      scope: 'venue',
    });
  });

  it('asks again once the token is invalidated or about to expire', async () => {
    fetchMock
      .mockResolvedValueOnce(tokenResponse('first'))
      .mockResolvedValueOnce(tokenResponse('second', 30))
      .mockResolvedValueOnce(tokenResponse('third'));
    const service = new CloudAuthService();

    expect(await service.getToken()).toBe('first');
    service.invalidateToken();
    // Expires within the margin, so it isn't kept
    expect(await service.getToken()).toBe('second');
    expect(await service.getToken()).toBe('third');
  });

  it('fails when the cloud refuses the credentials', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));

    await expect(new CloudAuthService().getToken()).rejects.toThrow(/401/);
  });
});

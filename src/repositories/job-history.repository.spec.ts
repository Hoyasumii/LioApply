import { JobHistoryRepository } from './job-history.repository';

describe('JobHistoryRepository', () => {
  const prevUrl = process.env.DATABASE_URL;
  const prevUri = process.env.DATABASE_CONNECTION_URI;
  const prevMcp = process.env.LIOAPPLY_MCP_MODE;

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevUrl;
    if (prevUri === undefined) delete process.env.DATABASE_CONNECTION_URI;
    else process.env.DATABASE_CONNECTION_URI = prevUri;
    if (prevMcp === undefined) delete process.env.LIOAPPLY_MCP_MODE;
    else process.env.LIOAPPLY_MCP_MODE = prevMcp;
  });

  it('skips PostgreSQL connection when DATABASE_URL and DATABASE_CONNECTION_URI are absent', async () => {
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_CONNECTION_URI;
    delete process.env.LIOAPPLY_MCP_MODE;

    const repo = new JobHistoryRepository();
    await expect(repo.onModuleInit()).resolves.toBeUndefined();
    const ping = await repo.ping();
    expect(ping.ok).toBe(false);
  });

  it('skips PostgreSQL connection when LIOAPPLY_MCP_MODE=1 even if DATABASE_URL is set', async () => {
    process.env.DATABASE_URL = 'postgresql://invalid:invalid@127.0.0.1:5999/db';
    process.env.LIOAPPLY_MCP_MODE = '1';

    const repo = new JobHistoryRepository();
    await expect(repo.onModuleInit()).resolves.toBeUndefined();
    const ping = await repo.ping();
    expect(ping.ok).toBe(false);
  });
});

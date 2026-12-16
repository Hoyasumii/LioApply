import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  ensureBaselineEnv,
  ensureConfigFromExample,
  readEnvFile,
  updateJobsConfigClassifier,
  upsertEnvVars,
} from './env-setup';

describe('CLI Env & Config Setup Helpers', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lioapply-cli-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('upserts keys in .env while preserving comments and unrelated entries', () => {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(
      envPath,
      '# Meu comentario\nPORT=3000\nCLASSIFIER_PROVIDER=openrouter\n',
      'utf-8',
    );

    upsertEnvVars(envPath, {
      CLASSIFIER_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_test_123',
    });

    const content = fs.readFileSync(envPath, 'utf-8');
    expect(content).toContain('# Meu comentario');
    expect(content).toContain('PORT=3000');
    expect(readEnvFile(envPath)).toEqual({
      PORT: '3000',
      CLASSIFIER_PROVIDER: 'groq',
      GROQ_API_KEY: 'gsk_test_123',
    });
  });

  it('creates baseline .env without overwriting existing values', () => {
    const envPath = path.join(tmpDir, '.env');
    fs.writeFileSync(envPath, 'INSTANCE_NAME=customBot\n', 'utf-8');

    const res = ensureBaselineEnv(tmpDir);
    expect(res.created).toBe(false);
    const parsed = readEnvFile(envPath);
    expect(parsed.INSTANCE_NAME).toBe('customBot');
    expect(parsed.EVOLUTION_API_URL).toBe('http://localhost:8080');
    expect(parsed.DATABASE_URL).toContain('localhost:5432');
  });

  it('copies example config and updates classifier provider in jobs.config.yaml', () => {
    const created = ensureConfigFromExample(
      'cv.base.yaml',
      'cv.base.example.yaml',
      tmpDir,
    );
    expect(created.created).toBe(true);
    expect(fs.existsSync(created.path)).toBe(true);

    const jobsPath = updateJobsConfigClassifier(
      'gemini',
      'gemini-2.5-flash-lite',
      tmpDir,
    );
    const yamlContent = fs.readFileSync(jobsPath, 'utf-8');
    expect(yamlContent).toContain('provider: gemini');
    expect(yamlContent).toContain('model: gemini-2.5-flash-lite');
  });
});

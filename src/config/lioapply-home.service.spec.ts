import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LioApplyHomeService } from './lioapply-home.service';

describe('LioApplyHomeService', () => {
  let tmpDir: string;
  let service: LioApplyHomeService;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lioapply-home-test-'));
    service = new LioApplyHomeService(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('initializes ~/.lioapply structure with default sources and updates config/cv atomically', () => {
    const paths = service.ensureInitialized(tmpDir);
    expect(fs.existsSync(paths.configFile)).toBe(true);
    expect(fs.existsSync(paths.browserProfileDir)).toBe(true);

    const initial = service.readConfig();
    expect(initial.onboarded).toBe(false);
    expect(initial.sources.map((s) => s.id)).toEqual(
      expect.arrayContaining([
        'linkedin',
        'linkedin-posts',
        'glassdoor',
        'remotar',
        'nerdin',
        'google-dork',
      ]),
    );

    const updated = service.updateConfig({
      onboarded: true,
      profile: {
        ...initial.profile,
        targetRoles: ['Backend Node.js'],
        stack: ['TypeScript', 'NestJS'],
      },
    });
    expect(updated.onboarded).toBe(true);
    expect(service.isOnboarded()).toBe(true);
    expect(service.readConfig().profile.stack).toEqual(['TypeScript', 'NestJS']);

    service.updateCvYaml({ name: 'Maria Silva', skills: ['TypeScript'] });
    expect(service.readCvYaml()).toEqual({
      name: 'Maria Silva',
      skills: ['TypeScript'],
    });
  });

  it('migrates legacy jobs.config.yaml and cv.base.yaml when initializing', () => {
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lioapply-legacy-'));
    try {
      fs.writeFileSync(
        path.join(legacyDir, 'jobs.config.yaml'),
        'classifier:\n  provider: gemini\nprofile:\n  targetRoles:\n    - Full Stack\n  stack:\n    - React\n',
      );
      fs.writeFileSync(path.join(legacyDir, 'cv.base.yaml'), 'name: João\n');

      service.ensureInitialized(legacyDir);
      const cfg = service.readConfig();
      expect(cfg.ai.provider).toBe('gemini');
      expect(cfg.profile.targetRoles).toEqual(['Full Stack']);
      expect(cfg.onboarded).toBe(true);
      expect(service.readCvYaml()).toEqual({ name: 'João' });
    } finally {
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});

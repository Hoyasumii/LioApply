import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import {
  assertSafeExternalUrl,
  detectBlockingGateFromHtml,
} from '../../packages/apply/browser-primitives';
import { firstEnv } from '../../utils/env';

interface ManagedSession {
  id: string;
  stagehand: any;
  lastUsedAt: number;
}

const SESSION_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class StagehandBrowserService implements OnModuleDestroy {
  private readonly logger = new Logger(StagehandBrowserService.name);
  private readonly sessions = new Map<string, ManagedSession>();

  constructor(private readonly homeService: LioApplyHomeService) {}

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.sessions.keys()).map((id) => this.closeSession(id)),
    );
  }

  /** Resolves Stagehand model config from `~/.lioapply/config.yaml` and `.env`. */
  resolveStagehandModel(): { modelName: string; apiKey?: string } | undefined {
    const cfg = this.homeService.readConfig();
    if (cfg.browser.model) {
      return {
        modelName: cfg.browser.model,
        apiKey: firstEnv([
          'GEMINI_API_KEY',
          'GOOGLE_GENERATIVE_AI_API_KEY',
          'GROQ_API_KEY',
          'OPENAI_API_KEY',
        ]),
      };
    }

    const provider = cfg.ai.provider;
    if (provider === 'gemini') {
      const apiKey = firstEnv(['GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY']);
      if (apiKey) {
        return {
          modelName: `google/${cfg.ai.model || 'gemini-2.5-flash'}`,
          apiKey,
        };
      }
    }
    if (provider === 'groq') {
      const apiKey = firstEnv(['GROQ_API_KEY']);
      if (apiKey) {
        return {
          modelName: `groq/${cfg.ai.model || 'openai/gpt-oss-120b'}`,
          apiKey,
        };
      }
    }
    return undefined;
  }

  async safeLogin(
    url = 'https://www.linkedin.com/login',
  ): Promise<{ sessionId: string; url: string; message: string }> {
    assertSafeExternalUrl(url);
    const session = await this.getOrCreateSession(undefined, { headless: false });
    const page = await this.getActivePage(session.stagehand);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const currentUrl = String((await page.url().catch(() => url)) || url);
    return {
      sessionId: session.id,
      url: currentUrl,
      message:
        'Navegador local aberto com perfil persistente. Faça o login manualmente na janela; suas credenciais nunca saem da sua máquina.',
    };
  }

  async navigate(
    url: string,
    sessionId?: string,
  ): Promise<{
    sessionId: string;
    url: string;
    title: string;
    blockedGate: string | null;
  }> {
    assertSafeExternalUrl(url);
    const session = await this.getOrCreateSession(sessionId);
    const page = await this.getActivePage(session.stagehand);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const currentUrl = String((await page.url().catch(() => url)) || url);
    const html = String(
      (await page
        .evaluate('document.documentElement.outerHTML')
        .catch(() => '')) || '',
    );
    const gate = detectBlockingGateFromHtml(html, currentUrl);
    return {
      sessionId: session.id,
      url: currentUrl,
      title: String((await page.title().catch(() => '')) || ''),
      blockedGate: gate ? `${gate.type}: ${gate.reason}` : null,
    };
  }

  async extract(
    instruction: string,
    sessionId?: string,
  ): Promise<{ sessionId: string; data: unknown }> {
    const session = await this.getOrCreateSession(sessionId);
    const res = await session.stagehand.extract(instruction);
    return { sessionId: session.id, data: res?.data ?? res };
  }

  async observe(
    instruction?: string,
    sessionId?: string,
  ): Promise<{ sessionId: string; actions: unknown }> {
    const session = await this.getOrCreateSession(sessionId);
    const actions = await session.stagehand.observe(instruction);
    return { sessionId: session.id, actions };
  }

  async act(
    instruction: string,
    sessionId?: string,
  ): Promise<{ sessionId: string; result: unknown }> {
    const session = await this.getOrCreateSession(sessionId);
    const result = await session.stagehand.act(instruction);
    return { sessionId: session.id, result };
  }

  async uploadFile(
    filePath: string,
    selector = 'input[type="file"]',
    sessionId?: string,
  ): Promise<{ sessionId: string; uploaded: string }> {
    const session = await this.getOrCreateSession(sessionId);
    const page = await this.getActivePage(session.stagehand);
    await page.locator(selector).setInputFiles(filePath);
    return { sessionId: session.id, uploaded: path.basename(filePath) };
  }

  async screenshot(
    fileName?: string,
    sessionId?: string,
  ): Promise<{ sessionId: string; path: string }> {
    const session = await this.getOrCreateSession(sessionId);
    const page = await this.getActivePage(session.stagehand);
    const paths = this.homeService.ensureInitialized();
    const outPath = path.join(
      paths.resultsDir,
      fileName || `browser-${Date.now()}.png`,
    );
    const bytes = await page.screenshot();
    fs.writeFileSync(outPath, bytes);
    return { sessionId: session.id, path: outPath };
  }

  async closeSession(sessionId?: string): Promise<{ closed: boolean }> {
    const targetId =
      sessionId || Array.from(this.sessions.keys()).at(-1) || '';
    const session = this.sessions.get(targetId);
    if (!session) return { closed: false };
    this.sessions.delete(targetId);
    await session.stagehand.close().catch((err: unknown) => {
      this.logger.warn(
        `Erro ao fechar Stagehand (${targetId}): ${err instanceof Error ? err.message : String(err)}`,
      );
    });
    return { closed: true };
  }

  protected async createStagehandInstance(overrides?: {
    headless?: boolean;
  }): Promise<any> {
    const { Stagehand, localBrowser } = await import('@browserbasehq/stagehand');
    const cfg = this.homeService.readConfig();
    const paths = this.homeService.ensureInitialized();
    const model = this.resolveStagehandModel();
    const headless = overrides?.headless ?? cfg.browser.headless;
    const userDataDir = cfg.browser.userDataDir || paths.browserProfileDir;

    return Stagehand.create({
      browser: await localBrowser.launch({ headless, userDataDir }),
      ...(model ? { model: model as any } : {}),
    });
  }

  private async getOrCreateSession(
    sessionId?: string,
    overrides?: { headless?: boolean },
  ): Promise<ManagedSession> {
    await this.pruneExpiredSessions();
    if (overrides?.headless === false && this.sessions.size > 0) {
      await this.onModuleDestroy();
      await new Promise((r) => setTimeout(r, 500));
      const profileDir =
        this.homeService.readConfig().browser.userDataDir ||
        this.homeService.getPaths().browserProfileDir;
      for (const lockFile of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
        fs.rmSync(path.join(profileDir, lockFile), { force: true });
      }
    }

    const targetId =
      sessionId && this.sessions.has(sessionId)
        ? sessionId
        : !sessionId
          ? Array.from(this.sessions.keys()).at(-1)
          : undefined;
    if (targetId && this.sessions.has(targetId)) {
      const existing = this.sessions.get(targetId)!;
      existing.lastUsedAt = Date.now();
      return existing;
    }

    const id = sessionId || crypto.randomUUID().slice(0, 8);
    const stagehand = await this.createStagehandInstance(overrides);
    const session: ManagedSession = { id, stagehand, lastUsedAt: Date.now() };
    this.sessions.set(id, session);
    return session;
  }

  private async getActivePage(stagehand: any): Promise<any> {
    const pages = await stagehand.browser.context.pages();
    if (pages?.length) return pages[0];
    return stagehand.browser.context.newPage();
  }

  private async pruneExpiredSessions(): Promise<void> {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.lastUsedAt > SESSION_TTL_MS) {
        await this.closeSession(id);
      }
    }
  }
}

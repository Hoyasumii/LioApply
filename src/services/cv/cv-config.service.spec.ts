import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { buildFriendlyProviderExhaustedMessage } from '../../utils/provider-fallback';
import { CvConfigService } from './cv-config.service';

describe('CvConfigService & provider-fallback messages', () => {
  const prevProvider = process.env.CV_PROVIDER;
  const prevModel = process.env.CV_MODEL;
  const prevFallbacks = process.env.CV_FALLBACK_PROVIDERS;

  beforeEach(() => {
    delete process.env.CV_PROVIDER;
    delete process.env.CV_MODEL;
    delete process.env.CV_FALLBACK_PROVIDERS;
  });

  afterEach(() => {
    if (prevProvider === undefined) delete process.env.CV_PROVIDER;
    else process.env.CV_PROVIDER = prevProvider;
    if (prevModel === undefined) delete process.env.CV_MODEL;
    else process.env.CV_MODEL = prevModel;
    if (prevFallbacks === undefined) delete process.env.CV_FALLBACK_PROVIDERS;
    else process.env.CV_FALLBACK_PROVIDERS = prevFallbacks;
  });

  it('falls back to ~/.lioapply/config.yaml ai.* when jobs.config.yaml and envs are unset', () => {
    const mockHome = {
      readConfig: jest.fn().mockReturnValue({
        ai: {
          provider: 'openrouter',
          model: 'google/gemini-2.5-flash',
          fallbackProviders: ['gemini'],
        },
      }),
      getPaths: jest.fn().mockReturnValue({ cvFile: '/nonexistent/cv.yaml' }),
    };

    const service = new CvConfigService(
      undefined,
      mockHome as unknown as LioApplyHomeService,
    );
    const cfg = service.getCvOptimizationConfig();

    expect(cfg.provider).toBe('openrouter');
    expect(cfg.model).toBe('google/gemini-2.5-flash');
    expect(cfg.fallbackProviders).toEqual(['gemini']);
  });

  it('lets CV_PROVIDER, CV_MODEL, and CV_FALLBACK_PROVIDERS override ~/.lioapply/config.yaml', () => {
    process.env.CV_PROVIDER = 'gemini';
    process.env.CV_MODEL = 'gemini-2.5-flash-lite';
    process.env.CV_FALLBACK_PROVIDERS = 'openrouter';

    const mockHome = {
      readConfig: jest.fn().mockReturnValue({
        ai: {
          provider: 'openrouter',
          model: 'openrouter/free',
          fallbackProviders: ['groq'],
        },
      }),
      getPaths: jest.fn().mockReturnValue({ cvFile: '/nonexistent/cv.yaml' }),
    };

    const service = new CvConfigService(
      undefined,
      mockHome as unknown as LioApplyHomeService,
    );
    const cfg = service.getCvOptimizationConfig();

    expect(cfg.provider).toBe('gemini');
    expect(cfg.model).toBe('gemini-2.5-flash-lite');
    expect(cfg.fallbackProviders).toEqual(['openrouter']);
  });

  it('labels timeout, auth/block, quota, and generic errors accurately', () => {
    expect(
      buildFriendlyProviderExhaustedMessage(
        'cv',
        ['openrouter'],
        'TimeoutError: The operation was aborted due to timeout',
      ),
    ).toContain('Timeout na chamada de IA');

    expect(
      buildFriendlyProviderExhaustedMessage(
        'cv',
        ['groq'],
        'HTTP 403: error code: 1010',
      ),
    ).toContain('Acesso negado ou bloqueado');

    expect(
      buildFriendlyProviderExhaustedMessage(
        'cv',
        ['groq'],
        'HTTP 429: Rate limit exceeded',
      ),
    ).toContain('Limite de IA atingido');

    expect(
      buildFriendlyProviderExhaustedMessage(
        'cv',
        ['openrouter'],
        'HTTP 500: Internal server error',
      ),
    ).toContain('Falha na chamada de IA');
  });
});

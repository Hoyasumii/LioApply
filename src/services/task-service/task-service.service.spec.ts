import { Test, TestingModule } from '@nestjs/testing';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { JobHistoryRepository } from '../../repositories/job-history.repository';
import { JobDeduplicationService } from '../../utils/deduplication';
import { AllProvidersExhaustedError } from '../../utils/provider-fallback';
import { LioAgentService } from '../agent/lio-agent.service';
import { ClassifierService } from '../classifier/classifier.service';
import { WhatsappService } from '../whatsapp-service/whatsapp-service.service';
import { JobDigestFormatter } from './job-digest.formatter';
import { TaskService } from './task-service.service';

describe('TaskService', () => {
  let service: TaskService;
  let mockBotService: { sendMessage: jest.Mock };
  let mockHistoryRepository: { getRecentJobs: jest.Mock; save: jest.Mock };
  let mockAgent: { chat: jest.Mock };
  let mockClassifier: {
    getActiveProviderName: jest.Mock;
    evaluateJobsBatch: jest.Mock;
    getLastExhaustedError: jest.Mock;
  };
  let mockHomeService: { readConfig: jest.Mock };

  beforeEach(async () => {
    process.env.INSTANCE_NAME = 'test-instance';
    process.env.WHATSAPP_NUMBER = '5511999999999';
    mockBotService = {
      sendMessage: jest.fn(),
    };

    mockHistoryRepository = {
      getRecentJobs: jest.fn().mockResolvedValue([]),
      save: jest
        .fn()
        .mockResolvedValue([{ id: 42, url: 'https://example.com/job/1' }]),
    };

    mockAgent = {
      chat: jest.fn().mockResolvedValue({
        steps: 3,
        reply: JSON.stringify([
          {
            title: 'Desenvolvedor Node.js Pleno',
            company: 'LioApply',
            url: 'https://example.com/job/1',
            description: 'Node.js, TypeScript, NestJS',
          },
          {
            title: 'Desenvolvedor Node.js Pleno',
            company: 'LioApply',
            url: 'https://example.com/job/1?utm_source=linkedin',
            description: 'Duplicada',
          },
        ]),
      }),
    };

    mockClassifier = {
      getActiveProviderName: jest.fn().mockReturnValue('groq'),
      evaluateJobsBatch: jest
        .fn()
        .mockResolvedValue([
          { shouldApply: true, score: 90, reason: 'Aprovada' },
        ]),
      getLastExhaustedError: jest.fn().mockReturnValue(null),
    };

    mockHomeService = {
      readConfig: jest.fn().mockReturnValue({
        profile: {
          targetRoles: ['Desenvolvedor Backend'],
          stack: ['Node.js', 'TypeScript'],
          seniority: ['pleno'],
          excludedTerms: ['senior'],
          locations: ['Remoto'],
          workModes: ['remote'],
        },
        sources: [
          {
            id: 'linkedin',
            name: 'LinkedIn',
            url: 'https://linkedin.com/jobs',
            enabled: true,
          },
        ],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TaskService,
        JobDigestFormatter,
        JobDeduplicationService,
        { provide: WhatsappService, useValue: mockBotService },
        { provide: JobHistoryRepository, useValue: mockHistoryRepository },
        { provide: LioAgentService, useValue: mockAgent },
        { provide: ClassifierService, useValue: mockClassifier },
        { provide: LioApplyHomeService, useValue: mockHomeService },
      ],
    }).compile();

    service = module.get<TaskService>(TaskService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('delegates discovery to LioAgentService, deduplicates, classifies, saves IDs, and sends WhatsApp digest', async () => {
    const approved = await service.runAgenticSearch();

    expect(mockAgent.chat).toHaveBeenCalledTimes(1);
    expect(mockClassifier.evaluateJobsBatch).toHaveBeenCalledTimes(1);
    expect(mockClassifier.evaluateJobsBatch).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Desenvolvedor Node.js Pleno',
          company: 'LioApply',
        }),
      ]),
      expect.objectContaining({
        targetRoles: ['Desenvolvedor Backend'],
        targetTechnologies: ['Node.js', 'TypeScript'],
      }),
    );
    expect(mockHistoryRepository.save).toHaveBeenCalledTimes(1);
    expect(mockHistoryRepository.save).toHaveBeenCalledWith([
      expect.objectContaining({ score: 90 }),
    ]);
    expect(approved).toHaveLength(1);
    expect(approved[0].id).toBe(42);
    expect(mockBotService.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does not persist the placeholder score when there is no classifier', async () => {
    const save = jest.fn().mockResolvedValue([]);
    const withoutClassifier = new TaskService(
      mockBotService as unknown as WhatsappService,
      {
        getRecentJobs: jest.fn().mockResolvedValue([]),
        save,
      } as unknown as JobHistoryRepository,
      new JobDigestFormatter(),
      mockAgent as unknown as LioAgentService,
    );
    const approved = await withoutClassifier.runAgenticSearch();
    expect(approved[0].score).toBe(100);
    expect(save).toHaveBeenCalledWith([
      expect.not.objectContaining({ score: expect.anything() as unknown }),
    ]);
  });

  it('sends a friendly WhatsApp alert when all classifier providers are exhausted', async () => {
    mockClassifier.evaluateJobsBatch.mockResolvedValueOnce([
      { shouldApply: false, score: 0, reason: 'exhausted' },
    ]);
    mockClassifier.getLastExhaustedError.mockReturnValueOnce(
      new AllProvidersExhaustedError('classifier', ['groq'], ['429']),
    );

    const approved = await service.runAgenticSearch();

    expect(approved).toEqual([]);
    expect(mockHistoryRepository.save).not.toHaveBeenCalled();
    expect(mockBotService.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining<Record<string, unknown>>({
        text: expect.stringContaining('Limite') as unknown,
      }),
    );
  });

  it('skips WhatsApp digest when schedule.notifyWhatsapp is false', async () => {
    mockHomeService.readConfig.mockReturnValueOnce({
      profile: {
        targetRoles: ['Desenvolvedor Backend'],
        stack: ['Node.js'],
        seniority: ['pleno'],
        excludedTerms: [],
        locations: ['Remoto'],
        workModes: ['remote'],
      },
      sources: [],
      schedule: { enabled: true, cron: '0 * * * *', notifyWhatsapp: false },
    });
    const approved = await service.runAgenticSearch();
    expect(approved).toHaveLength(1);
    expect(mockHistoryRepository.save).toHaveBeenCalledTimes(1);
    expect(mockBotService.sendMessage).not.toHaveBeenCalled();
  });

  it('logs structured summary metrics at the end of runAgenticSearch and exposes getLastRunMetrics (#31)', async () => {
    const logSpy = jest.spyOn(
      (service as unknown as { logger: { log: (...a: unknown[]) => void } })
        .logger,
      'log',
    );

    await service.runAgenticSearch();

    const lastMetrics = service.getLastRunMetrics();
    expect(lastMetrics).toMatchObject({
      scraping: {
        rawCount: 2,
        byProvider: { 'stagehand-agent': 2 },
      },
      deduplication: { duplicatesRemoved: 1, uniqueCandidates: 1 },
      classification: { provider: 'groq', evaluatedCount: 1, approvedCount: 1 },
      persistence: { savedCount: 1, whatsappNotified: true },
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('📊 [Metrics] Resumo da execução: {'),
    );
  });

  it('prunes expired sent_jobs while preserving non-skipped tracked applications (#33)', async () => {
    const queryMock = jest
      .fn()
      .mockResolvedValueOnce({ rows: [{ reg: 'job_applications' }] })
      .mockResolvedValueOnce({ rowCount: 4 });

    const repo = new JobHistoryRepository();
    (repo as unknown as { pool: { query: jest.Mock } }).pool = {
      query: queryMock,
    };

    const removed = await repo.pruneExpiredJobs(60);
    expect(removed).toBe(4);
    expect(queryMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("AND a.status <> 'skipped'"),
      [60],
    );
  });
});

import { Injectable, Logger, Optional } from '@nestjs/common';
import { JobConfigService } from '../../config/job-config.service';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { AgentChatOptions } from '../../interfaces/agent/agent.interface';
import { UserProfileCriteria } from '../../interfaces/classifier/system-one.interface';
import { PipelineExecutionMetrics } from '../../interfaces/health/health.interface';
import { ApprovedJobDto } from '../../interfaces/job-digest/job-digest.interface';
import { JobCandidateInput } from '../../interfaces/JobCandidateInput/IjobcandidateInput';
import { JobHistoryRepository } from '../../repositories/job-history.repository';
import { JobDeduplicationService } from '../../utils/deduplication';
import { LioAgentService } from '../agent/lio-agent.service';
import { EmailSyncService } from '../applications/email-sync.service';
import { ClassifierService } from '../classifier/classifier.service';
import { WhatsappService } from '../whatsapp-service/whatsapp-service.service';
import { JobDigestFormatter } from './job-digest.formatter';

interface AgentDiscoveredJob {
  title?: string;
  company?: string;
  url?: string;
  location?: string;
  description?: string;
  text?: string;
}

@Injectable()
export class TaskService {
  private readonly logger = new Logger(TaskService.name);
  private lastRunMetrics: PipelineExecutionMetrics | null = null;

  constructor(
    private readonly whatsappService: WhatsappService,
    private readonly historyRepository: JobHistoryRepository,
    private readonly digestFormatter: JobDigestFormatter,
    @Optional() private readonly agent?: LioAgentService,
    @Optional() private readonly homeService?: LioApplyHomeService,
    @Optional() private readonly deduplicationService?: JobDeduplicationService,
    @Optional() private readonly classifierService?: ClassifierService,
    @Optional() private readonly emailSyncService?: EmailSyncService,
    @Optional() private readonly configService?: JobConfigService,
  ) {}

  getLastRunMetrics(): PipelineExecutionMetrics | null {
    return this.lastRunMetrics;
  }

  private resolveUserProfile(
    homeProfile?: ReturnType<LioApplyHomeService['readConfig']>['profile'],
  ): UserProfileCriteria {
    if (
      homeProfile &&
      (homeProfile.targetRoles?.length || homeProfile.stack?.length)
    ) {
      return {
        targetRoles: homeProfile.targetRoles || [],
        targetTechnologies: homeProfile.stack || [],
        acceptableLevels: homeProfile.seniority || [],
        excludedLevels: homeProfile.excludedTerms || [],
        locations: [
          ...(homeProfile.locations || []),
          ...(homeProfile.workModes || []),
        ],
      };
    }
    return (
      this.configService?.getUserProfile?.() ?? {
        targetRoles: [],
        targetTechnologies: [],
        acceptableLevels: [],
        excludedLevels: [],
        locations: [],
      }
    );
  }

  private extractCandidatesFromReply(reply: string): JobCandidateInput[] {
    if (!reply) return [];
    const fenceMatch = reply.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidateJson = (fenceMatch ? fenceMatch[1] : reply).trim();
    const arrStart = candidateJson.indexOf('[');
    const arrEnd = candidateJson.lastIndexOf(']');
    if (arrStart === -1 || arrEnd <= arrStart) return [];

    try {
      const parsed: unknown = JSON.parse(
        candidateJson.slice(arrStart, arrEnd + 1),
      );
      if (!Array.isArray(parsed)) return [];
      return (parsed as AgentDiscoveredJob[])
        .map((item) => ({
          title: String(item?.title || '').trim(),
          company: item?.company ? String(item.company).trim() : undefined,
          url: item?.url ? String(item.url).trim() : '',
          location: item?.location ? String(item.location).trim() : undefined,
          text: String(
            item?.description || item?.text || item?.title || '',
          ).trim(),
        }))
        .filter((j) => Boolean(j.title && j.url));
    } catch {
      this.logger.warn(
        'Não foi possível parsear a lista JSON de vagas retornada pelo agente.',
      );
      return [];
    }
  }

  runScrapeJob(): Promise<ApprovedJobDto[]> {
    return this.runAgenticSearch();
  }

  async runAgenticSearch(
    options?: AgentChatOptions,
  ): Promise<ApprovedJobDto[]> {
    if (!this.agent) {
      this.logger.warn('LioAgentService não injetado.');
      return [];
    }

    const startedAt = new Date();
    const scrapeStartedAt = Date.now();
    let rawCount = 0;
    let uniqueCount = 0;
    let approvedCount = 0;
    let savedCount = 0;
    let whatsappNotified = false;
    let scrapingDurationMs = 0;
    let classificationDurationMs = 0;
    let classifierProvider = 'none';
    let classifierExhausted = false;
    const runErrors: string[] = [];

    try {
      if (this.emailSyncService) {
        await this.emailSyncService.syncInbox().catch((err) => {
          this.logger.warn(
            `⚠️ Sync de e-mail ignorado devido a erro: ${err instanceof Error ? err.message : err}`,
          );
        });
      }

      const homeConfig = this.homeService?.readConfig();
      const notifyWhatsapp = homeConfig?.schedule?.notifyWhatsapp !== false;
      const activeSources = (homeConfig?.sources || [])
        .filter((s) => s.enabled)
        .map((s) => `${s.name}${s.url ? ` (${s.url})` : ''}`);
      const profile = this.resolveUserProfile(homeConfig?.profile);

      const prompt = [
        'Execute uma busca agêntica de vagas usando o navegador Stagehand.',
        activeSources.length
          ? `Fontes ativas: ${activeSources.join(', ')}.`
          : 'Use as fontes configuradas em ~/.lioapply/config.yaml.',
        `Perfil alvo: ${JSON.stringify(profile)}.`,
        'Retorne EXCLUSIVAMENTE um bloco JSON com um array de objetos no formato:',
        '[{"title":"...","company":"...","url":"https://...","location":"...","description":"..."}]',
      ].join('\n');

      const discovery = await this.agent.chat('cron-search', prompt, options);
      scrapingDurationMs = Date.now() - scrapeStartedAt;
      const rawCandidates = this.extractCandidatesFromReply(discovery.reply);
      rawCount = rawCandidates.length;

      const existingJobs = await this.historyRepository.getRecentJobs(1000);
      const deduper =
        this.deduplicationService || new JobDeduplicationService();
      const existingKeys = deduper.createKeySet(existingJobs);
      const uniqueCandidates = deduper.deduplicate(
        rawCandidates.map((c) => ({
          title: c.title || '',
          company: c.company || '',
          text: c.text || '',
          location: c.location,
          url: c.url || '',
        })),
        existingKeys,
      );
      uniqueCount = uniqueCandidates.length;

      const approvedJobs: ApprovedJobDto[] = [];
      // Without a classifier the digest shows a placeholder score, which must not be persisted.
      const hasRealScores = Boolean(this.classifierService);
      let classifierExhaustedMessage: string | undefined;

      if (uniqueCandidates.length > 0 && this.classifierService) {
        const classifyStart = Date.now();
        classifierProvider = this.classifierService.getActiveProviderName();
        const evaluations = await this.classifierService.evaluateJobsBatch(
          uniqueCandidates,
          profile,
        );
        classificationDurationMs = Date.now() - classifyStart;
        classifierProvider = this.classifierService.getActiveProviderName();

        const exhausted = this.classifierService.getLastExhaustedError();
        if (exhausted) {
          classifierExhausted = true;
          classifierExhaustedMessage = exhausted.message;
        }

        for (let i = 0; i < uniqueCandidates.length; i++) {
          const ev = evaluations[i];
          const job = uniqueCandidates[i];
          if (ev?.shouldApply) {
            approvedJobs.push({
              title: job.title,
              company: job.company,
              url: job.url,
              previewText: job.text,
              score: ev.score,
              reason: ev.reason,
            });
          }
        }
      } else {
        for (const job of uniqueCandidates) {
          approvedJobs.push({
            title: job.title,
            company: job.company,
            url: job.url,
            previewText: job.text,
            score: 100,
            reason: 'Coletada pelo agente Stagehand (sem classificador ativo).',
          });
        }
      }

      approvedCount = approvedJobs.length;

      if (approvedJobs.length === 0) {
        if (classifierExhaustedMessage && notifyWhatsapp) {
          const instanceName = process.env.INSTANCE_NAME;
          const recipientNumber = process.env.WHATSAPP_NUMBER;
          if (instanceName && recipientNumber) {
            try {
              await this.whatsappService.sendMessage({
                instanceName,
                number: recipientNumber,
                text: classifierExhaustedMessage,
                delay: 1000,
              });
            } catch (err) {
              const errMsg = err instanceof Error ? err.message : String(err);
              runErrors.push(`[whatsapp-alert] ${errMsg}`);
              this.logger.warn(
                `Não foi possível enviar alerta de limite de IA no WhatsApp: ${errMsg}`,
              );
            }
          }
        }
        this.logger.log(
          'Nenhuma nova vaga aprovada passou pelos filtros nesta execução.',
        );
        return [];
      }

      const instanceName = process.env.INSTANCE_NAME;
      const recipientNumber = process.env.WHATSAPP_NUMBER;
      if (!instanceName || !recipientNumber) {
        throw new Error(
          'INSTANCE_NAME e WHATSAPP_NUMBER são obrigatórios para enviar o digest no WhatsApp.',
        );
      }

      const savedRecords =
        (await this.historyRepository.save(
          approvedJobs.map((job) => ({
            url: job.url,
            title: job.title || 'Desenvolvedor',
            company: job.company,
            description: job.previewText,
            ...(hasRealScores ? { score: job.score } : {}),
          })),
        )) || [];
      savedCount = savedRecords.length;

      const urlToId = new Map(
        savedRecords.filter((r) => r.url && r.id).map((r) => [r.url, r.id!]),
      );
      for (const job of approvedJobs) {
        const dbId = urlToId.get(job.url);
        if (dbId) job.id = dbId;
      }

      const savedIds = savedRecords
        .map((r) => r.id)
        .filter((id): id is number => typeof id === 'number');
      if (notifyWhatsapp) {
        try {
          await this.whatsappService.sendMessage({
            instanceName,
            number: recipientNumber,
            text: this.digestFormatter.format(approvedJobs),
            delay: 1500,
          });
          whatsappNotified = true;
        } catch (error) {
          if (
            savedIds.length > 0 &&
            typeof this.historyRepository.deleteByIds === 'function'
          ) {
            await this.historyRepository
              .deleteByIds(savedIds)
              .catch(() => undefined);
          }
          savedCount = 0;
          throw error;
        }
      }
      return approvedJobs;
    } catch (error) {
      runErrors.push(error instanceof Error ? error.message : String(error));
      throw error;
    } finally {
      const finishedAt = new Date();
      const summary: PipelineExecutionMetrics = {
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        totalDurationMs: finishedAt.getTime() - startedAt.getTime(),
        scraping: {
          durationMs: scrapingDurationMs,
          rawCount,
          byProvider: { 'stagehand-agent': rawCount },
          failures: [],
        },
        deduplication: {
          duplicatesRemoved: Math.max(0, rawCount - uniqueCount),
          uniqueCandidates: uniqueCount,
        },
        classification: {
          provider: classifierProvider,
          durationMs: classificationDurationMs,
          evaluatedCount: uniqueCount,
          approvedCount,
          exhausted: classifierExhausted,
        },
        persistence: {
          savedCount,
          whatsappNotified,
        },
        errors: runErrors,
      };

      this.lastRunMetrics = summary;
      this.logger.log(
        `📊 [Metrics] Resumo da execução: ${JSON.stringify(summary)}`,
      );

      const retentionDays =
        this.configService?.getRetentionDays?.() ??
        Number(process.env.JOB_RETENTION_DAYS || 90);
      if (
        retentionDays > 0 &&
        typeof this.historyRepository.pruneExpiredJobs === 'function'
      ) {
        await this.historyRepository
          .pruneExpiredJobs(retentionDays)
          .catch(() => undefined);
      }
    }
  }
}

import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { TaskService } from '../task-service/task-service.service';

export const AGENT_SEARCH_JOB_NAME = 'lio-agentic-search';

@Injectable()
export class AgentSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AgentSchedulerService.name);
  private isRunning = false;
  private unsubscribeConfig?: () => void;

  constructor(
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly homeService: LioApplyHomeService,
    private readonly taskService: TaskService,
  ) {}

  isDaemonMode(): boolean {
    const val = (process.env.LIOAPPLY_DAEMON_MODE || '').trim().toLowerCase();
    return val === '1' || val === 'true';
  }

  onModuleInit(): void {
    if (!this.isDaemonMode()) {
      this.logger.debug(
        'Modo daemon desativado — cron de busca agêntica não será registrado neste processo.',
      );
      return;
    }

    this.unsubscribeConfig = this.homeService.onConfigUpdated(() => {
      this.reloadSchedule();
    });
    this.reloadSchedule();
  }

  onModuleDestroy(): void {
    this.unsubscribeConfig?.();
    this.unsubscribeConfig = undefined;
    this.removeExistingJob();
  }

  reloadSchedule(): { active: boolean; cron?: string } {
    this.removeExistingJob();

    if (!this.isDaemonMode()) {
      return { active: false };
    }

    const { schedule } = this.homeService.readConfig();
    const cronExpr = (schedule?.cron || '').trim();
    if (!schedule?.enabled || !cronExpr) {
      this.logger.log(
        '⏸️ Busca agêntica agendada está desativada em ~/.lioapply/config.yaml.',
      );
      return { active: false };
    }

    const job = new CronJob(cronExpr, () => {
      void this.runScheduledTick();
    });
    this.schedulerRegistry.addCronJob(AGENT_SEARCH_JOB_NAME, job);
    job.start();
    this.logger.log(
      `⏰ Busca agêntica agendada ativa: "${cronExpr}" (${AGENT_SEARCH_JOB_NAME}).`,
    );
    return { active: true, cron: cronExpr };
  }

  async runScheduledTick(): Promise<void> {
    if (this.isRunning) {
      this.logger.warn(
        '⚠️ Busca agêntica agendada anterior ainda em execução; pulando este ciclo para evitar conflito no browser Stagehand.',
      );
      return;
    }

    this.isRunning = true;
    try {
      this.logger.log('⏰ Disparando ciclo agendado de busca agêntica...');
      await this.taskService.runAgenticSearch();
    } catch (error) {
      this.logger.error(
        `❌ Erro no ciclo agendado de busca agêntica: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  private removeExistingJob(): void {
    if (this.schedulerRegistry.doesExist('cron', AGENT_SEARCH_JOB_NAME)) {
      const existing = this.schedulerRegistry.getCronJob(AGENT_SEARCH_JOB_NAME);
      void existing.stop();
      this.schedulerRegistry.deleteCronJob(AGENT_SEARCH_JOB_NAME);
    }
  }
}

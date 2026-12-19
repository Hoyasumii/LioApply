import { SchedulerRegistry } from '@nestjs/schedule';
import { LioApplyHomeService } from '../../config/lioapply-home.service';
import { TaskService } from '../task-service/task-service.service';
import {
  AGENT_SEARCH_JOB_NAME,
  AgentSchedulerService,
} from './agent-scheduler.service';

describe('AgentSchedulerService', () => {
  let schedulerRegistry: SchedulerRegistry;
  let mockHome: {
    readConfig: jest.Mock;
    onConfigUpdated: jest.Mock;
  };
  let mockTask: { runAgenticSearch: jest.Mock };
  let service: AgentSchedulerService;
  let configListener: (() => void) | undefined;

  beforeEach(() => {
    delete process.env.LIOAPPLY_DAEMON_MODE;
    configListener = undefined;
    schedulerRegistry = new SchedulerRegistry();

    mockHome = {
      readConfig: jest.fn().mockReturnValue({
        schedule: {
          enabled: true,
          cron: '0 9,18 * * *',
          notifyWhatsapp: true,
        },
      }),
      onConfigUpdated: jest.fn().mockImplementation((cb: () => void) => {
        configListener = cb;
        return () => {
          configListener = undefined;
        };
      }),
    };

    mockTask = {
      runAgenticSearch: jest.fn().mockResolvedValue([]),
    };

    service = new AgentSchedulerService(
      schedulerRegistry,
      mockHome as unknown as LioApplyHomeService,
      mockTask as unknown as TaskService,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    delete process.env.LIOAPPLY_DAEMON_MODE;
  });

  it('does not register any cron when LIOAPPLY_DAEMON_MODE is disabled (e.g. mcp/cv mode)', () => {
    service.onModuleInit();
    expect(schedulerRegistry.doesExist('cron', AGENT_SEARCH_JOB_NAME)).toBe(
      false,
    );
    expect(mockHome.onConfigUpdated).not.toHaveBeenCalled();
  });

  it('registers and starts the cron job when LIOAPPLY_DAEMON_MODE=1 and schedule.enabled=true', () => {
    process.env.LIOAPPLY_DAEMON_MODE = '1';
    service.onModuleInit();

    expect(schedulerRegistry.doesExist('cron', AGENT_SEARCH_JOB_NAME)).toBe(
      true,
    );
    const job = schedulerRegistry.getCronJob(AGENT_SEARCH_JOB_NAME);
    expect(job.cronTime.source).toBe('0 9,18 * * *');
  });

  it('hot-reloads cron when config.yaml changes and removes it when disabled', () => {
    process.env.LIOAPPLY_DAEMON_MODE = '1';
    service.onModuleInit();
    expect(configListener).toBeDefined();

    mockHome.readConfig.mockReturnValueOnce({
      schedule: {
        enabled: true,
        cron: '*/30 * * * *',
        notifyWhatsapp: true,
      },
    });
    configListener?.();
    expect(
      schedulerRegistry.getCronJob(AGENT_SEARCH_JOB_NAME).cronTime.source,
    ).toBe('*/30 * * * *');

    mockHome.readConfig.mockReturnValueOnce({
      schedule: {
        enabled: false,
        cron: '*/30 * * * *',
        notifyWhatsapp: true,
      },
    });
    configListener?.();
    expect(schedulerRegistry.doesExist('cron', AGENT_SEARCH_JOB_NAME)).toBe(
      false,
    );
  });

  it('prevents overlapping scheduled runs with the execution lock', async () => {
    let release!: () => void;
    mockTask.runAgenticSearch.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );

    const first = service.runScheduledTick();
    await service.runScheduledTick();

    expect(mockTask.runAgenticSearch).toHaveBeenCalledTimes(1);
    release();
    await first;

    await service.runScheduledTick();
    expect(mockTask.runAgenticSearch).toHaveBeenCalledTimes(2);
  });
});

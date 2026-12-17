import { Module } from '@nestjs/common';
import { AppService } from './app.service';
import { AppController } from './app.controller';
import { ApplicationsController } from './controllers/applications.controller';
import { ConfigModule } from '@nestjs/config';
import { WhatsappCommandService } from './services/whatsapp-service/whatsapp-command.service';
import { WhatsappService } from './services/whatsapp-service/whatsapp-service.service';
import { TaskService } from './services/task-service/task-service.service';
import { ApplicationRepository } from './repositories/application.repository';
import { JobHistoryRepository } from './repositories/job-history.repository';
import { LioApplyCoreModule } from '@lioapply/core';
import { LioApplyCvModule, typstCvEngine } from '@lioapply/cv';
import { LioApplyHomeService } from './config/lioapply-home.service';
import { AgentLlmService } from './services/agent/agent-llm.service';
import { LioAgentService } from './services/agent/lio-agent.service';
import { ApplicationTrackingService } from './services/applications/application-tracking.service';
import { EmailSyncService } from './services/applications/email-sync.service';
import { AutoApplyService } from './services/apply/apply.service';
import { StagehandBrowserService } from './services/browser/stagehand-browser.service';
import { CvOptimizationService } from './services/cv/cv-optimization.service';
import { JobPageMetadataService } from './services/cv/job-page-metadata.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    LioApplyCoreModule.register({
      cv: typstCvEngine(
        process.env.CV_BASE_PATH
          ? { baseCv: process.env.CV_BASE_PATH }
          : undefined,
      ),
    }),
    LioApplyCvModule.register(),
  ],
  controllers: [AppController, ApplicationsController],
  providers: [
    AppService,
    WhatsappService,
    WhatsappCommandService,
    TaskService,
    JobHistoryRepository,
    ApplicationRepository,
    ApplicationTrackingService,
    EmailSyncService,
    AutoApplyService,
    CvOptimizationService,
    JobPageMetadataService,
    LioApplyHomeService,
    StagehandBrowserService,
    AgentLlmService,
    LioAgentService,
  ],
})
export class AppModule {}

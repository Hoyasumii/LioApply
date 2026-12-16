import { INestApplicationContext, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from '../app.module';
import { ParsedCliCommand } from '../interfaces/cli/cli.interface';
import { AutoApplyService } from '../services/apply/apply.service';
import { CvOptimizationService } from '../services/cv/cv-optimization.service';
import { TaskService } from '../services/task-service/task-service.service';
import { getEvolutionApiKey, getEvolutionBaseUrl } from '../utils/evolution';
import { HttpValidationPipe } from '../utils/http-security';

async function registerEvolutionWebhook(
  port: number,
  logger: Logger,
): Promise<void> {
  const baseUrl = getEvolutionBaseUrl('http://localhost:8080');
  const apiKey = getEvolutionApiKey();
  const instanceName = process.env.INSTANCE_NAME;

  if (!apiKey || !instanceName) {
    logger.warn(
      '⚠️ apiKey ou INSTANCE_NAME ausentes no .env — pulando auto-registro de webhook na Evolution API.',
    );
    return;
  }

  const baseWebhookUrl =
    process.env.WEBHOOK_PUBLIC_URL ||
    `http://${process.env.WEBHOOK_HOST_IP || '172.17.0.1'}:${port}/webhook/evolution`;
  const webhookSecret = (
    process.env.WEBHOOK_SECRET ||
    process.env.EVOLUTION_WEBHOOK_SECRET ||
    ''
  ).trim();
  const webhookUrl =
    webhookSecret && !baseWebhookUrl.includes('secret=')
      ? `${baseWebhookUrl}${baseWebhookUrl.includes('?') ? '&' : '?'}secret=${encodeURIComponent(webhookSecret)}`
      : baseWebhookUrl;

  try {
    const response = await fetch(`${baseUrl}/webhook/set/${instanceName}`, {
      method: 'POST',
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: webhookUrl,
          byEvents: false,
          base64: false,
          events: ['MESSAGES_UPSERT'],
        },
      }),
    });
    if (response.ok) {
      logger.log(
        `🔗 Webhook registrado automaticamente na Evolution API (${instanceName}) -> ${webhookUrl}`,
      );
    } else {
      logger.warn(
        `⚠️ Evolution API retornou status ${response.status} ao registrar webhook: ${await response.text()}`,
      );
    }
  } catch (err: any) {
    logger.warn(
      `⚠️ Não foi possível registrar webhook na Evolution API (${err.message}).`,
    );
  }
}

async function runCvCommand(
  app: INestApplicationContext,
  target: string,
  logger: Logger,
): Promise<void> {
  if (!target)
    throw new Error(
      'Informe o ID da vaga ou link/descrição. Exemplo: lioapply cv 42',
    );

  const cvService = app.get(CvOptimizationService);
  const cleanTarget = target.replace(/^#/, '');
  const isNumeric = /^\d+$/.test(cleanTarget);

  logger.log(
    `📄 Iniciando geração sob demanda de currículo para: "${target}"...`,
  );
  const result = isNumeric
    ? await cvService.optimizeForStoredJobId(Number(cleanTarget))
    : await cvService.optimizeForCustomInput(target);

  const outputDir = path.resolve(process.cwd(), 'result');
  fs.mkdirSync(outputDir, { recursive: true });
  const localFilePath = path.join(outputDir, result.fileName);
  await fs.promises.writeFile(localFilePath, result.pdfBuffer);
  logger.log(
    `✅ Currículo gerado com sucesso: ${localFilePath} | ${result.evaluation.summaryReason}`,
  );
}

async function runApplyCommand(
  app: INestApplicationContext,
  target: string,
  confirm: boolean,
  logger: Logger,
): Promise<void> {
  if (!target)
    throw new Error(
      'Informe o ID da vaga ou URL. Exemplo: lioapply apply 42 (ou --confirm para enviar)',
    );

  const autoApply = app.get(AutoApplyService);
  const cleanId = target.replace(/^#/, '');
  const dryRes = await autoApply.prepareDryRun(
    /^\d+$/.test(cleanId) ? { sentJobId: Number(cleanId) } : { url: target },
  );
  logger.log(`\n${dryRes.message}`);

  if (confirm && dryRes.status === 'dry_run') {
    const subRes = await autoApply.confirmAndSubmit(dryRes.plan.planId);
    logger.log(`\n${subRes.message}`);
  }
}

/** Executes a parsed runtime CLI command (`mcp`, `listen`, `search`, `cv`, `apply`). */
export async function executeCliCommand(
  parsed: ParsedCliCommand,
): Promise<void> {
  const logger = new Logger('Bootstrap');

  if (parsed.command === 'mcp') {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('npx', ['-y', '@lioapply/mcp'], {
        stdio: 'inherit',
        shell: process.platform === 'win32',
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code && code !== 0) process.exitCode = code;
        resolve();
      });
    });
    return;
  }

  if (parsed.command === 'listen') {
    const httpApp = await NestFactory.create(AppModule);
    httpApp.useGlobalPipes(new HttpValidationPipe());
    httpApp.enableShutdownHooks();
    const port = Number(process.env.PORT || 3000);
    await httpApp.listen(port, '0.0.0.0');
    logger.log(
      `🎧 Receptor de comandos WhatsApp (/webhook/evolution) ativo em 0.0.0.0:${port}.`,
    );
    await registerEvolutionWebhook(port, logger);
    return;
  }

  let app: INestApplicationContext | undefined;
  let exitCode = 0;
  try {
    app = await NestFactory.createApplicationContext(AppModule);
    if (parsed.command === 'cv') {
      await runCvCommand(app, parsed.target, logger);
    } else if (parsed.command === 'apply') {
      await runApplyCommand(app, parsed.target, parsed.confirm, logger);
    } else {
      logger.log('🚀 Container iniciado — executando pipeline de scraping...');
      await app.get(TaskService).runScrapeJob();
    }
  } catch (error) {
    exitCode = 1;
    logger.error('❌ Erro fatal no pipeline:', error);
  } finally {
    await app?.close().catch((closeErr) => {
      logger.warn(
        `⚠️ Erro ao encerrar aplicação: ${closeErr instanceof Error ? closeErr.message : closeErr}`,
      );
    });
    process.exit(exitCode);
  }
}

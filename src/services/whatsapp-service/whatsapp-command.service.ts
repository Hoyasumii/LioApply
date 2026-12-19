import { Injectable, Logger, Optional } from '@nestjs/common';
import { escapeWhatsappMarkdown as esc } from '../../utils/text';
import { LioAgentService } from '../agent/lio-agent.service';
import { ApplicationTrackingService } from '../applications/application-tracking.service';
import { CvOptimizationService } from '../cv/cv-optimization.service';
import {
  parseEvolutionWebhook,
  parseWhatsappBotCommand,
} from '../cv/cv-webhook.parser';
import { WhatsappService } from './whatsapp-service.service';

const HELP_TEXT = [
  '🤖 *Comandos disponíveis no LioApply*',
  '• `/cv <ID>` — Gera currículo em PDF para a vaga `[#ID]`',
  '• `/cv <link ou descrição>` — Gera currículo por link ou texto',
  '• `/applied <ID>` — Marca a vaga `[#ID]` como aplicada',
  '• `/skip <ID>` — Marca a vaga `[#ID]` como ignorada',
  '• `/apply <ID ou URL>` — Delega ao agente Lio (Stagehand) para inspecionar e preparar a candidatura',
  '• `/apply confirm <planId>` — Confirma e envia candidatura preparada pelo agente',
  '• `/status` — Resumo das candidaturas acompanhadas',
  '• `/help` — Lista os comandos disponíveis',
].join('\n');

@Injectable()
export class WhatsappCommandService {
  private readonly logger = new Logger(WhatsappCommandService.name);

  constructor(
    private readonly tracking: ApplicationTrackingService,
    @Optional() private readonly whatsapp?: WhatsappService,
    @Optional() private readonly cvService?: CvOptimizationService,
    @Optional() private readonly agent?: LioAgentService,
  ) {}

  async handleWebhook(payload: Record<string, unknown>) {
    const webhook = parseEvolutionWebhook(payload);
    if (webhook.fromMe) return { status: 'ignored', reason: 'fromMe' };

    const number = webhook.senderNumber || process.env.WHATSAPP_NUMBER;
    const instanceName =
      webhook.instance || process.env.INSTANCE_NAME || 'job-bot';
    const reply = (text: string) =>
      number && instanceName && this.whatsapp
        ? this.whatsapp
            .sendMessage({ instanceName, number, text, delay: 400 })
            .catch(() => undefined)
        : Promise.resolve();

    const cmd = parseWhatsappBotCommand(webhook.text);
    if (!cmd) {
      if (webhook.text.trim().toLowerCase().startsWith('/cv')) {
        return this.cvService
          ? this.cvService.handleEvolutionWebhook(payload)
          : { status: 'ignored', reason: 'CvOptimizationService unavailable' };
      }
      if (this.agent && webhook.text.trim()) {
        const res = await this.agent.chat(
          `wa:${number || 'default'}`,
          webhook.text.trim(),
        );
        await reply(res.reply);
        return { status: 'completed', command: 'agent', steps: res.steps };
      }
      return { status: 'ignored', reason: 'No matching command' };
    }

    try {
      if (cmd.type === 'help') {
        await reply(HELP_TEXT);
        return { status: 'completed', command: 'help' };
      }

      if (
        cmd.type === 'apply_dry_run' ||
        cmd.type === 'apply_confirm' ||
        cmd.type === 'apply_cancel'
      ) {
        if (!this.agent) {
          throw new Error(
            'LioAgentService indisponível para executar o processo de candidatura.',
          );
        }
        const sessionId = `wa:${number || 'default'}`;
        if (cmd.type === 'apply_cancel') {
          const res = await this.agent.chat(sessionId, 'cancelar');
          await reply(res.reply);
          return {
            status: 'completed',
            command: 'apply_cancel',
            cancelled: true,
          };
        }
        if (cmd.type === 'apply_dry_run') {
          const targetRef = cmd.jobId ? `vaga #${cmd.jobId}` : cmd.url;
          await reply(
            `⏳ *Acionando agente Lio (Stagehand)...*\nInspecionando ${targetRef} e preparando a candidatura em modo seguro.`,
          );
          const res = await this.agent.chat(
            sessionId,
            `Prepare a candidatura para ${targetRef} usando o navegador Stagehand. Navegue até a vaga, extraia os detalhes, gere o CV otimizado se necessário e apresente o resumo antes de enviar (NÃO submeta sem minha confirmação).`,
          );
          await reply(res.reply);
          return {
            status: 'completed',
            command: 'apply_dry_run',
            steps: res.steps,
          };
        }
        await reply(
          '🚀 *Confirmando envio da candidatura com o agente Lio...*',
        );
        const res = await this.agent.chat(sessionId, 'confirmar');
        await reply(res.reply);
        return {
          status: 'completed',
          command: 'apply_confirm',
          steps: res.steps,
        };
      }

      if (cmd.type === 'status') {
        const { summary, applications } =
          await this.tracking.listApplications();
        const b = summary.byStatus;
        const recent = applications
          .filter((a) => a.status !== 'skipped')
          .slice(0, 5)
          .map(
            (a) =>
              `• *${esc(a.title)}* (${esc(a.company || '—')}) — \`${a.status}\``,
          );
        await reply(
          [
            `📊 *Status das Candidaturas (${summary.total})*`,
            `📨 Aplicadas: ${b.applied} | 🔎 Triagem: ${b.screening} | 💻 Teste: ${b.technical_test}`,
            `🗣️ Entrevista: ${b.interview} | 🎉 Propostas: ${b.offer} | ❌ Negativas: ${b.rejected}`,
            ...(recent.length ? ['', '*Últimas atualizadas:*', ...recent] : []),
          ].join('\n'),
        );
        return { status: 'completed', command: 'status', summary };
      }

      const status = cmd.type === 'applied' ? 'applied' : 'skipped';
      const app = await this.tracking.trackApplication({
        sentJobId: cmd.jobId,
        status,
        source: 'whatsapp',
      });
      await reply(
        `${status === 'applied' ? '✅' : '⏭️'} Vaga *[#${cmd.jobId}]* → \`${status}\`: *${esc(app.title)}*`,
      );
      return {
        status: 'completed',
        command: cmd.type,
        applicationId: app.id,
        jobStatus: app.status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`⚠️ Falha em /${cmd.type}: ${message}`);
      await reply(`❌ *Erro em /${cmd.type}:* ${message}`);
      return { status: 'error', command: cmd.type, message };
    }
  }
}

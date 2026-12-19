import {
  AgentEvent,
  AgentRunResult,
} from '../../interfaces/agent/agent.interface';
import { ShellProgress } from '../../interfaces/cli/cli.interface';
import { createMarkdownStream } from './markdown';
import { paint } from './text';

const THINKING = '🦁 Lio está pensando...';

const TOOL_LABELS: Record<string, string> = {
  config_read: 'Lendo suas preferências',
  config_update: 'Salvando suas preferências',
  cv_read: 'Lendo seu currículo',
  cv_update: 'Salvando seu currículo',
  browser_safe_login: 'Abrindo o navegador para login',
  browser_navigate: 'Abrindo página',
  browser_extract: 'Extraindo dados da página',
  browser_observe: 'Analisando a página',
  browser_act: 'Interagindo com a página',
  browser_upload: 'Enviando arquivo',
  browser_screenshot: 'Capturando a tela',
  browser_close: 'Fechando o navegador',
  optimize_cv: 'Gerando currículo ATS',
  list_applications: 'Consultando candidaturas',
  track_application: 'Registrando candidatura',
  update_application_status: 'Atualizando candidatura',
};

const toolLabel = (name: string) => TOOL_LABELS[name] ?? `Executando ${name}`;

/** Shows only which step the agent is on; used when its text is not meant for the user. */
export function createStepListener(
  progress: ShellProgress,
): (event: AgentEvent) => void {
  return (event) => {
    if (event.type === 'llm_start') progress.update(THINKING);
    if (event.type === 'tool_start') {
      progress.update(`🔧 ${toolLabel(event.name)}...`);
    }
    if (event.type === 'tool_end' && !event.ok) {
      progress.write(
        `${paint('yellow', '▲')} ${toolLabel(event.name)}: não funcionou\n`,
      );
    }
  };
}

/** Streams the agent's reply as Markdown, interleaved with step progress. */
export function createAgentView(progress: ShellProgress): {
  onEvent: (event: AgentEvent) => void;
  finish: (result?: AgentRunResult) => void;
} {
  const markdown = createMarkdownStream();
  const onStep = createStepListener(progress);
  let streamed = '';
  let visible = false;

  const show = (text: string) => {
    if (!text) return;
    progress.pause();
    progress.write(visible ? text : `\n${paint('bold', '🦁 Lio')}\n${text}`);
    visible = true;
  };
  const endText = () => {
    show(markdown.end());
    streamed = '';
  };

  return {
    onEvent(event) {
      if (event.type === 'text_delta') {
        streamed += event.text;
        show(markdown.push(event.text));
        return;
      }
      if (event.type === 'text_reset') {
        endText();
        if (visible) {
          show(
            `${paint('yellow', '▲ Resposta interrompida; recomeçando com outro provedor.')}\n`,
          );
        }
        progress.update(THINKING);
        return;
      }
      if (event.type !== 'tool_end') endText();
      onStep(event);
    },
    finish(result) {
      const alreadyShown = streamed.trim() === result?.reply.trim();
      endText();
      // Confirmations, handoffs and fallback replies never go through the stream.
      if (result && !alreadyShown) {
        show(markdown.push(result.reply) + markdown.end());
      }
      progress.pause();
      if (visible) progress.write('\n');
    },
  };
}

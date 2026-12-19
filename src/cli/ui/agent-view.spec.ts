import { stripVTControlCharacters } from 'node:util';
import { ShellProgress } from '../../interfaces/cli/cli.interface';
import { createAgentView } from './agent-view';
import { createProgress } from './progress';
import { createShellLogger } from './shell-logger';

function fakeProgress() {
  let out = '';
  const labels: string[] = [];
  const progress: ShellProgress = {
    update: (l) => void labels.push(l),
    pause: () => undefined,
    write: (t) => void (out += t),
  };
  return { progress, labels, text: () => stripVTControlCharacters(out) };
}

describe('createAgentView', () => {
  it('shows tool steps and does not repeat a streamed reply', () => {
    const { progress, labels, text } = fakeProgress();
    const view = createAgentView(progress);
    view.onEvent({ type: 'llm_start' });
    view.onEvent({ type: 'tool_start', name: 'browser_navigate' });
    view.onEvent({ type: 'tool_end', name: 'browser_navigate', ok: false });
    view.onEvent({ type: 'llm_start' });
    view.onEvent({ type: 'text_delta', text: 'Achei **duas** vagas.' });
    view.finish({ reply: 'Achei **duas** vagas.', steps: 2 });
    expect(labels).toContain('🔧 Abrindo página...');
    expect(text()).toContain('▲ Abrindo página: não funcionou');
    expect(text().match(/Achei duas vagas\./g)).toHaveLength(1);
  });

  it('prints replies that never went through the stream', () => {
    const { progress, text } = fakeProgress();
    const view = createAgentView(progress);
    view.onEvent({ type: 'text_delta', text: 'Vou enviar.' });
    view.finish({ reply: 'Confirma? (sim/não)', steps: 1 });
    expect(text()).toContain('Vou enviar.');
    expect(text()).toContain('Confirma? (sim/não)');
  });

  it('tells the user when a partial reply restarts', () => {
    const { progress, text } = fakeProgress();
    const view = createAgentView(progress);
    view.onEvent({ type: 'text_delta', text: 'Meia resp' });
    view.onEvent({ type: 'text_reset' });
    view.onEvent({ type: 'text_delta', text: 'Inteira' });
    view.finish({ reply: 'Inteira', steps: 1 });
    expect(text()).toMatch(/Meia resp\n▲ Resposta interrompida.*\nInteira\n/);
  });
});

describe('createShellLogger', () => {
  it('prints results and problems only while a command runs', () => {
    const { progress, text } = fakeProgress();
    let busy = true;
    const logger = createShellLogger(progress, () => busy);
    logger.log('✅ pronto', 'Bootstrap');
    logger.log('dependencies initialized', 'InstanceLoader');
    logger.error('❌ Falhou:', new Error('ECONNREFUSED'));
    busy = false;
    logger.warn('tarde demais');
    expect(text()).toBe('✅ pronto\n✖ Falhou: ECONNREFUSED\n');
  });
});

describe('createProgress', () => {
  it('writes each label once, without control codes, when not a TTY', () => {
    let out = '';
    const progress = createProgress({
      write: (t: string) => ((out += t), true),
    } as unknown as NodeJS.WritableStream);
    progress.update('a');
    progress.update('a');
    progress.update('b\x1b[2J');
    progress.pause();
    expect(out).toBe('a\nb\n');
  });
});

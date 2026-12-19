import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline/promises';
import { BUILTIN_PROVIDER_PRESETS } from '../services/classifier/providers';
import {
  ensureBaselineEnv,
  ensureConfigFromExample,
  readEnvFile,
  resolveBundledFile,
  updateJobsConfigClassifier,
  upsertEnvVars,
} from './env-setup';
import {
  connectOrCreateEvolutionInstance,
  getEvolutionConnectionState,
  isEvolutionReachable,
  isTcpPortOpen,
  startInfraContainers,
  waitForEvolutionReady,
} from './infra';
import { renderCliBanner, shouldUseColor } from './banner';
import { readPackageVersion } from './router';

async function askLine(promptText: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    return (await rl.question(promptText)).trim();
  } finally {
    rl.close();
  }
}

async function askYesNo(
  promptText: string,
  defaultYes = true,
): Promise<boolean> {
  const suffix = defaultYes ? '[S/n]' : '[s/N]';
  const answer = (await askLine(`${promptText} ${suffix} `)).toLowerCase();
  if (!answer) return defaultYes;
  return (
    answer === 's' || answer === 'sim' || answer === 'y' || answer === 'yes'
  );
}

/** Renders an arrow-key navigable list in TTY terminals, with numeric fallback otherwise. */
async function selectFromList<T>(
  title: string,
  items: Array<{ label: string; value: T }>,
): Promise<T | null> {
  if (!process.stdin.isTTY) {
    process.stdout.write(`${title}\n`);
    items.forEach((item, i) =>
      process.stdout.write(`  ${i + 1}. ${item.label}\n`),
    );
    const raw = await askLine('Escolha o número (ou Enter para cancelar): ');
    const idx = Number.parseInt(raw, 10) - 1;
    return idx >= 0 && idx < items.length ? items[idx].value : null;
  }

  return new Promise((resolve) => {
    let cursor = 0;
    const render = (first = false) => {
      if (!first) {
        process.stdout.write(`\x1b[${items.length + 1}A`);
      }
      process.stdout.write(
        `\x1b[2K${title} (↑/↓ e Enter, Esc para cancelar)\n`,
      );
      for (let i = 0; i < items.length; i += 1) {
        const prefix = i === cursor ? '❯ ' : '  ';
        const line =
          i === cursor
            ? `\x1b[36m${prefix}${items[i].label}\x1b[0m`
            : `${prefix}${items[i].label}`;
        process.stdout.write(`\x1b[2K${line}\n`);
      }
    };

    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
    };

    const onData = (buf: Buffer) => {
      const key = buf.toString('utf8');
      if (key === '\x1b[A' || key === 'k') {
        cursor = (cursor - 1 + items.length) % items.length;
        render();
      } else if (key === '\x1b[B' || key === 'j') {
        cursor = (cursor + 1) % items.length;
        render();
      } else if (key === '\r' || key === '\n') {
        cleanup();
        resolve(items[cursor].value);
      } else if (key === '\x1b' || key === '\x03' || key === 'q') {
        cleanup();
        resolve(null);
      }
    };

    render(true);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

function printCommands(): void {
  process.stdout.write(
    [
      '',
      'Comandos disponíveis:',
      '  /provider             Selecionar e configurar o provedor de IA',
      '  /cv                   Editar seu template de currículo (cv.base.yaml)',
      '  /cv <id|url|texto>    Gerar currículo ATS em PDF para uma vaga',
      '  /whatsapp_instance    Verificar/conectar a instância do WhatsApp (Evolution API)',
      '  /login [url]          Abrir navegador local para Safe Login (ex.: LinkedIn)',
      '  /up                   Subir containers Docker (PostgreSQL + Evolution API)',
      '  /search               Executar busca e classificação de vagas agora',
      '  /help                 Mostrar esta lista de comandos',
      '  /exit                 Sair',
      '  (ou digite qualquer mensagem em linguagem natural para conversar com o Lio)',
      '',
    ].join('\n'),
  );
}

async function handleUpCommand(cwd: string): Promise<boolean> {
  const { path: envPath } = ensureBaselineEnv(cwd);
  const composeFile = resolveBundledFile('docker-compose.yml', cwd);
  if (!composeFile) {
    process.stdout.write('❌ Arquivo docker-compose.yml não encontrado.\n');
    return false;
  }

  process.stdout.write('🐳 Subindo containers PostgreSQL e Evolution API...\n');
  const res = startInfraContainers(composeFile, envPath);
  if (!res.ok) {
    process.stdout.write(`❌ ${res.error}\n`);
    return false;
  }

  const env = readEnvFile(envPath);
  const evolutionUrl =
    env.EVOLUTION_API_URL || env.evolutionApiUrl || 'http://localhost:8080';
  process.stdout.write(
    `⏳ Aguardando Evolution API responder em ${evolutionUrl}...\n`,
  );
  const ready = await waitForEvolutionReady(evolutionUrl);
  if (ready) {
    process.stdout.write('✅ Containers prontos e Evolution API online!\n');
  } else {
    process.stdout.write(
      '⚠️ Containers iniciados, mas a Evolution API ainda está inicializando.\n',
    );
  }
  return true;
}

async function handleProviderCommand(cwd: string): Promise<void> {
  const envPath = path.join(cwd, '.env');
  const currentEnv = readEnvFile(envPath);
  const active =
    currentEnv.CLASSIFIER_PROVIDER || process.env.CLASSIFIER_PROVIDER || 'auto';

  const chosen = await selectFromList(
    `Selecione o provedor de IA (atual: ${active}):`,
    BUILTIN_PROVIDER_PRESETS.map((preset) => ({
      label: `${preset.id.padEnd(11)} — ${preset.label} (modelo padrão: ${preset.model})`,
      value: preset,
    })),
  );

  if (!chosen) {
    process.stdout.write('Operação cancelada.\n');
    return;
  }

  const updates: Record<string, string> = { CLASSIFIER_PROVIDER: chosen.id };
  const primaryKeyEnv = chosen.keyEnvs?.[0];

  if (chosen.requiresKey && primaryKeyEnv) {
    const existing = currentEnv[primaryKeyEnv] || process.env[primaryKeyEnv];
    const hint = existing
      ? ` (Enter para manter atual ****${existing.slice(-4)})`
      : '';
    const keyInput = await askLine(`Informe ${primaryKeyEnv}${hint}: `);
    if (keyInput) {
      updates[primaryKeyEnv] = keyInput;
    } else if (!existing) {
      process.stdout.write(
        `⚠️ Nenhuma chave informada para ${primaryKeyEnv}. Você pode preencher depois no .env.\n`,
      );
    }
  } else if (chosen.id === 'ollama') {
    const urlInput = await askLine(
      `URL do Ollama (Enter para ${chosen.baseUrl}): `,
    );
    if (urlInput) updates.OLLAMA_BASE_URL = urlInput;
  }

  const modelInput = await askLine(
    `Modelo (Enter para manter "${chosen.model}"): `,
  );
  if (modelInput) {
    updates.CLASSIFIER_MODEL = modelInput;
  }

  upsertEnvVars(envPath, updates);
  const configPath = updateJobsConfigClassifier(
    chosen.id,
    modelInput || undefined,
    cwd,
  );
  if (['groq', 'gemini', 'openrouter', 'ollama'].includes(chosen.id)) {
    const { LioApplyHomeService } = await import('../config/lioapply-home.service.js');
    const home = new LioApplyHomeService();
    const current = home.readConfig();
    home.updateConfig({
      ai: {
        ...current.ai,
        provider: chosen.id as 'groq' | 'gemini' | 'openrouter' | 'ollama',
        ...(modelInput ? { model: modelInput } : {}),
      },
    });
  }
  process.stdout.write(
    `✅ Provider "${chosen.id}" salvo em ${envPath} e ${configPath}.\n`,
  );
}

async function handleCvCommand(target: string, cwd: string): Promise<void> {
  if (target) {
    const { executeCliCommand } = await import('./runner.js');
    await executeCliCommand({ command: 'cv', target });
    return;
  }

  const { path: cvPath, created } = ensureConfigFromExample(
    'cv.base.yaml',
    'cv.base.example.yaml',
    cwd,
  );
  if (created) {
    process.stdout.write(`📄 Template inicial criado em ${cvPath}.\n`);
  }

  const editor =
    process.env.VISUAL ||
    process.env.EDITOR ||
    (process.platform === 'win32' ? 'notepad' : 'nano');
  process.stdout.write(`✏️ Abrindo ${cvPath} com "${editor}"...\n`);
  const result = spawnSync(editor, [cvPath], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) {
    process.stdout.write(
      `⚠️ Não foi possível abrir "${editor}" (${result.error.message}). Edite manualmente o arquivo: ${cvPath}\n`,
    );
  } else {
    process.stdout.write('✅ Edição do currículo finalizada.\n');
  }
}

async function handleWhatsappInstanceCommand(cwd: string): Promise<void> {
  const { path: envPath } = ensureBaselineEnv(cwd);
  const env = readEnvFile(envPath);

  const baseUrl =
    env.EVOLUTION_API_URL || env.evolutionApiUrl || 'http://localhost:8080';
  let apiKey = env.AUTHENTICATION_API_KEY || env.apiKey || '';
  let instanceName = env.INSTANCE_NAME || 'lioapply';

  if (!(await isEvolutionReachable(baseUrl))) {
    process.stdout.write(`⚠️ Evolution API não respondeu em ${baseUrl}.\n`);
    if (
      await askYesNo(
        'Deseja subir os containers (PostgreSQL + Evolution API) agora?',
      )
    ) {
      await handleUpCommand(cwd);
    } else {
      return;
    }
  }

  if (!apiKey) {
    apiKey = await askLine(
      'Informe a API Key da Evolution API (AUTHENTICATION_API_KEY): ',
    );
    if (apiKey) upsertEnvVars(envPath, { AUTHENTICATION_API_KEY: apiKey });
  }

  const customInstance = await askLine(
    `Nome da instância (Enter para "${instanceName}"): `,
  );
  if (customInstance) {
    instanceName = customInstance;
    upsertEnvVars(envPath, { INSTANCE_NAME: instanceName });
  }

  process.stdout.write(
    `🔍 Verificando instância "${instanceName}" em ${baseUrl}...\n`,
  );
  const status = await getEvolutionConnectionState(
    baseUrl,
    apiKey,
    instanceName,
  );

  if (status.state === 'open') {
    process.stdout.write(
      `✅ Instância "${instanceName}" conectada e pronta!\n`,
    );
    return;
  }

  if (status.error && status.state === 'unreachable') {
    process.stdout.write(
      `❌ Não foi possível conectar na Evolution API: ${status.error}\n`,
    );
    return;
  }

  process.stdout.write(
    `ℹ️ Status da instância "${instanceName}": ${status.state}.\n`,
  );
  const actionLabel = status.exists
    ? 'Conectar / gerar novo código de pareamento?'
    : 'Criar e conectar a instância agora?';
  if (!(await askYesNo(actionLabel))) return;

  const conn = await connectOrCreateEvolutionInstance(
    baseUrl,
    apiKey,
    instanceName,
    status.exists,
  );
  if (!conn.ok) {
    process.stdout.write(`❌ ${conn.message}\n`);
    return;
  }

  if (conn.pairingCode) {
    process.stdout.write(
      `🔑 Código de pareamento WhatsApp: ${conn.pairingCode}\n`,
    );
  }
  if (conn.qrCode) {
    process.stdout.write(`📱 Payload QR Code: ${conn.qrCode}\n`);
  }
  process.stdout.write(
    `💡 Você também pode escanear o QR pelo painel da Evolution API em ${baseUrl.replace(/\/+$/, '')}/manager\n`,
  );
}

async function runFirstRunCheck(cwd: string): Promise<void> {
  const envResult = ensureBaselineEnv(cwd);
  const jobsConfigResult = ensureConfigFromExample(
    'jobs.config.yaml',
    'jobs.config.example.yaml',
    cwd,
  );
  const env = readEnvFile(envResult.path);
  for (const [key, val] of Object.entries(env)) {
    if (val && !process.env[key]) {
      process.env[key] = val;
    }
  }
  const evolutionUrl =
    env.EVOLUTION_API_URL || env.evolutionApiUrl || 'http://localhost:8080';

  const [pgUp, evoUp] = await Promise.all([
    isTcpPortOpen('127.0.0.1', 5432),
    isEvolutionReachable(evolutionUrl),
  ]);
  const provider =
    env.CLASSIFIER_PROVIDER ||
    process.env.CLASSIFIER_PROVIDER ||
    'não definido';
  const hasCv = fs.existsSync(path.join(cwd, 'cv.base.yaml'));

  if (envResult.created || jobsConfigResult.created) {
    process.stdout.write(
      '✨ Arquivos iniciais preparados (.env / jobs.config.yaml).\n',
    );
  }

  process.stdout.write(
    [
      `  • Provider IA: ${provider}`,
      `  • Currículo (cv.base.yaml): ${hasCv ? '✅ configurado' : '⚠️ pendente (use /cv)'}`,
      `  • PostgreSQL (5432): ${pgUp ? '✅ online' : '❌ offline'}`,
      `  • Evolution API: ${evoUp ? '✅ online' : '❌ offline'}`,
      '',
    ].join('\n'),
  );

  if (!pgUp || !evoUp) {
    if (
      await askYesNo(
        'Deseja subir os containers Docker (PostgreSQL + Evolution API) agora?',
      )
    ) {
      await handleUpCommand(cwd);
    }
  }
}

/** Interactive slash-command onboarding and runtime shell (`lioapply` without args). */
export async function runInteractiveCli(cwd = process.cwd()): Promise<void> {
  const version = readPackageVersion();
  process.stdout.write(
    `${renderCliBanner(version, { subtitle: 'CLI Interativa & Onboarding' })}\n`,
  );

  await runFirstRunCheck(cwd);
  printCommands();

  const promptLabel = shouldUseColor()
    ? '\x1b[36mlioapply>\x1b[0m '
    : 'lioapply> ';

  const cliHolder: {
    agent?: import('../services/agent/lio-agent.service.js').LioAgentService;
    browser?: import('../services/browser/stagehand-browser.service.js').StagehandBrowserService;
  } = {};

  const getCliAgent = async () => {
    if (!cliHolder.agent) {
      const { LioApplyHomeService } = await import('../config/lioapply-home.service.js');
      const { AgentLlmService } = await import('../services/agent/agent-llm.service.js');
      const { BrowserHandoffService } = await import('../services/browser/browser-handoff.service.js');
      const { StagehandBrowserService } = await import('../services/browser/stagehand-browser.service.js');
      const { LioAgentService } = await import('../services/agent/lio-agent.service.js');
      const home = new LioApplyHomeService();
      const browser = new StagehandBrowserService(home, new BrowserHandoffService());
      cliHolder.browser = browser;
      cliHolder.agent = new LioAgentService(home, new AgentLlmService(home), browser);
    }
    return cliHolder.agent;
  };

  while (true) {
    const raw = await askLine(promptLabel);
    if (!raw) continue;

    const [cmdRaw, ...rest] = raw.split(/\s+/);
    const cmd = cmdRaw.toLowerCase();
    const arg = rest.join(' ').trim();

    if (
      cmd === '/exit' ||
      cmd === '/quit' ||
      cmd === 'exit' ||
      cmd === 'quit'
    ) {
      await cliHolder.browser?.onModuleDestroy();
      process.stdout.write('Até mais! 👋\n');
      break;
    }
    if (cmd === '/help' || cmd === 'help') {
      printCommands();
      continue;
    }
    if (cmd === '/provider') {
      await handleProviderCommand(cwd);
      continue;
    }
    if (cmd === '/cv') {
      await handleCvCommand(arg, cwd);
      continue;
    }
    if (cmd === '/whatsapp_instance') {
      await handleWhatsappInstanceCommand(cwd);
      continue;
    }
    if (cmd === '/up') {
      await handleUpCommand(cwd);
      continue;
    }
    if (cmd === '/search') {
      const { executeCliCommand } = await import('./runner.js');
      await executeCliCommand({ command: 'search' });
      continue;
    }
    if (cmd === '/login') {
      const { LioApplyHomeService } = await import('../config/lioapply-home.service.js');
      const { StagehandBrowserService } = await import('../services/browser/stagehand-browser.service.js');
      const browser = new StagehandBrowserService(new LioApplyHomeService());
      const res = await browser.safeLogin(arg || undefined);
      process.stdout.write(`🔐 ${res.message}\n`);
      continue;
    }

    if (raw.startsWith('/')) {
      process.stdout.write(
        `Comando não reconhecido: "${cmdRaw}". Digite /help para ver as opções.\n`,
      );
      continue;
    }

    try {
      const agent = await getCliAgent();
      const res = await agent.chat('cli', raw);
      process.stdout.write(`\n🤖 Lio: ${res.reply}\n\n`);
    } catch (err) {
      process.stdout.write(
        `❌ Erro no agente: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }
}

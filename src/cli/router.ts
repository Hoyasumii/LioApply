import * as fs from 'fs';
import * as path from 'path';
import {
  CliParseOptions,
  ParsedCliCommand,
} from '../interfaces/cli/cli.interface';

const extractFlagTarget = (
  args: string[],
  flagIndex: number,
  excludeFlags: string[] = [],
): string => {
  const flag = args[flagIndex];
  if (flag.includes('=')) return flag.split('=').slice(1).join('=').trim();
  return args
    .slice(flagIndex + 1)
    .filter((arg) => !excludeFlags.includes(arg))
    .join(' ')
    .trim();
};

/** Parses CLI subcommands and legacy `--flag` aliases into a typed command object. */
export function parseCliArgs(
  argv: string[],
  options?: CliParseOptions,
): ParsedCliCommand {
  const args = argv.map((a) => a.trim()).filter(Boolean);
  if (args.length === 0) return { command: options?.defaultCommand ?? 'help' };

  const [first, ...rest] = args;

  if (
    first === '-h' ||
    first === '--help' ||
    first === 'help' ||
    args.includes('--help') ||
    args.includes('-h')
  ) {
    return { command: 'help' };
  }
  if (first === '-v' || first === '--version' || first === 'version') {
    return { command: 'version' };
  }
  if (first === 'mcp' || args.includes('--mcp')) {
    return { command: 'mcp' };
  }
  if (first === 'start' || first === 'daemon') {
    return { command: 'start' };
  }
  if (first === 'listen' || args.includes('--listen')) {
    return { command: 'listen' };
  }
  if (first === 'search') {
    return { command: 'search' };
  }
  if (first === 'interactive' || first === 'shell') {
    return { command: 'interactive' };
  }

  if (first === 'cv') {
    return { command: 'cv', target: rest.join(' ').trim() };
  }
  const cvFlagIdx = args.findIndex(
    (a) => a === '--cv' || a.startsWith('--cv='),
  );
  if (cvFlagIdx !== -1) {
    return { command: 'cv', target: extractFlagTarget(args, cvFlagIdx) };
  }

  if (first === 'apply') {
    const confirm = rest.includes('--confirm');
    const target = rest
      .filter((a) => a !== '--confirm')
      .join(' ')
      .trim();
    return { command: 'apply', target, confirm };
  }
  const applyFlagIdx = args.findIndex(
    (a) => a === '--apply' || a.startsWith('--apply='),
  );
  if (applyFlagIdx !== -1) {
    const confirm = args.includes('--confirm');
    return {
      command: 'apply',
      target: extractFlagTarget(args, applyFlagIdx, ['--confirm']),
      confirm,
    };
  }

  return { command: 'unknown', unknownArg: first };
}

/** Reads the package version from the nearest `package.json` relative to compiled output or source. */
export function readPackageVersion(): string {
  for (const rel of ['../../package.json', '../../../package.json']) {
    const candidate = path.resolve(__dirname, rel);
    if (!fs.existsSync(candidate)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as {
        name?: string;
        version?: string;
      };
      if (pkg.name === 'lioapply' && pkg.version) return pkg.version;
    } catch {
      // ignore malformed package.json
    }
  }
  return '0.0.0';
}

export function formatHelpText(version: string): string {
  return [
    `LioApply v${version} — Autonomous AI Career Agent, ATS CV Tailoring & MCP CLI`,
    '',
    'Uso:',
    '  lioapply                      Inicia o modo interativo de onboarding e comandos (/provider, /cv, /whatsapp_instance)',
    '  lioapply <comando> [opções]',
    '',
    'Comandos:',
    '  start                         Inicia o daemon do agente (webhook WhatsApp, /board e cron de busca agêntica)',
    '  search                        Executa uma busca agêntica one-shot com Stagehand',
    '  cv <id|url|descrição>         Gera currículo ATS personalizado em PDF via Typst',
    '  apply <id|url> [--confirm]    Delega candidatura ao agente Lio (Stagehand)',
    '  listen                        Inicia o servidor HTTP (/health, /board, /webhook/evolution) e cron do agente',
    '  mcp                           Inicia o servidor Model Context Protocol (JSON-RPC 2.0 stdio)',
    '',
    'Opções globais:',
    '  -h, --help                    Exibe esta ajuda',
    '  -v, --version                 Exibe a versão instalada',
  ].join('\n');
}

/** Shared lightweight entrypoint: resolves help/version/errors synchronously and lazy-loads NestJS only for runtime commands. */
export async function runCliEntry(
  argv: string[],
  defaultCommand: 'help' | 'search' | 'interactive',
): Promise<void> {
  const parsed = parseCliArgs(argv, { defaultCommand });

  if (parsed.command === 'help') {
    process.stdout.write(`${formatHelpText(readPackageVersion())}\n`);
    return;
  }
  if (parsed.command === 'version') {
    process.stdout.write(`${readPackageVersion()}\n`);
    return;
  }
  if (parsed.command === 'unknown') {
    process.stderr.write(
      `Comando desconhecido: "${parsed.unknownArg}". Execute "lioapply --help" para ver os comandos.\n`,
    );
    process.exitCode = 1;
    return;
  }
  if (parsed.command === 'interactive') {
    const { runInteractiveCli } = await import('./interactive.js');
    await runInteractiveCli();
    return;
  }

  const { executeCliCommand } = await import('./runner.js');
  await executeCliCommand(parsed);
}

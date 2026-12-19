import { LoggerService } from '@nestjs/common';
import { ShellProgress } from '../../interfaces/cli/cli.interface';
import { paint, sanitizeTerminalText } from './text';

/**
 * Routes NestJS logs into the shell: results from `Bootstrap` and problems are printed,
 * the rest is dropped because agent events already report progress. Silent while the user types.
 */
export function createShellLogger(
  progress: ShellProgress,
  isBusy: () => boolean,
): LoggerService {
  const toText = (value: unknown) =>
    sanitizeTerminalText(
      value instanceof Error
        ? value.message
        : typeof value === 'string'
          ? value
          : JSON.stringify(value),
    );
  // Messages often open with their own ❌/⚠️, which the shell marker already conveys.
  const toProblem = (value: unknown) =>
    toText(value).replace(/^(?:❌|⚠️|⚠|ℹ️)\s*/u, '');
  const print = (text: string) => {
    if (isBusy()) progress.write(`${text}\n`);
  };

  return {
    log(message: unknown, context?: string) {
      if (context === 'Bootstrap') print(toText(message));
    },
    warn(message: unknown) {
      print(`${paint('yellow', '▲')} ${toProblem(message)}`);
    },
    error(message: unknown, ...rest: unknown[]) {
      const cause = rest.find((r) => r instanceof Error);
      print(
        `${paint('red', '✖')} ${toProblem(message)}${cause ? ` ${toText(cause)}` : ''}`,
      );
    },
  };
}

import { ShellProgress } from '../../interfaces/cli/cli.interface';
import { paint, sanitizeTerminalText, truncateText } from './text';

const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

/**
 * Single-line spinner. Unlike clack's, it never takes stdin into raw mode: there, Ctrl+C
 * exits the process at once and would leave the agent's Chromium running.
 */
export function createProgress(
  output: NodeJS.WritableStream & {
    isTTY?: boolean;
    columns?: number;
  } = process.stdout,
): ShellProgress {
  const animated = Boolean(output.isTTY) && process.env.TERM !== 'dumb';
  let timer: NodeJS.Timeout | undefined;
  let label = '';
  let frame = 0;
  let startedAt = 0;

  const draw = () => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    const suffix = seconds >= 3 ? ` (${seconds}s)` : '';
    const text = truncateText(
      `${label}${suffix}`,
      Math.max(10, (output.columns ?? 80) - 3),
    );
    const glyph = paint('cyan', FRAMES[frame % FRAMES.length]);
    frame += 1;
    output.write(`\r\x1b[2K${glyph} ${text}`);
  };
  const pause = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    output.write('\r\x1b[2K\x1b[?25h');
  };

  const progress: ShellProgress = {
    update(next) {
      const clean = sanitizeTerminalText(next).replace(/\s+/g, ' ').trim();
      if (!animated) {
        if (clean !== label) output.write(`${clean}\n`);
        label = clean;
        return;
      }
      label = clean;
      if (!timer) {
        startedAt = Date.now();
        output.write('\x1b[?25l');
        timer = setInterval(draw, 80);
        timer.unref();
      }
      draw();
    },
    pause,
    write(text) {
      const wasRunning = Boolean(timer);
      const elapsedFrom = startedAt;
      pause();
      output.write(text);
      if (wasRunning && text.endsWith('\n')) {
        progress.update(label);
        startedAt = elapsedFrom;
      }
    },
  };
  return progress;
}

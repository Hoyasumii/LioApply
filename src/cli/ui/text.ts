import { styleText, stripVTControlCharacters } from 'node:util';
import { ColorDepth } from '../../interfaces/cli/cli.interface';

type TextStyle = Parameters<typeof styleText>[0];

/** Determines whether ANSI colors should be emitted for the target stream. */
export function shouldUseColor(
  stream: { isTTY?: boolean } = process.stdout,
): boolean {
  if (process.env.NO_COLOR !== undefined || process.env.TERM === 'dumb')
    return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY);
}

/** Picks truecolor only when the terminal advertises it; 256 colors otherwise. */
export function detectColorDepth(
  stream: { isTTY?: boolean } = process.stdout,
): ColorDepth {
  if (!shouldUseColor(stream)) return 'none';
  return /^(truecolor|24bit)$/i.test(process.env.COLORTERM || '')
    ? 'truecolor'
    : '256';
}

/** Applies a Node `styleText` style, honoring NO_COLOR and non-TTY output. */
export function paint(
  style: TextStyle,
  text: string,
  color = shouldUseColor(),
): string {
  return color ? styleText(style, text, { validateStream: false }) : text;
}

/** Strips escape sequences and control characters from untrusted text (LLM replies, job pages, APIs). */
export function sanitizeTerminalText(text: string): string {
  return (
    stripVTControlCharacters(text)
      .replace(/\r\n?/g, '\n')
      // \p{Cc} = control characters; tab and newline are the only ones kept.
      .replace(/(?![\t\n])\p{Cc}/gu, '')
  );
}

const graphemes = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' });
const WIDE =
  /\p{Emoji_Presentation}|\ufe0f|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/u;

/** Terminal columns taken by `text`, ignoring ANSI codes and counting emoji/CJK as two. */
export function visibleWidth(text: string): number {
  let width = 0;
  for (const { segment } of graphemes.segment(stripVTControlCharacters(text))) {
    width += WIDE.test(segment) ? 2 : 1;
  }
  return width;
}

/** Cuts plain text to `max` columns, marking the cut with an ellipsis. */
export function truncateText(text: string, max: number): string {
  if (visibleWidth(text) <= max) return text;
  let out = '';
  let width = 0;
  for (const { segment } of graphemes.segment(text)) {
    const next = WIDE.test(segment) ? 2 : 1;
    if (width + next > max - 1) break;
    out += segment;
    width += next;
  }
  return max > 0 ? `${out}…` : '';
}

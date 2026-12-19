import { MarkdownStream } from '../../interfaces/cli/cli.interface';
import { renderTable } from './table';
import { paint, sanitizeTerminalText, shouldUseColor } from './text';

const INLINE =
  /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)\]]*[^\s<>)\].,;:!?*_`])|\*\*(.+?)\*\*|(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g;

function hyperlink(url: string, color: boolean): string {
  return color
    ? `\x1b]8;;${url}\x1b\\${paint(['cyan', 'underline'], url)}\x1b]8;;\x1b\\`
    : url;
}

/** Renders inline Markdown. Link targets stay visible so the label cannot disguise them. */
export function renderInline(text: string, color: boolean): string {
  return text.replace(
    INLINE,
    (
      match: string,
      code?: string,
      label?: string,
      href?: string,
      bare?: string,
      bold?: string,
      italic?: string,
    ) => {
      if (code) return paint('cyan', code, color);
      if (label && href) {
        const link = hyperlink(href, color);
        return label === href ? link : `${label} (${link})`;
      }
      if (bare) return hyperlink(bare, color);
      if (bold) return paint('bold', renderInline(bold, color), color);
      if (italic) return paint('italic', renderInline(italic, color), color);
      return match;
    },
  );
}

/** True while the tail of `text` may still turn into a longer inline element. */
function hasOpenInline(text: string): boolean {
  const withoutClosed = text.replace(INLINE, '');
  return /[*`[]/.test(withoutClosed);
}

const FENCE = /^\s*(```|~~~)/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
// Line starts that only make sense as a whole line (headings, fences, tables, rules, quotes)
// or that are still too short to classify.
const WHOLE_LINE = /^\s*(#|`{2}|~{2}|\||>|[-*_]{2}(?!\S*[^\s*_-]))/;
const UNDECIDED = /^\s*(?:[-*+_`~]?|\d+[.)]?|[-*+]\s+|\d+[.)]\s+)$/;

/** Incremental Markdown renderer: prose streams word by word, blocks are emitted when complete. */
export function createMarkdownStream(
  options: { color?: boolean; columns?: number } = {},
): MarkdownStream {
  const color = options.color ?? shouldUseColor();
  let pending = '';
  let midLine = false;
  let inFence = false;
  let table: string[] = [];

  const styleStart = (line: string) =>
    line.replace(
      /^(\s*)(?:[-*+]|(\d+[.)]))(\s+)/,
      (_, indent: string, num: string | undefined, gap: string) =>
        `${indent}${paint('cyan', num ?? '•', color)}${gap}`,
    );
  const prose = (text: string) => {
    if (midLine) return renderInline(text, color);
    const marker = /^\s*(?:[-*+]|\d+[.)])\s+/.exec(text)?.[0] ?? '';
    return styleStart(marker) + renderInline(text.slice(marker.length), color);
  };

  const flushTable = (): string => {
    if (!table.length) return '';
    const rows = table.map((line) =>
      line
        .trim()
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((c) => renderInline(c.trim().replace(/\\\|/g, '|'), false)),
    );
    const raw = table;
    table = [];
    const isRule = (cells?: string[]) =>
      Boolean(cells?.every((c) => /^:?-+:?$/.test(c)));
    if (!isRule(rows[1])) {
      return raw.map((l) => `${renderInline(l, color)}\n`).join('');
    }
    return `${renderTable(rows[0], rows.slice(2), { color, columns: options.columns })}\n`;
  };

  const renderLine = (line: string): string => {
    if (midLine) {
      const out = `${prose(line)}\n`;
      midLine = false;
      return out;
    }
    if (FENCE.test(line)) {
      inFence = !inFence;
      return flushTable();
    }
    if (inFence) return `  ${paint('dim', '│', color)} ${line}\n`;
    if (TABLE_ROW.test(line)) {
      table.push(line);
      return '';
    }
    const before = flushTable();
    const heading = /^\s*#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      const title = renderInline(heading[1], false);
      return `${before}${paint(['bold', 'cyan'], title, color)}\n`;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      return `${before}${paint('dim', '─'.repeat(24), color)}\n`;
    }
    const quote = /^\s*>\s?(.*)$/.exec(line);
    if (quote) {
      return `${before}${paint('dim', '▏', color)} ${renderInline(quote[1], color)}\n`;
    }
    return `${before}${prose(line)}\n`;
  };

  /** Emits the finished words of an unfinished prose line. */
  const renderPartial = (): string => {
    if (inFence || !pending) return '';
    if (!midLine && (WHOLE_LINE.test(pending) || UNDECIDED.test(pending))) {
      return '';
    }
    const cut = pending.search(/\s\S*$/);
    if (cut <= 0) return '';
    const ready = pending.slice(0, cut);
    if (!midLine && UNDECIDED.test(ready)) return '';
    const marker = midLine ? '' : (/^\s*[-*+]\s+/.exec(ready)?.[0] ?? '');
    if (hasOpenInline(ready.slice(marker.length))) return '';
    const out = flushTable() + prose(ready);
    pending = pending.slice(cut);
    midLine = true;
    return out;
  };

  return {
    push(chunk) {
      pending += sanitizeTerminalText(chunk.replace(/\r/g, ''));
      let out = '';
      let newline: number;
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        out += renderLine(line);
      }
      return out + renderPartial();
    },
    end() {
      const out =
        (pending || midLine ? renderLine(pending) : '') + flushTable();
      pending = '';
      midLine = false;
      inFence = false;
      return out;
    },
  };
}

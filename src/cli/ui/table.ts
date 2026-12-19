import { paint, shouldUseColor, truncateText, visibleWidth } from './text';

export interface TableOptions {
  columns?: number;
  color?: boolean;
  /** Styles an already padded cell; receives the untruncated value. */
  styleCell?: (padded: string, value: string, column: number) => string;
}

const GAP = 2;
const MIN_COLUMN = 4;

/** Renders an aligned table, shrinking the widest columns until it fits the terminal. */
export function renderTable(
  header: string[],
  rows: string[][],
  options: TableOptions = {},
): string {
  const color = options.color ?? shouldUseColor();
  const available =
    (options.columns ?? process.stdout.columns ?? 80) -
    GAP * (header.length - 1);
  const widths = header.map((title, i) =>
    Math.max(visibleWidth(title), ...rows.map((r) => visibleWidth(r[i] ?? ''))),
  );
  let overflow = widths.reduce((a, b) => a + b, 0) - available;
  while (overflow > 0) {
    const widest = widths.indexOf(Math.max(...widths));
    if (widths[widest] <= MIN_COLUMN) break;
    widths[widest] -= 1;
    overflow -= 1;
  }

  const pad = (value: string, i: number) => {
    const text = truncateText(value, widths[i]);
    return text + ' '.repeat(Math.max(0, widths[i] - visibleWidth(text)));
  };
  const join = (cells: string[]) => cells.join(' '.repeat(GAP)).trimEnd();

  return [
    join(header.map((title, i) => paint('bold', pad(title, i), color))),
    paint('dim', join(widths.map((w) => '─'.repeat(w))), color),
    ...rows.map((row) =>
      join(
        header.map((_, i) => {
          const value = row[i] ?? '';
          const padded = pad(value, i);
          return color && options.styleCell
            ? options.styleCell(padded, value, i)
            : padded;
        }),
      ),
    ),
  ].join('\n');
}

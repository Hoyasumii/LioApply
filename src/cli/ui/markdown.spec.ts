import { createMarkdownStream, renderInline } from './markdown';
import { renderTable } from './table';
import { truncateText, visibleWidth } from './text';

const SAMPLE = [
  '## Vagas **novas**',
  '',
  'Achei **3 vagas** de `React` em [Acme](https://acme.dev/j/1), *boas*.',
  '- primeira',
  '- **segunda** vaga',
  '1. passo_um e snake_case_ok',
  '> citação',
  '---',
  '```ts',
  'const a = "**cru**";',
  '```',
  '| ID | Cargo |',
  '|----|:-----:|',
  '| 1 | **Dev** |',
  'fim 2 * 3 * 4',
].join('\n');

const PLAIN = [
  'Vagas novas',
  '',
  'Achei 3 vagas de React em Acme (https://acme.dev/j/1), boas.',
  '• primeira',
  '• segunda vaga',
  '1. passo_um e snake_case_ok',
  '▏ citação',
  '─'.repeat(24),
  '  │ const a = "**cru**";',
  'ID  Cargo',
  '──  ─────',
  '1   Dev',
  'fim 2 * 3 * 4',
  '',
].join('\n');

const render = (text: string, size: number, color = false) => {
  const stream = createMarkdownStream({ color, columns: 80 });
  let out = '';
  for (let i = 0; i < text.length; i += size) {
    out += stream.push(text.slice(i, i + size));
  }
  return out + stream.end();
};

describe('createMarkdownStream', () => {
  it.each([1, 2, 3, 7, 50, 5000])(
    'renders the same output with %i-character chunks',
    (size) => {
      expect(render(SAMPLE, size)).toBe(PLAIN);
    },
  );

  it('emits prose before the line ends, but holds an unclosed marker', () => {
    const stream = createMarkdownStream({ color: false });
    expect(stream.push('Encontrei algumas vag')).toBe('Encontrei algumas');
    expect(stream.push('as **muito bo')).toBe('');
    expect(stream.push('as** hoje.')).toBe(' vagas muito boas');
    expect(stream.end()).toBe(' hoje.\n');
  });

  it('links only http(s) targets and strips escape sequences from the model', () => {
    const color = renderInline('[site](https://a.dev)', true);
    expect(color).toContain('\x1b]8;;https://a.dev\x1b\\');
    expect(renderInline('[x](javascript:alert)', true)).toBe(
      '[x](javascript:alert)',
    );
    expect(render('a\x1b]0;pwn\x07b\x1b[2J', 99)).toBe('ab\n');
    expect(render(SAMPLE, 5, false)).not.toContain('\x1b');
  });
});

describe('table and width helpers', () => {
  it('counts emoji as two columns and ignores ANSI', () => {
    expect(visibleWidth('\x1b[1mação\x1b[0m')).toBe(4);
    expect(visibleWidth('🦁a')).toBe(3);
    expect(truncateText('🦁🦁🦁', 4)).toBe('🦁…');
  });

  it('shrinks the widest column to fit the terminal', () => {
    const out = renderTable(
      ['ID', 'Cargo'],
      [['1', 'Engenheira de Software Sênior']],
      { color: false, columns: 20 },
    );
    expect(Math.max(...out.split('\n').map(visibleWidth))).toBe(20);
    expect(out).toContain('1   Engenheira de S…');
  });
});

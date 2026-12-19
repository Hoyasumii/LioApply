import {
  ApplicationsSummaryDto,
  JobApplicationDto,
} from '../interfaces/applications/application.interface';
import { parseStage, renderBoard, renderJobs } from './board';
import { visibleWidth } from './ui/text';

const app = (patch: Partial<JobApplicationDto>): JobApplicationDto => ({
  id: 1,
  title: 'Dev Backend',
  company: 'Acme',
  url: '',
  status: 'applied',
  createdAt: '2026-12-01T12:00:00Z',
  updatedAt: '2026-12-10T12:00:00Z',
  events: [],
  ...patch,
});
const summary = {
  total: 2,
  byStatus: { applied: 1, interview: 1 },
  storageBackend: 'postgres',
} as ApplicationsSummaryDto;

describe('terminal board', () => {
  it('parses stages by id or label, ignoring accents, case and plural', () => {
    expect(parseStage('Entrevista')).toBe('interview');
    expect(parseStage('aplicada')).toBe('applied');
    expect(parseStage('technical test')).toBe('technical_test');
    expect(parseStage('negativas')).toBe('rejected');
    expect(parseStage('xyz')).toBeNull();
  });

  it('shows funnel, stage and score, with a dash when there is no score', () => {
    const out = renderBoard(
      summary,
      [app({ fitScore: 87 }), app({ id: 2, status: 'interview' })],
      undefined,
      { color: false, columns: 100 },
    );
    expect(out).toContain('● Aplicadas 1  ● Entrevista 1');
    expect(out).toMatch(/#1 +Dev Backend +Acme +Aplicadas +87% +10\/12\/2026/);
    expect(out).toMatch(/#2 .*Entrevista +— /);
  });

  it('fits narrow terminals and neutralizes escape sequences from job data', () => {
    const out = renderBoard(
      summary,
      [app({ title: `\x1b[2JVaga\n${'longa '.repeat(30)}` })],
      undefined,
      { color: false, columns: 60 },
    );
    expect(out).not.toContain('\x1b');
    expect(Math.max(...out.split('\n').map(visibleWidth))).toBeLessThanOrEqual(
      60,
    );
  });

  it('colors by stage and score, and explains empty states', () => {
    const colored = renderBoard(summary, [app({ fitScore: 87 })], undefined, {
      color: true,
      columns: 100,
    });
    expect(colored).toContain('\x1b[32m87%');
    expect(colored).toContain('\x1b[36mAplicadas');
    expect(renderBoard({ ...summary, total: 0 }, [])).toContain(
      'Nenhuma candidatura',
    );
    expect(renderBoard(summary, [], 'offer', { color: false })).toContain(
      'Nenhuma em "Proposta"',
    );
    expect(renderJobs([])).toContain('/search');
  });
});

import {
  APPLICATION_STATUS_LABELS,
  APPLICATION_STATUSES,
  ApplicationsSummaryDto,
  ApplicationStatus,
  JobApplicationDto,
} from '../interfaces/applications/application.interface';
import { StoredJobRecord } from '../interfaces/job-history/job-history.interface';
import { renderTable } from './ui/table';
import { paint, sanitizeTerminalText, shouldUseColor } from './ui/text';

type Style = Parameters<typeof paint>[0];

const STAGE_STYLES: Record<ApplicationStatus, Style> = {
  saved: 'blue',
  applied: 'cyan',
  screening: 'yellow',
  technical_test: 'yellow',
  interview: 'magenta',
  offer: 'green',
  rejected: 'red',
  skipped: 'gray',
};

/** Web board label without its emoji, whose width varies between terminals. */
const stageLabel = (status: ApplicationStatus) =>
  APPLICATION_STATUS_LABELS[status].replace(/^\S+\s+/, '');
const normalize = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, '_');
const cell = (text?: string | null) =>
  sanitizeTerminalText(text ?? '')
    .replace(/\s+/g, ' ')
    .trim() || '—';
const formatScore = (score?: number) =>
  score === undefined ? '—' : `${Math.round(score)}%`;
const formatDate = (date?: string | Date) =>
  date ? new Date(date).toLocaleDateString('pt-BR') : '—';

function scoreStyle(score: string): Style {
  const value = Number.parseInt(score, 10);
  if (Number.isNaN(value)) return 'gray';
  if (value >= 80) return 'green';
  return value >= 60 ? 'yellow' : 'red';
}

export const stageNames = () =>
  APPLICATION_STATUSES.map((s) => stageLabel(s).toLowerCase());

/** Accepts the stage id or its label, with or without accents and plural. */
export function parseStage(input: string): ApplicationStatus | null {
  const wanted = normalize(input.trim()).replace(/s$/, '');
  return (
    APPLICATION_STATUSES.find((status) =>
      [status, stageLabel(status)].some(
        (name) => normalize(name).replace(/s$/, '') === wanted,
      ),
    ) ?? null
  );
}

export function renderBoard(
  summary: ApplicationsSummaryDto,
  applications: JobApplicationDto[],
  stage?: ApplicationStatus,
  options: { color?: boolean; columns?: number } = {},
): string {
  const color = options.color ?? shouldUseColor();
  if (!summary.total) {
    return '\nNenhuma candidatura registrada. Peça ao Lio para registrar uma, por exemplo: "registre minha candidatura na Acme".\n';
  }
  const funnel = APPLICATION_STATUSES.filter((s) => summary.byStatus[s])
    .map(
      (s) =>
        `${paint(STAGE_STYLES[s], '●', color)} ${stageLabel(s)} ${summary.byStatus[s]}`,
    )
    .join('  ');
  const title = paint('bold', `Candidaturas (${summary.total})`, color);
  if (!applications.length) {
    return `\n${title}\n${funnel}\n\nNenhuma em "${stage ? stageLabel(stage) : ''}".\n`;
  }

  const styles = new Map(
    APPLICATION_STATUSES.map((s) => [stageLabel(s), STAGE_STYLES[s]]),
  );
  const table = renderTable(
    ['ID', 'Cargo', 'Empresa', 'Estágio', 'Fit', 'Atualizada'],
    applications.map((a) => [
      `#${a.id}`,
      cell(a.title),
      cell(a.company),
      stageLabel(a.status),
      formatScore(a.fitScore),
      formatDate(a.updatedAt),
    ]),
    {
      ...options,
      color,
      styleCell: (padded, value, column) => {
        if (column === 3)
          return paint(styles.get(value) ?? 'gray', padded, color);
        return column === 4 ? paint(scoreStyle(value), padded, color) : padded;
      },
    },
  );
  return `\n${title}\n${funnel}\n\n${table}\n`;
}

export function renderJobs(
  jobs: StoredJobRecord[],
  options: { color?: boolean; columns?: number } = {},
): string {
  const color = options.color ?? shouldUseColor();
  if (!jobs.length) {
    return '\nNenhuma vaga no histórico ainda. Use /search para buscar.\n';
  }
  const table = renderTable(
    ['ID', 'Cargo', 'Empresa', 'Fit', 'Encontrada'],
    jobs.map((j) => [
      `#${j.id}`,
      cell(j.title),
      cell(j.company),
      formatScore(j.score),
      formatDate(j.sent_at),
    ]),
    {
      ...options,
      color,
      styleCell: (padded, value, column) =>
        column === 3 ? paint(scoreStyle(value), padded, color) : padded,
    },
  );
  return `\n${table}\n\nUse /cv <id> para gerar um currículo para a vaga.\n`;
}

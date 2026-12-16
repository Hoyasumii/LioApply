const MASCOT_BRAILLE = [
  '⠀⠀⠀⠀⠀⠀⢀⢔⢖⢦⢤⢖⢝⢝⢖⢤⢔⢖⢦⡀⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⣀⠄⣘⣑⡑⢕⢕⢕⢕⢕⢕⢕⢕⢕⣑⣃⢠⣀⠀⠀⠀⠀',
  '⠀⠀⠀⣞⢕⠕⣿⣿⣿⣤⣶⣶⣶⣶⣶⣶⣥⣿⣿⣿⢂⢕⢵⠀⠀⠀',
  '⠀⣠⢤⢗⢕⢕⠌⣹⣿⣿⣿⣿⣿⣿⣿⣿⣿⣿⣏⢕⢕⢕⢝⢤⢄⠀',
  '⣞⢕⢕⢕⢕⢕⠅⣿⣿⡿⢿⣿⣿⣿⣿⡿⢿⣿⣿⢐⢕⢕⢕⢕⢕⢵',
  '⠈⢳⢕⢕⢕⢕⠅⣿⡿⠀⢠⣿⣿⣿⣿⡄⠀⢿⣿⢐⢕⢕⢕⢕⡕⠁',
  '⣰⢕⢕⢕⢕⢕⠅⣿⣷⣤⣾⡿⠿⠿⢿⣷⣤⣾⣿⢐⢕⢕⢕⢕⢝⢆',
  '⠳⣕⣕⢕⢕⢕⢕⠸⣿⣿⣿⣆⠀⠀⣰⣿⣿⣿⢇⢕⢕⢕⢕⢕⣕⠝',
  '⠀⠀⣜⢕⢕⢕⢕⢕⢝⢿⣟⠻⠇⠸⠟⣻⡿⢋⢔⢕⢕⢕⢕⢧⠀⠀',
  '⠀⢰⢕⢕⢕⢕⢕⢕⢕⢕⢍⢛⠿⠿⢛⢍⢔⢕⢕⢕⢕⢕⢕⢝⡆⠀',
  '⠀⠀⠑⠓⠋⠉⣗⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢕⢵⠉⠑⠓⠋⠀⠀',
  '⠀⠀⠀⠀⠀⠀⢗⣕⣕⠕⠱⣕⢕⢕⢕⠏⠳⣕⣕⡽⠀⠀⠀⠀⠀⠀',
  '⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠱⢕⡵⠏⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀',
] as const;

const MASCOT_COLOR_MASK = [
  '......BBBBBBBBBBBBBB......',
  '....BBWWBBBBBBBBBBWWBB....',
  '...BBBWWWWWWWWWWWWWWBBB...',
  '.BBBBBWWWWWWWWWWWWWBBBBBB.',
  'BBBBBBBWWWWWWWWWWWWBBBBBBB',
  'BBBBBBBWW.WWWWWW.WWBBBBBBB',
  'BBBBBBBWWWWWWWWWWWWBBBBBBB',
  'BBBBBBBWWWWW..WWWWWBBBBBBB',
  '..BBBBBBWWWWWWWWWWBBBBBB..',
  '.BBBBBBBBBWWWWWWBBBBBBBBB.',
  '..BBBBBBBBBBBBBBBBBBBBBB..',
  '......BBBBBBBBBBBBBB......',
  '...........BBBB...........',
] as const;

const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const BLUE = '\x1b[38;2;59;110;245m';
const WHITE = '\x1b[97m';

/** Determines whether ANSI colors should be emitted for the target stream. */
export function shouldUseColor(
  stream: { isTTY?: boolean } = process.stdout,
): boolean {
  if (process.env.NO_COLOR !== undefined || process.env.TERM === 'dumb')
    return false;
  if (process.env.FORCE_COLOR && process.env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY);
}

/** Renders the LioApply lion mascot using stippled Unicode Braille dot-matrix art. */
export function renderMascotArt(options?: { color?: boolean }): string[] {
  const useColor = options?.color ?? shouldUseColor();
  if (!useColor) return [...MASCOT_BRAILLE];

  return MASCOT_BRAILLE.map((line, rowIdx) => {
    const mask = MASCOT_COLOR_MASK[rowIdx];
    let out = '';
    let active: string | null = null;
    for (let i = 0; i < line.length; i += 1) {
      const m = mask[i];
      const color = m === 'W' ? WHITE : m === 'B' ? BLUE : null;
      if (color !== active) {
        if (active !== null) out += RESET;
        if (color !== null) out += color;
        active = color;
      }
      out += line[i];
    }
    if (active !== null) out += RESET;
    return out;
  });
}

export interface CliBannerOptions {
  color?: boolean;
  subtitle?: string;
}

/** Renders the Braille LioApply mascot side-by-side with version and tagline. */
export function renderCliBanner(
  version: string,
  options?: CliBannerOptions,
): string {
  const useColor = options?.color ?? shouldUseColor();
  const mascot = renderMascotArt({ color: useColor });
  const subtitle = options?.subtitle ?? 'CLI Interativa & Onboarding';

  const infoLines = useColor
    ? [
        `${BOLD}${WHITE}LioApply v${version}${RESET}`,
        `${CYAN}Seu próximo emprego começa numa conversa.${RESET}`,
        `${DIM}─────────────────────────────────────────${RESET}`,
        subtitle,
        `${DIM}WHATSAPP · TYPESCRIPT · MIT${RESET}`,
      ]
    : [
        `LioApply v${version}`,
        'Seu próximo emprego começa numa conversa.',
        '─────────────────────────────────────────',
        subtitle,
        'WHATSAPP · TYPESCRIPT · MIT',
      ];

  const topPad = Math.floor((mascot.length - infoLines.length) / 2);
  const merged = mascot.map((artLine, idx) => {
    const info = infoLines[idx - topPad];
    return info ? `${artLine}   ${info}` : artLine;
  });

  return `\n${merged.join('\n')}\n`;
}

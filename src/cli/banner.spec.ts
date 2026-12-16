import { renderCliBanner, renderMascotArt, shouldUseColor } from './banner';

describe('CLI Banner & Mascot Art', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.NO_COLOR;
    delete process.env.FORCE_COLOR;
    delete process.env.TERM;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('renders a 13-line Braille mascot with ANSI colors when enabled', () => {
    const lines = renderMascotArt({ color: true });
    expect(lines).toHaveLength(13);
    expect(lines.join('\n')).toContain('\x1b[38;2;59;110;245m');
    expect(lines.join('\n')).toContain('\x1b[97m');
  });

  it('renders plain Braille mascot without ANSI escape codes when color is disabled', () => {
    const lines = renderMascotArt({ color: false });
    expect(lines).toHaveLength(13);
    expect(lines.join('\n')).not.toContain('\x1b[');
  });

  it('renders branded banner with version, tagline, and subtitle', () => {
    const banner = renderCliBanner('1.2.3', {
      color: false,
      subtitle: 'CLI Interativa & Onboarding',
    });
    expect(banner).toContain('LioApply v1.2.3');
    expect(banner).toContain('Seu próximo emprego começa numa conversa.');
    expect(banner).toContain('CLI Interativa & Onboarding');
    expect(banner).not.toContain('\x1b[');
  });

  it('respects NO_COLOR and FORCE_COLOR in shouldUseColor', () => {
    process.env.NO_COLOR = '1';
    expect(shouldUseColor({ isTTY: true })).toBe(false);

    delete process.env.NO_COLOR;
    process.env.FORCE_COLOR = '1';
    expect(shouldUseColor({ isTTY: false })).toBe(true);
  });
});

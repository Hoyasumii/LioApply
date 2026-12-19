import * as cheerio from 'cheerio';
import { BlockingGateInfo } from '../interfaces/apply/apply.interface';
import { collapseSpaces } from './text';

const INTERNAL_HOSTS = new Set([
  'localhost',
  '0.0.0.0',
  'postgres',
  'evolution-api',
  'evolution_api',
  'webhook',
  'api',
]);
const PRIVATE_IP_RE =
  /^(?:127\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|::1$|fc00:|fd00:|fe80:)/i;

/** Anti-SSRF guard: rejects non-HTTP(S) protocols and localhost / private / cloud-metadata addresses. */
export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`URL inválida para AutoApply: "${rawUrl}".`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Protocolo não permitido (${parsed.protocol}): use apenas http:// ou https://.`,
    );
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    INTERNAL_HOSTS.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    PRIVATE_IP_RE.test(host)
  ) {
    throw new Error(
      `Navegação bloqueada por política anti-SSRF para host interno/privado: "${host}".`,
    );
  }
  return parsed;
}

/** Detects CAPTCHAs, anti-bot gates, login walls, or 2FA screens without attempting any bypass. */
export function detectBlockingGateFromHtml(
  html: string,
  currentUrl: string,
): BlockingGateInfo | undefined {
  const $ = cheerio.load(html);
  const hasCaptcha =
    $(
      '.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], [data-sitekey]',
    ).length > 0 ||
    /\/sorry(?:\/|$)/i.test(currentUrl) ||
    /\b(verify you are human|complete the security check|confirme que voc[eê] [eé] humano|unusual traffic|tr[áa]fego incomum|n[ãa]o sou um rob[ôo]|i'?m not a robot)\b/i.test(
      $.text(),
    );
  if (hasCaptcha) {
    return {
      type: 'captcha',
      reason:
        'CAPTCHA ou verificação anti-bot detectada na página. O fluxo foi interrompido com segurança.',
    };
  }

  const bodyText = collapseSpaces($('body').text());
  if (
    /\b(two[- ]factor|2fa|verification code|c[oó]digo de verifica[cç][aã]o|autentica[cç][aã]o em duas etapas)\b/i.test(
      bodyText,
    ) &&
    $('input').length <= 3
  ) {
    return {
      type: 'two_factor',
      reason:
        'Tela de código 2FA/verificação detectada. Conclua a autenticação manualmente.',
    };
  }

  const hasPassword =
    $('input[type="password"]').length > 0 &&
    $('input[type="file"]').length === 0;
  const isAuthForm =
    /\/(login|signin|sign-in|auth|uas\/login)\b/i.test(currentUrl) &&
    $('form input').length <= 4;
  if (hasPassword || isAuthForm) {
    return {
      type: 'login_required',
      reason:
        'A vaga exige login na plataforma antes de abrir o formulário de candidatura.',
    };
  }
  return undefined;
}

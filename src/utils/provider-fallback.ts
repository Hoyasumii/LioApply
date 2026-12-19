export type FallbackScope = 'classifier' | 'cv';

export function buildFriendlyProviderExhaustedMessage(
  scope: FallbackScope,
  attemptedProviders: string[],
  lastError?: string,
): string {
  const taskLabel =
    scope === 'cv' ? 'adaptação do seu currículo' : 'classificação das vagas';
  const providersLabel =
    attemptedProviders.length > 0
      ? attemptedProviders.join(' → ')
      : 'nenhum provider ativo';
  const detail = lastError
    ? `\n🔍 *Último erro:* ${lastError.slice(0, 180)}`
    : '';
  const errText = lastError || '';

  if (/timeout|timed out|aborted|TimeoutError/i.test(errText)) {
    return [
      `⏱️ *Timeout na chamada de IA no LioApply*`,
      `Não foi possível concluir a ${taskLabel} porque todos os serviços configurados (${providersLabel}) excederam o tempo limite.${detail}`,
      `💡 *Sugestão:* aumente \`LLM_HTTP_TIMEOUT_MS\` (ex.: \`180000\`) ou escolha um modelo mais rápido em \`~/.lioapply/config.yaml\` (\`ai.model\`) / \`CV_MODEL\` / \`OPENROUTER_MODEL\`.`,
    ].join('\n\n');
  }

  if (
    /\b(401|403|1010)\b|invalid_api_key|unauthorized|forbidden|access denied/i.test(
      errText,
    )
  ) {
    return [
      `🚫 *Acesso negado ou bloqueado na API de IA*`,
      `Não foi possível concluir a ${taskLabel} porque os serviços configurados (${providersLabel}) recusaram ou bloquearam a requisição.${detail}`,
      `💡 *Sugestão:* verifique sua chave de API ou altere o provider em \`~/.lioapply/config.yaml\` (\`ai.provider\`) / \`CV_PROVIDER\`.`,
    ].join('\n\n');
  }

  if (/\b429\b|rate.?limit|quota|too many requests|exhausted/i.test(errText)) {
    return [
      `⚠️ *Limite de IA atingido no LioApply*`,
      `Não foi possível concluir a ${taskLabel} porque todos os serviços configurados (${providersLabel}) atingiram o limite de requisições.${detail}`,
      `💡 *Sugestão:* aguarde a renovação da cota gratuita ou adicione outro provider em \`~/.lioapply/config.yaml\` (\`ai.fallbackProviders\`) / \`.env\`.`,
    ].join('\n\n');
  }

  return [
    `❌ *Falha na chamada de IA no LioApply*`,
    `Não foi possível concluir a ${taskLabel} porque todos os serviços configurados (${providersLabel}) retornaram erro.${detail}`,
    `💡 *Sugestão:* verifique sua conexão, chaves de API e o provider configurado em \`~/.lioapply/config.yaml\` (\`ai.provider\`) ou \`CV_PROVIDER\`.`,
  ].join('\n\n');
}

export class AllProvidersExhaustedError extends Error {
  readonly scope: FallbackScope;
  readonly attemptedProviders: string[];
  readonly errors: string[];

  constructor(
    scope: FallbackScope,
    attemptedProviders: string[],
    errors: string[],
  ) {
    const lastError = errors[errors.length - 1];
    super(
      buildFriendlyProviderExhaustedMessage(
        scope,
        attemptedProviders,
        lastError,
      ),
    );
    this.name = 'AllProvidersExhaustedError';
    this.scope = scope;
    this.attemptedProviders = attemptedProviders;
    this.errors = errors;
  }
}

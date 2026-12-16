import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'yaml';

/** Locates the package root directory containing `package.json` (`lioapply`). */
export function resolvePackageRoot(): string {
  for (const rel of ['../..', '../../..']) {
    const candidate = path.resolve(__dirname, rel);
    const pkgPath = path.join(candidate, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as {
        name?: string;
      };
      if (pkg.name === 'lioapply') return candidate;
    } catch {
      // ignore malformed package.json
    }
  }
  return process.cwd();
}

/** Resolves a bundled template/compose file in `cwd` first, falling back to the installed package root. */
export function resolveBundledFile(
  fileName: string,
  cwd = process.cwd(),
): string | null {
  const localPath = path.join(cwd, fileName);
  if (fs.existsSync(localPath)) return localPath;
  const pkgPath = path.join(resolvePackageRoot(), fileName);
  return fs.existsSync(pkgPath) ? pkgPath : null;
}

/** Parses KEY=VALUE pairs from a `.env` file without mutating `process.env`. */
export function readEnvFile(envPath: string): Record<string, string> {
  if (!fs.existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const rawVal = line.slice(eqIdx + 1).trim();
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;
    result[key] = unquoted;
  }
  return result;
}

/** Formats a `.env` value, quoting only when whitespace or `#` is present. */
function formatEnvValue(value: string): string {
  return /[\s#]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

/** Updates or appends keys in `.env`, preserving comments and unrelated entries, and syncs `process.env`. */
export function upsertEnvVars(
  envPath: string,
  updates: Record<string, string>,
): void {
  const existingLines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)
    : [];
  const pending = new Map(Object.entries(updates));
  const nextLines = existingLines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!pending.has(key)) return line;
    const nextVal = pending.get(key) ?? '';
    pending.delete(key);
    return `${key}=${formatEnvValue(nextVal)}`;
  });

  for (const [key, val] of pending.entries()) {
    nextLines.push(`${key}=${formatEnvValue(val)}`);
  }

  const content = `${nextLines.filter((l, idx) => !(idx === nextLines.length - 1 && l === '')).join('\n')}\n`;
  fs.writeFileSync(envPath, content, 'utf-8');

  for (const [key, val] of Object.entries(updates)) {
    process.env[key] = val;
  }
}

/** Ensures `targetName` exists in `cwd` by copying `exampleName` from `cwd` or the package root. */
export function ensureConfigFromExample(
  targetName: string,
  exampleName: string,
  cwd = process.cwd(),
): { path: string; created: boolean } {
  const targetPath = path.join(cwd, targetName);
  if (fs.existsSync(targetPath)) {
    return { path: targetPath, created: false };
  }
  const examplePath = resolveBundledFile(exampleName, cwd);
  if (!examplePath) {
    throw new Error(`Arquivo de exemplo "${exampleName}" não encontrado.`);
  }
  fs.copyFileSync(examplePath, targetPath);
  return { path: targetPath, created: true };
}

/** Updates `classifier.provider` (and optional `model`) in `jobs.config.yaml`, creating it from example if needed. */
export function updateJobsConfigClassifier(
  provider: string,
  model?: string,
  cwd = process.cwd(),
): string {
  const { path: configPath } = ensureConfigFromExample(
    'jobs.config.yaml',
    'jobs.config.example.yaml',
    cwd,
  );
  const parsed =
    (yaml.parse(fs.readFileSync(configPath, 'utf-8')) as Record<
      string,
      unknown
    >) || {};
  const currentClassifier =
    typeof parsed.classifier === 'object' && parsed.classifier !== null
      ? (parsed.classifier as Record<string, unknown>)
      : {};
  parsed.classifier = {
    ...currentClassifier,
    provider,
    ...(model ? { model } : {}),
  };
  fs.writeFileSync(configPath, yaml.stringify(parsed), 'utf-8');
  return configPath;
}

/** Ensures `.env` has baseline local Docker/Evolution defaults without overwriting user values. */
export function ensureBaselineEnv(cwd = process.cwd()): {
  path: string;
  created: boolean;
} {
  const envPath = path.join(cwd, '.env');
  const existed = fs.existsSync(envPath);
  const current = readEnvFile(envPath);
  const defaults: Record<string, string> = {};

  if (!current.DATABASE_URL && !current.DATABASE_CONNECTION_URI) {
    defaults.DATABASE_URL =
      'postgresql://postgres:PASSWORD@localhost:5432/postgres';
  }
  if (!current.EVOLUTION_API_URL && !current.evolutionApiUrl) {
    defaults.EVOLUTION_API_URL = 'http://localhost:8080';
  }
  if (!current.AUTHENTICATION_API_KEY && !current.apiKey) {
    defaults.AUTHENTICATION_API_KEY = 'lioapply-local-key';
  }
  if (!current.INSTANCE_NAME) {
    defaults.INSTANCE_NAME = 'lioapply';
  }

  if (Object.keys(defaults).length > 0 || !existed) {
    upsertEnvVars(envPath, defaults);
  }
  return { path: envPath, created: !existed };
}

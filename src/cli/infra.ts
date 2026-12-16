import { spawnSync } from 'node:child_process';
import * as net from 'node:net';

/** Checks whether a TCP port is accepting connections. */
export function isTcpPortOpen(
  host: string,
  port: number,
  timeoutMs = 1200,
): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

/** Checks whether the Evolution API HTTP endpoint is responding. */
export async function isEvolutionReachable(
  baseUrl: string,
  timeoutMs = 2000,
): Promise<boolean> {
  try {
    const res = await fetch(baseUrl, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.status > 0;
  } catch {
    return false;
  }
}

/** Starts `postgres` and `evolution-api` containers via Docker Compose. */
export function startInfraContainers(
  composeFile: string,
  envFile: string,
): { ok: boolean; error?: string } {
  const args = [
    'compose',
    '-f',
    composeFile,
    '--env-file',
    envFile,
    'up',
    '-d',
    'postgres',
    'evolution-api',
  ];
  let res = spawnSync('docker', args, { stdio: 'inherit' });

  if (res.error) {
    res = spawnSync(
      'docker-compose',
      [
        '-f',
        composeFile,
        '--env-file',
        envFile,
        'up',
        '-d',
        'postgres',
        'evolution-api',
      ],
      {
        stdio: 'inherit',
      },
    );
  }

  if (res.error) {
    return {
      ok: false,
      error: `Docker não encontrado ou indisponível (${res.error.message}). Instale o Docker/Docker Compose para subir os containers.`,
    };
  }
  if (res.status !== 0) {
    return {
      ok: false,
      error: `docker compose retornou código ${res.status ?? 1}.`,
    };
  }
  return { ok: true };
}

/** Polls Evolution API until it responds or timeout elapses. */
export async function waitForEvolutionReady(
  baseUrl: string,
  maxWaitMs = 35000,
): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (await isEvolutionReachable(baseUrl, 1500)) return true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

/** Queries `/instance/connectionState/{instanceName}` on Evolution API. */
export async function getEvolutionConnectionState(
  baseUrl: string,
  apiKey: string,
  instanceName: string,
): Promise<{ exists: boolean; state: string; error?: string }> {
  const url = `${baseUrl.replace(/\/+$/, '')}/instance/connectionState/${encodeURIComponent(instanceName)}`;
  try {
    const res = await fetch(url, {
      headers: { apikey: apiKey },
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    if (res.status === 404) {
      return { exists: false, state: 'not_found' };
    }
    if (!res.ok) {
      return {
        exists: false,
        state: 'error',
        error: `HTTP ${res.status}: ${text}`,
      };
    }
    const data = JSON.parse(text) as {
      instance?: { state?: string };
      state?: string;
    };
    const state = data.instance?.state || data.state || 'unknown';
    return { exists: true, state };
  } catch (error) {
    return {
      exists: false,
      state: 'unreachable',
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Creates (if needed) and requests connection/QR payload for an Evolution API instance. */
export async function connectOrCreateEvolutionInstance(
  baseUrl: string,
  apiKey: string,
  instanceName: string,
  exists: boolean,
): Promise<{
  ok: boolean;
  pairingCode?: string;
  qrCode?: string;
  message?: string;
}> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  if (!exists) {
    const createRes = await fetch(`${cleanBase}/instance/create`, {
      method: 'POST',
      headers: { apikey: apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instanceName,
        integration: 'WHATSAPP-BAILEYS',
        qrcode: true,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!createRes.ok) {
      return {
        ok: false,
        message: `Falha ao criar instância (${createRes.status}): ${await createRes.text()}`,
      };
    }
  }

  const connRes = await fetch(
    `${cleanBase}/instance/connect/${encodeURIComponent(instanceName)}`,
    {
      headers: { apikey: apiKey },
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!connRes.ok) {
    return {
      ok: false,
      message: `Falha ao conectar instância (${connRes.status}): ${await connRes.text()}`,
    };
  }

  const body = (await connRes.json()) as {
    pairingCode?: string;
    code?: string;
    qrcode?: { pairingCode?: string; code?: string };
  };
  return {
    ok: true,
    pairingCode: body.pairingCode || body.qrcode?.pairingCode,
    qrCode: body.code || body.qrcode?.code,
  };
}

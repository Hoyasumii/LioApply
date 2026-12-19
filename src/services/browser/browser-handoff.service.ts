import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import * as crypto from 'crypto';
import * as http from 'http';

export interface HandoffPageLike {
  screenshot: () => Promise<Uint8Array>;
  click: (x: number, y: number) => Promise<void>;
  scroll: (x: number, y: number, deltaX: number, deltaY: number) => Promise<void>;
  type: (text: string) => Promise<void>;
  keyPress: (key: string) => Promise<void>;
  url: () => Promise<string>;
}

interface ActiveHandoff {
  id: string;
  token: string;
  page: HandoffPageLike;
  reason: string;
  server: http.Server;
  timer: NodeJS.Timeout;
  released: boolean;
}

const HANDOFF_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class BrowserHandoffService implements OnModuleDestroy {
  private readonly logger = new Logger(BrowserHandoffService.name);
  private readonly handoffs = new Map<string, ActiveHandoff>();

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled(
      Array.from(this.handoffs.keys()).map((id) => this.releaseHandoff(id)),
    );
  }

  async createHandoff(
    page: HandoffPageLike,
    reason: string,
  ): Promise<{ handoffId: string; handoffUrl: string }> {
    const id = crypto.randomBytes(6).toString('hex');
    const token = crypto.randomBytes(16).toString('hex');

    const server = http.createServer((req, res) => {
      void this.handleRequest(id, req, res);
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const publicBase = (process.env.HANDOFF_PUBLIC_URL || '')
      .trim()
      .replace(/\/+$/, '');
    const handoffUrl = publicBase
      ? `${publicBase}/handoff/${token}`
      : `http://127.0.0.1:${port}/handoff/${token}`;

    const timer = setTimeout(() => {
      void this.releaseHandoff(id);
    }, HANDOFF_TTL_MS);
    timer.unref();

    this.handoffs.set(id, {
      id,
      token,
      page,
      reason,
      server,
      timer,
      released: false,
    });

    this.logger.log(`🔐 Browser Handoff ativo (${id}): ${handoffUrl}`);
    return { handoffId: id, handoffUrl };
  }

  isReleased(handoffId: string): boolean {
    const h = this.handoffs.get(handoffId);
    return !h || h.released;
  }

  async releaseHandoff(handoffId: string): Promise<boolean> {
    const h = this.handoffs.get(handoffId);
    if (!h) return false;
    h.released = true;
    clearTimeout(h.timer);
    this.handoffs.delete(handoffId);
    await new Promise<void>((resolve) => h.server.close(() => resolve()));
    return true;
  }

  private async handleRequest(
    handoffId: string,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const h = this.handoffs.get(handoffId);
    const reqPath = (req.url || '/').split('?')[0];
    const prefix = h ? `/handoff/${h.token}` : '';

    if (!h || !reqPath.startsWith(prefix)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }

    const subPath = reqPath.slice(prefix.length) || '/';

    try {
      if (req.method === 'GET' && subPath === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(this.renderHtml(prefix, h.reason));
        return;
      }

      if (req.method === 'GET' && subPath === '/frame') {
        const bytes = await h.page.screenshot();
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Cache-Control': 'no-store',
        });
        res.end(Buffer.from(bytes));
        return;
      }

      if (req.method === 'POST' && subPath === '/action') {
        const body = await this.readJsonBody(req);
        if (body.type === 'click') {
          await h.page.click(Number(body.x || 0), Number(body.y || 0));
        } else if (body.type === 'scroll') {
          await h.page.scroll(
            Number(body.x || 640),
            Number(body.y || 400),
            Number(body.deltaX || 0),
            Number(body.deltaY || 300),
          );
        } else if (body.type === 'type' && typeof body.text === 'string') {
          await h.page.type(body.text);
        } else if (body.type === 'key' && typeof body.key === 'string') {
          await h.page.keyPress(body.key);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method === 'POST' && subPath === '/release') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ released: true }));
        await this.releaseHandoff(handoffId);
        return;
      }

      res.writeHead(405);
      res.end();
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  private readJsonBody(req: http.IncomingMessage): Promise<Record<string, any>> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          resolve({});
        }
      });
    });
  }

  private renderHtml(prefix: string, reason: string): string {
    const safeReason = reason.replace(/[<>&"]/g, '');
    return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>LioApply — Controle Manual</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;margin:0;padding:16px;display:flex;flex-direction:column;gap:12px;align-items:center}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;max-width:1280px;width:100%}
input{flex:1;min-width:220px;padding:8px;border-radius:6px;border:1px solid #444;background:#222;color:#fff}
button{padding:8px 14px;border-radius:6px;border:0;cursor:pointer;font-weight:600;background:#333;color:#fff}
.ok{background:#16a34a}.frame{border:1px solid #333;max-width:100%;cursor:crosshair}</style></head>
<body><div class="bar"><strong>🦁 LioApply Handoff:</strong><span>${safeReason}</span>
<button class="ok" onclick="release()">✅ Concluí — Devolver controle ao Lio</button></div>
<div class="bar"><input id="txt" placeholder="Digite texto para enviar ao campo focado..." onkeydown="if(event.key==='Enter')sendType()">
<button onclick="sendType()">Enviar texto</button><button onclick="sendKey('Enter')">Enter</button>
<button onclick="sendKey('Tab')">Tab</button><button onclick="sendKey('Backspace')">Backspace</button>
<button onclick="sendScroll(400)">↓ Rolar</button><button onclick="sendScroll(-400)">↑ Rolar</button></div>
<img id="screen" class="frame" src="${prefix}/frame" onclick="onImgClick(event)"/>
<script>
const P=${JSON.stringify(prefix)};
const img=document.getElementById('screen');
let alive=true;
setInterval(()=>{if(alive)img.src=P+'/frame?t='+Date.now()},700);
const post=(u,b)=>fetch(P+u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});
function onImgClick(e){const r=img.getBoundingClientRect();const x=Math.round((e.clientX-r.left)*(img.naturalWidth/r.width));const y=Math.round((e.clientY-r.top)*(img.naturalHeight/r.height));post('/action',{type:'click',x,y});}
function sendType(){const el=document.getElementById('txt');if(!el.value)return;post('/action',{type:'type',text:el.value});el.value='';}
function sendKey(key){post('/action',{type:'key',key});}
function sendScroll(deltaY){post('/action',{type:'scroll',deltaY});}
async function release(){alive=false;await post('/release');document.body.innerHTML='<h2>✅ Controle devolvido ao Lio!</h2><p>Você pode fechar esta aba e responder <b>pronto</b> na CLI ou WhatsApp.</p>';}
</script></body></html>`;
  }
}

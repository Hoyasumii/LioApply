import { BrowserHandoffService, HandoffPageLike } from './browser-handoff.service';

describe('BrowserHandoffService', () => {
  let service: BrowserHandoffService;

  beforeEach(() => {
    service = new BrowserHandoffService();
  });

  afterEach(async () => {
    await service.onModuleDestroy();
  });

  it('serves live frames, forwards click/type actions with valid token, rejects invalid token, and closes on release', async () => {
    const mockPage: HandoffPageLike = {
      screenshot: jest.fn().mockResolvedValue(new Uint8Array([137, 80, 78, 71])),
      click: jest.fn().mockResolvedValue(undefined),
      scroll: jest.fn().mockResolvedValue(undefined),
      type: jest.fn().mockResolvedValue(undefined),
      keyPress: jest.fn().mockResolvedValue(undefined),
      url: jest.fn().mockResolvedValue('https://www.google.com/sorry/index'),
    };

    const { handoffId, handoffUrl } = await service.createHandoff(
      mockPage,
      'CAPTCHA detectado',
    );
    expect(handoffUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/handoff\/[a-f0-9]+$/);
    expect(service.isReleased(handoffId)).toBe(false);

    // Invalid token must return 404
    const badRes = await fetch(handoffUrl.replace(/\/handoff\/.*/, '/handoff/invalid'));
    expect(badRes.status).toBe(404);

    // HTML viewer
    const htmlRes = await fetch(handoffUrl);
    expect(htmlRes.status).toBe(200);
    expect(await htmlRes.text()).toContain('Devolver controle ao Lio');

    // Action forwarding
    const clickRes = await fetch(`${handoffUrl}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'click', x: 120, y: 240 }),
    });
    expect(clickRes.status).toBe(200);
    expect(mockPage.click).toHaveBeenCalledWith(120, 240);

    // Release closes handoff
    const relRes = await fetch(`${handoffUrl}/release`, { method: 'POST' });
    expect(relRes.status).toBe(200);
    expect(service.isReleased(handoffId)).toBe(true);
  });
});

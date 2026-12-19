import { readSseData } from './sse';

const collect = async (chunks: Uint8Array[], onChunk?: () => void) => {
  async function* source() {
    for (const c of chunks) {
      await Promise.resolve();
      yield c;
    }
  }
  const out: string[] = [];
  for await (const data of readSseData(source(), onChunk)) out.push(data);
  return out;
};

describe('readSseData', () => {
  it('reassembles events split at every byte, including multi-byte characters', async () => {
    const raw = Buffer.from(
      ': ping\r\n\r\ndata: {"t":"olá 🦁"}\r\n\r\nevent: x\ndata: a\ndata: b\n\ndata: [DONE]',
    );
    const onChunk = jest.fn();
    const bytes = [...raw].map((b) => Uint8Array.of(b));
    expect(await collect(bytes, onChunk)).toEqual([
      '{"t":"olá 🦁"}',
      'a\nb',
      '[DONE]',
    ]);
    expect(onChunk).toHaveBeenCalledTimes(raw.length);
  });
});

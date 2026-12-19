/**
 * Yields the `data:` payload of each Server-Sent Event, tolerating events and
 * multi-byte characters split across network chunks. `onChunk` fires per network read.
 */
export async function* readSseData(
  body: AsyncIterable<Uint8Array>,
  onChunk?: () => void,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  let data: string[] = [];

  const takeLine = (line: string): string | undefined => {
    if (line === '') {
      const event = data.join('\n');
      const hasData = data.length > 0;
      data = [];
      return hasData ? event : undefined;
    }
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    return undefined;
  };

  for await (const chunk of body) {
    onChunk?.();
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const event = takeLine(line.replace(/\r$/, ''));
      if (event !== undefined) yield event;
    }
  }

  buffer += decoder.decode();
  if (buffer) takeLine(buffer.replace(/\r$/, ''));
  const last = takeLine('');
  if (last !== undefined) yield last;
}

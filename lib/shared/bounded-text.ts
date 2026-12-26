import { TextDecoder } from "node:util";

/** Corps de la requête, lu par morceaux ; null dès que la taille dépasse `max` octets (rien d’autre n’est gardé). */
export async function boundedText(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get("content-length") || 0) > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let text = "", size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      size += part.value.byteLength;
      if (size > max) return null;
      text += decoder.decode(part.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

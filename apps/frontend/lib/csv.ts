const EMAIL_SHAPE = /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i;

export type ParsedRecipients = {
  valid: string[];
  invalid: string[];
  duplicates: string[];
};

export function parseRecipientText(text: string): ParsedRecipients {
  const rough = text.match(/[^\s,;<>"']*@[^\s,;<>"']*/g) ?? [];
  const valid: string[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  for (const token of rough) {
    const cleaned = token.replace(/^[("'`]+|[)"'`,.]+$/g, "");
    if (!cleaned || cleaned === "@") continue;
    if (!EMAIL_SHAPE.test(cleaned)) {
      invalid.push(cleaned);
      continue;
    }
    const normalized = cleaned.toLowerCase();
    if (seen.has(normalized)) {
      duplicates.push(normalized);
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
  }

  return { valid, invalid, duplicates };
}

/**
 * Extracts text containing emails from CSV, TXT, XLSX (OOXML zip), or legacy XLS files.
 */
export async function extractTextFromRecipientFile(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    const buffer = await file.arrayBuffer();
    return extractXlsxXmlText(new Uint8Array(buffer));
  }
  if (name.endsWith(".xls")) {
    const buffer = await file.arrayBuffer();
    const latin = new TextDecoder("latin1").decode(buffer);
    const utf16 = new TextDecoder("utf-16le").decode(buffer);
    return `${latin}\n${utf16}`;
  }
  return file.text();
}

export async function extractXlsxXmlText(bytes: Uint8Array): Promise<string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65_557);
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return new TextDecoder().decode(bytes);
  }

  const cdCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let cursor = cdOffset;

  for (let i = 0; i < cdCount && cursor + 46 <= bytes.length; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const entryName = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    const isRelevant =
      entryName === "xl/sharedStrings.xml" ||
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(entryName);
    if (!isRelevant || localOffset + 30 > bytes.length) continue;

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const payload = bytes.subarray(dataStart, dataStart + compSize);

    let xml = "";
    if (method === 0) {
      xml = decoder.decode(payload);
    } else if (method === 8 && typeof DecompressionStream === "function") {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      void writer.write(new Uint8Array(payload));
      void writer.close();
      xml = await new Response(ds.readable).text();
    }
    if (xml) {
      chunks.push(xml.replace(/<[^>]+>/g, "\n"));
    }
  }

  return chunks.join("\n");
}

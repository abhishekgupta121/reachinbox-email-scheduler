import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractXlsxXmlText, parseRecipientText } from "../lib/csv";

describe("parseRecipientText", () => {
  it("extracts valid emails and drops duplicates", () => {
    const parsed = parseRecipientText("Ada <ADA@Example.com>\nada@example.com\nsecond@example.com");
    expect(parsed.valid).toEqual(["ada@example.com", "second@example.com"]);
    expect(parsed.duplicates).toEqual(["ada@example.com"]);
  });

  it("keeps malformed addresses that contain @", () => {
    const parsed = parseRecipientText("good@example.com, broken@, name only");
    expect(parsed.valid).toEqual(["good@example.com"]);
    expect(parsed.invalid).toContain("broken@");
  });

  it("returns an empty result for a blank file", () => {
    expect(parseRecipientText("   \n")).toEqual({ valid: [], invalid: [], duplicates: [] });
  });

  it("extracts emails from an xlsx zip archive", async () => {
    const zip = buildMinimalZip([
      {
        name: "xl/sharedStrings.xml",
        data: Buffer.from("<sst><si><t>excel1@example.com</t></si><si><t>excel2@example.com</t></si></sst>"),
      },
    ]);
    const text = await extractXlsxXmlText(zip);
    const parsed = parseRecipientText(text);
    expect(parsed.valid).toEqual(["excel1@example.com", "excel2@example.com"]);
  });
});

function buildMinimalZip(entries: Array<{ name: string; data: Buffer }>) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name);
    const comp = deflateRawSync(entry.data);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    locals.push(local, comp);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length + comp.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([...locals, centralBuf, eocd]));
}

import fontkit from '@pdf-lib/fontkit';
import type { Packet, PdfFont } from '@pitchcrew/core';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';
import { afterAll, describe, expect, it } from 'vitest';
import { packet } from '../../board/test/fixtures/packet.ts';
import { systemFonts } from '../src/documents/font-search.ts';
import { documentFontkit } from '../src/documents/fontkit.ts';
import { fontBytes, fontStyles } from '../src/documents/fonts.ts';
import { readZip } from '../src/documents/zip.ts';
import {
  customFontFamilies,
  type FontSearch,
  prepareVerifiedArtifacts,
  renderArtifacts,
  verifiedArtifact,
} from '../src/index.ts';

const renderPdf = async (markdown: string, fonts: FontSearch = noFonts) => {
  const [pdf] = await renderArtifacts(resumePacket(markdown), ['pdf'], 'formatted', { fonts });
  return verifiedArtifact(pdf);
};

const renderDocx = async (markdown: string) => {
  const [docx] = await renderArtifacts(resumePacket(markdown), ['docx'], 'formatted', {
    fonts: noFonts,
  });
  return (
    readZip(verifiedArtifact(docx))
      .find((entry) => entry.name === 'word/document.xml')
      ?.data.toString('utf8') ?? ''
  );
};

// Text on the first page by line, left to right. PDF.js reports right-to-left items in logical
// order, so they are turned back into the order their glyphs were drawn.
const visualLines = async (bytes: Buffer): Promise<Line[]> => {
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: false,
    disableFontFace: true,
  });
  const document = await task.promise;
  const content = await (await document.getPage(1)).getTextContent();
  await task.destroy();
  const rows = new Map<number, Line['items']>();
  for (const item of content.items) {
    if (!('str' in item) || !item.str) continue;
    const y = Math.round(item.transform[5]);
    const text = item.dir === 'rtl' ? reversed(item.str) : item.str;
    rows.set(y, [...(rows.get(y) ?? []), { text, x: item.transform[4], width: item.width }]);
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, items]) => {
      items.sort((a, b) => a.x - b.x);
      return {
        text: items.map((item) => item.text).join(''),
        left: items[0].x,
        right: Math.max(...items.map((item) => item.x + item.width)),
        items,
      };
    });
};

const fontNames = async (bytes: Buffer) => {
  const document = await PDFDocument.load(bytes);
  return document.context
    .enumerateIndirectObjects()
    .flatMap(([, object]) =>
      object instanceof PDFDict && object.get(PDFName.of('Subtype')) === PDFName.of('Type0')
        ? [object.lookup(PDFName.of('BaseFont'), PDFName).decodeText()]
        : [],
    );
};

// Fictional people and places only. Hebrew reads right to left; `reversed` gives the order its
// letters appear on the page from left to right.
const fixtures = fileURLToPath(new URL('./fixtures/fonts/', import.meta.url));
const collection = join(fixtures, 'NotoSansJP-Subset.ttc');
const openType = join(fixtures, 'NotoSansCJKjp-Subset.otf');
const noFonts: FontSearch = async () => [];
const japaneseFonts: FontSearch = async () => [{ path: collection }];
const reversed = (text: string) => [...text].reverse().join('');
const resumePacket = (resume: string): Packet => ({ ...packet, resume });
const right = 612 - 25.2;

interface Line {
  text: string;
  left: number;
  right: number;
  items: { text: string; x: number; width: number }[];
}

describe('font fallback', () => {
  it('finds CJK fonts through the search and picks the matching weight from a collection', async () => {
    const bytes = await renderPdf(
      '# 山田 花子\n\n東京都の株式会社で開発を担当しました。',
      japaneseFonts,
    );
    expect(await fontNames(bytes)).toEqual([
      'PCREWA+LiberationSans',
      'PCREWB+LiberationSans-Bold',
      'PCRXAA+NotoSansJPSubset-Bold',
      'PCRXAB+NotoSansJPSubset-Regular',
    ]);
    const lines = await visualLines(bytes);
    expect(lines.map((line) => line.text)).toEqual([
      '山田 花子',
      '東京都の株式会社で開発を担当しました。',
    ]);
    expect(lines[1].left).toBeCloseTo(25.2, 1);
  });

  it('breaks Japanese lines between characters but not before closing punctuation', async () => {
    const sentence = '東京都の株式会社で開発を担当しました。「履歴書」、日本語の';
    const bytes = await renderPdf(sentence.repeat(6), japaneseFonts);
    const lines = await visualLines(bytes);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.map((line) => line.text).join('')).toBe(sentence.repeat(6));
    for (const line of lines) {
      expect(line.text).not.toMatch(/^[、。」]/);
      expect(line.text).not.toMatch(/「$/);
    }
  });

  it('embeds OpenType CFF fonts with valid subsets', async () => {
    const bytes = await renderPdf('ソフトウェアエンジニア 山田花子', async () => [
      { path: openType },
    ]);
    expect((await visualLines(bytes))[0].text).toBe('ソフトウェアエンジニア 山田花子');
    const document = await PDFDocument.load(bytes);
    const programs = document.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) =>
        object instanceof PDFRawStream &&
        object.dict.get(PDFName.of('Subtype')) === PDFName.of('CIDFontType0C')
          ? [Buffer.from(decodePDFRawStream(object).decode())]
          : [],
      );
    expect(programs).toHaveLength(1);
    // The CFF header's offset size must be 1 to 4.
    expect(programs[0][3]).toBe(4);
  });
});

describe('font subsets', () => {
  const encode = (subset: ReturnType<ReturnType<typeof fontkit.create>['createSubset']>) =>
    new Promise<Buffer>((resolve, reject) => {
      const parts: Uint8Array[] = [];
      subset
        .encodeStream()
        .on('data', (part: Uint8Array) => parts.push(part))
        .on('end', () => resolve(Buffer.concat(parts)))
        .on('error' as 'end', reject);
    });
  // Wraps a bare CFF program in a one-table OpenType file so fontkit can read it back.
  const cffFont = (cff: Buffer) => {
    const header = Buffer.alloc(28);
    header.writeUInt32BE(0x4f54544f, 0);
    header.writeUInt16BE(1, 4);
    header.write('CFF ', 12, 'latin1');
    header.writeUInt32BE(28, 20);
    header.writeUInt32BE(cff.length, 24);
    return Buffer.concat([header, cff]);
  };

  it.each([
    ['a CID-keyed CFF font', openType, undefined],
    ['a TrueType collection with odd-length glyphs', collection, 'NotoSansJPSubset-Regular'],
  ])('keeps glyph outlines intact for %s', async (_, path, face) => {
    const bytes = await readFile(path);
    const original = fontkit.create(bytes, face);
    const kit = documentFontkit();
    const subset = kit.prepare(bytes, face, true).font.createSubset();
    const glyphs = [...'山ソの。花「'].map((character) =>
      original.glyphForCodePoint(character.codePointAt(0)!),
    );
    const ids = glyphs.map((glyph) => subset.includeGlyph(glyph));
    const encoded = await encode(subset);
    const copy = fontkit.create(path.endsWith('.otf') ? cffFont(encoded) : encoded);
    glyphs.forEach((glyph, index) =>
      expect(copy.getGlyph(ids[index]).path.toSVG()).toBe(glyph.path.toSVG()),
    );
  });
});

describe('right-to-left layout', () => {
  it('orders mixed Hebrew and English words, numbers and punctuation', async () => {
    const bytes = await renderPdf(
      [
        'שלום World 2024',
        '',
        'Built React with עברית טובה inside.',
        '',
        'הובלתי צוות של 5 מפתחים (2023).',
        '',
        // A left-to-right mark keeps the plus signs with C.
        `הצגתי ב-C++${String.fromCodePoint(0x200e)} ובפייתון.`,
      ].join('\n'),
    );
    const lines = await visualLines(bytes);
    expect(lines.map((line) => line.text)).toEqual([
      // Rule W7: the digits follow the English word before them, so both read left to right.
      `World 2024 ${reversed('שלום')}`,
      `Built React with ${reversed('עברית טובה')} inside.`,
      `.(2023) ${reversed('מפתחים')} 5 ${reversed('הובלתי צוות של')}`,
      `.${reversed('ובפייתון')} C++-${reversed('הצגתי ב')}`,
    ]);
    // Right-to-left paragraphs align right; left-to-right ones stay left.
    expect(lines[0].right).toBeCloseTo(right, 1);
    expect(lines[1].left).toBeCloseTo(25.2, 1);
    expect(lines[2].right).toBeCloseTo(right, 1);
  });

  it('wraps in logical order and keeps fills, links and bold text working', async () => {
    const words = 'מילה ארוכה בעברית שממשיכה הלאה';
    const bytes = await renderPdf(
      [
        '**חברת אורן** \\hfill 2021–2024',
        '',
        `ראו [אתר](https://example.com/noa) ו**מודגש**. ${Array(6).fill(words).join(' ')}`,
      ].join('\n'),
    );
    const lines = await visualLines(bytes);
    expect(lines[0].text).toMatch(new RegExp(`^2024–2021 *${reversed('חברת אורן')}$`));
    expect(lines[0].left).toBeCloseTo(25.2, 1);
    expect(lines[0].right).toBeCloseTo(right, 1);
    expect(lines.length).toBeGreaterThan(2);
    // The paragraph starts at the right edge of its first line.
    expect(lines[1].text.endsWith(reversed('ראו אתר ומודגש.'))).toBe(true);
    expect(lines.at(-1)!.text.startsWith(reversed('הלאה'))).toBe(true);
    const document = await PDFDocument.load(bytes);
    const [annotation] = (document.getPage(0).node.Annots() as PDFArray).asArray();
    const link = document.context.lookup(annotation, PDFDict);
    const rect = link.lookup(PDFName.of('Rect'), PDFArray).asRectangle();
    const action = link.lookup(PDFName.of('A'), PDFDict);
    expect(action.lookup(PDFName.of('URI'), PDFString).asString()).toBe('https://example.com/noa');
    const word = lines[1].items.find((item) => item.text === reversed('אתר'))!;
    expect(rect.x).toBeCloseTo(word.x, 1);
    expect(rect.width).toBeCloseTo(word.width, 1);
    expect(await fontNames(bytes)).toContain('PCREWF+NotoSansHebrew-Bold');
  });

  it('stops at scripts that need shaping, even when a font has them', async () => {
    await expect(renderPdf('# ليلى حداد', japaneseFonts)).rejects.toThrow(
      'PDF text contains unsupported characters: "ل" (U+0644) in the resume. Its script joins its letters, which PDF export does not support yet. Use DOCX or revise the packet',
    );
    await expect(renderPdf('नमस्ते')).rejects.toThrow('reorders and combines its letters');
  });
});

describe('formatted documents with other scripts', () => {
  it('give identical bytes for the same text and fonts', async () => {
    const markdown = '# נועה לוי\n\n- דנה כהן\n- 山田 花子\n\n**ソフトウェアエンジニア**';
    const first = await renderArtifacts(resumePacket(markdown), ['pdf', 'docx'], 'formatted', {
      fonts: japaneseFonts,
    });
    const second = await renderArtifacts(resumePacket(markdown), ['pdf', 'docx'], 'formatted', {
      fonts: japaneseFonts,
    });
    expect(second.map((artifact) => artifact.digest)).toEqual(
      first.map((artifact) => artifact.digest),
    );
    expect(await fontNames(verifiedArtifact(first[0]))).toEqual([
      'PCREWA+LiberationSans',
      'PCREWB+LiberationSans-Bold',
      'PCREWF+NotoSansHebrew-Bold',
      'PCREWE+NotoSansHebrew-Regular',
      'PCRXAA+NotoSansJPSubset-Regular',
      'PCRXAB+NotoSansJPSubset-Bold',
    ]);
  });

  it('marks right-to-left paragraphs and runs and East Asian runs in DOCX', async () => {
    const xml = await renderDocx(
      [
        '# נועה לוי',
        '',
        'מהנדסת React בחברת אורן',
        '',
        'ليلى حداد',
        '',
        '山田 花子 ソフト React',
      ].join('\n'),
    );
    const paragraphs = xml.match(/<w:p>.*?<\/w:p>/g)!;
    expect(paragraphs[0]).toContain('<w:bidi/>');
    expect(paragraphs[0]).toMatch(/<w:rtl\/><w:lang w:bidi="he-IL"\/><\/w:rPr><w:t[^>]*>נועה לוי</);
    // English words keep left-to-right runs inside a right-to-left paragraph.
    expect(paragraphs[1]).toContain('<w:bidi/>');
    expect(paragraphs[1]).toContain('<w:r><w:t xml:space="preserve">React</w:t></w:r>');
    expect(paragraphs[1]).toMatch(
      /<w:rtl\/><w:lang w:bidi="he-IL"\/><\/w:rPr><w:t[^>]*> בחברת אורן</,
    );
    expect(paragraphs[2]).toContain('<w:lang w:bidi="ar-SA"/>');
    expect(paragraphs[3]).not.toContain('<w:bidi/>');
    expect(paragraphs[3]).toContain(
      '<w:rFonts w:ascii="Arial" w:cs="Arial" w:eastAsia="Yu Gothic" w:hAnsi="Arial" w:hint="eastAsia"/><w:lang w:eastAsia="ja-JP"/></w:rPr><w:t xml:space="preserve">山田 花子 ソフト </w:t>',
    );
    expect(paragraphs[3]).toContain('<w:r><w:t xml:space="preserve">React</w:t></w:r>');
  });
});

describe('system font search', () => {
  const folder = async (...files: string[]) => {
    const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-fonts-'));
    directories.push(directory);
    for (const file of files) {
      await mkdir(join(directory, file, '..'), { recursive: true });
      await copyFile(collection, join(directory, file));
    }
    return directory;
  };

  const directories: string[] = [];
  afterAll(async () => {
    for (const directory of directories) {
      expect(directory.startsWith(tmpdir())).toBe(true);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('lists pointed fonts, data folder fonts, then known system fonts', async () => {
    const home = await folder(
      '.local/share/fonts/noto/NotoSansCJK-Regular.ttc',
      '.local/share/fonts/other/Unrelated.ttf',
    );
    const pointed = await folder('Mine.otf');
    const data = await folder('b.ttf', 'a.ttc', 'notes.txt');
    const search = systemFonts({
      folders: [data],
      env: { PITCHCREW_FONTS: join(pointed, 'Mine.otf') },
      platform: 'linux',
      home,
      root: await folder(),
    });
    expect(await search()).toEqual([
      { path: join(pointed, 'Mine.otf') },
      { path: join(data, 'a.ttc') },
      { path: join(data, 'b.ttf') },
      {
        path: join(home, '.local/share/fonts/noto/NotoSansCJK-Regular.ttc'),
        face: 'NotoSansCJKjp-Regular',
      },
    ]);
  });

  it('matches Windows names without case and macOS names in either Unicode form', async () => {
    const windows = await folder('Fonts/yugothr.TTC');
    expect(
      await systemFonts({ env: { WINDIR: windows }, platform: 'win32', home: windows })(),
    ).toEqual([{ path: join(windows, 'Fonts/yugothr.TTC') }]);
    const mac = await folder('Library/Fonts/ヒラギノ角ゴシック W3.ttc'.normalize('NFD'));
    expect(await systemFonts({ env: {}, platform: 'darwin', home: mac, root: mac })()).toEqual([
      {
        path: join(mac, 'Library/Fonts/ヒラギノ角ゴシック W3.ttc'.normalize('NFD')),
        face: 'HiraginoSans-W3',
      },
    ]);
  });

  it('lists the files that may hold a requested family', async () => {
    const windows = await folder('Fonts/arial.ttf', 'Fonts/ARIALBD.TTF', 'Fonts/calibri.ttf');
    const data = await folder('Arial Bold Italic.ttf', 'other.ttf');
    const search = systemFonts({
      folders: [data],
      env: { WINDIR: windows },
      platform: 'win32',
      home: windows,
    });
    // Every data folder font may hold the family; system fonts must start like it.
    expect(await search('Arial')).toEqual([
      { path: join(data, 'Arial Bold Italic.ttf') },
      { path: join(data, 'other.ttf') },
      { path: join(windows, 'Fonts/ARIALBD.TTF') },
      { path: join(windows, 'Fonts/arial.ttf') },
    ]);
    expect(await search('Times New Roman')).toEqual([
      { path: join(data, 'Arial Bold Italic.ttf') },
      { path: join(data, 'other.ttf') },
    ]);
  });

  // Liberation Sans renamed to a fictional family stands in for an installed font such as Arial.
  const fictionalFamily = async (styles = fontStyles, file = 'Fictionals') => {
    const directory = await folder();
    const swap = (text: string) => [
      Buffer.from(text, 'latin1'),
      Buffer.from(text, 'utf16le').swap16(),
    ];
    const [latin, utf16] = [swap('Liberation'), swap('Fictionals')];
    const files = [];
    for (const style of styles) {
      const bytes = Buffer.from(await fontBytes(style));
      for (const [index, from] of latin.entries())
        for (let at = bytes.indexOf(from); at >= 0; at = bytes.indexOf(from, at + 1))
          utf16[index].copy(bytes, at);
      const path = join(directory, `${file}-${style}.ttf`);
      await writeFile(path, bytes);
      files.push({ path });
    }
    return files;
  };
  const styled = resumePacket('# Robin Example\n\nPlain, **bold**, *italic* and ***both***.');
  const fictional = { paper: 'letter', font: 'Fictionals Sans' as PdfFont } as const;
  const fontFindings = (report: { findings: { check: string }[] }) =>
    report.findings.filter((finding) => finding.check === 'font');

  it('embeds the requested installed font and verifies it with no font findings', async () => {
    const family = await fictionalFamily();
    const fonts: FontSearch = async (name) => (name === 'Fictionals Sans' ? family : []);
    for (const style of [undefined, 'roomy'] as const) {
      const { artifacts, reports } = await prepareVerifiedArtifacts(styled, ['pdf'], 'formatted', {
        fonts,
        pdf: { ...fictional, style },
        sources: ['resume'],
      });
      expect(reports[0].status).toBe('verified');
      expect(fontFindings(reports[0])).toEqual([]);
      expect((await fontNames(verifiedArtifact(artifacts[0]))).toSorted()).toEqual([
        'PCREWA+FictionalsSans',
        'PCREWB+FictionalsSans-Bold',
        'PCREWC+FictionalsSans-Italic',
        'PCREWD+FictionalsSans-BoldItalic',
        ...(style ? ['PCREWG+LiberationSerif-Bold'] : []),
      ]);
    }
  });

  it('falls back to Liberation Sans with a font finding when the requested font is missing', async () => {
    // A family without all four styles counts as missing, so a document never mixes families.
    const partial = await fictionalFamily(['regular', 'bold', 'italic']);
    for (const fonts of [noFonts, async () => partial] satisfies FontSearch[]) {
      const { artifacts, reports } = await prepareVerifiedArtifacts(styled, ['pdf'], 'formatted', {
        fonts,
        pdf: fictional,
        sources: ['resume'],
      });
      expect(await fontNames(verifiedArtifact(artifacts[0]))).toContain('PCREWA+LiberationSans');
      expect(reports[0].status).toBe('verified');
      expect(fontFindings(reports[0])).toEqual([
        {
          severity: 'warn',
          check: 'font',
          message:
            'The PDF embeds LiberationSans, not the requested font Fictionals Sans. Fictionals Sans is not installed on this computer in all four styles. Install it, copy its regular, bold, italic and bold italic font files into the fonts folder in the Pitchcrew data folder, or choose another PDF font.',
        },
      ]);
    }
  });

  it('lists and embeds complete families from the data fonts folder, whatever their file names', async () => {
    const [{ path }] = await fictionalFamily(fontStyles, 'upload');
    const fonts = join(path, '..');
    // A family missing a style is not offered.
    await copyFile(collection, join(fonts, 'NotoSansJP.ttc'));
    expect(await customFontFamilies(fonts)).toEqual(['Fictionals Sans']);
    const empty = await folder();
    const search = systemFonts({
      folders: [fonts],
      env: {},
      platform: 'linux',
      home: empty,
      root: empty,
    });
    const { artifacts, reports } = await prepareVerifiedArtifacts(styled, ['pdf'], 'formatted', {
      fonts: search,
      pdf: fictional,
      sources: ['resume'],
    });
    expect(fontFindings(reports[0])).toEqual([]);
    expect(await fontNames(verifiedArtifact(artifacts[0]))).toContain('PCREWA+FictionalsSans');
  });

  it('flags a fallback font embedded for characters the requested font lacks', async () => {
    const family = await fictionalFamily();
    const { reports } = await prepareVerifiedArtifacts(
      resumePacket('# Robin Example\n\nשלום'),
      ['pdf'],
      'formatted',
      { fonts: async (name) => (name ? family : []), pdf: fictional, sources: ['resume'] },
    );
    expect(fontFindings(reports[0])).toEqual([
      {
        severity: 'warn',
        check: 'font',
        message: 'The PDF embeds NotoSansHebrew, not the requested font Fictionals Sans.',
      },
    ]);
  });

  it('falls back to every face of a collection when the named face is missing', async () => {
    const home = await folder('.fonts/NotoSansCJK-Regular.ttc');
    const bytes = await renderPdf(
      '**山田** 花子',
      systemFonts({ env: {}, platform: 'linux', home, root: home }),
    );
    expect(await fontNames(bytes)).toEqual([
      'PCREWA+LiberationSans',
      'PCREWB+LiberationSans-Bold',
      'PCRXAA+NotoSansJPSubset-Bold',
      'PCRXAB+NotoSansJPSubset-Regular',
    ]);
  });
});

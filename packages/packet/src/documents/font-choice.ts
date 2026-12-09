import fontkit from '@pdf-lib/fontkit';
import type { Font } from '@pdf-lib/fontkit';
import type { PDFDocument, PDFFont } from 'pdf-lib';
import type { FontLocation, FontSearch } from './font-search.ts';
import { documentFontkit, isCollection } from './fontkit.ts';
import {
  bundledFonts,
  fontBytes,
  type FontStyle,
  fontStyles,
  readFont,
  serifHeadingFont,
  subsetNames,
} from './fonts.ts';
import type { DocumentKind } from './types.ts';

const unshapedCharacter = (character: string, kind: DocumentKind) => {
  const script = shapedScripts.find(([pattern]) => pattern.test(character));
  if (!script) return undefined;
  return new Error(
    `PDF text contains unsupported characters: "${character}" (U+${code(character)}) in the ${labels[kind]}. Its script ${script[1]}, which PDF export does not support yet. Use DOCX or revise the packet; no text was omitted.`,
  );
};

const unsupportedCharacter = (character: string, kind: DocumentKind) => {
  const advice = isCjk(character)
    ? 'Install a Japanese, Chinese or Korean font such as Noto Sans CJK or Yu Gothic, or copy one into the fonts folder in the Pitchcrew data folder. You can also use DOCX or revise the packet'
    : 'Copy a font that has it into the fonts folder in the Pitchcrew data folder, use DOCX or revise the packet';
  return new Error(
    `PDF text contains unsupported characters: "${character}" (U+${code(character)}) in the ${labels[kind]}. No available font has it. ${advice}; no text was omitted.`,
  );
};

// Faces pdf-lib can subset and embed as outlines: TrueType or CFF, not variable, not bitmap only.
const usable = (font: Font | null | undefined): font is Font => {
  const tables = (font as (Font & { directory?: { tables: Record<string, unknown> } }) | null)
    ?.directory?.tables;
  if (!font || !tables?.cmap) return false;
  if (tables.fvar || tables.CFF2 || tables.CBDT || tables.sbix) return false;
  return !!(tables.glyf || tables['CFF ']);
};

const face = (bytes: Uint8Array, font: Font, collection: boolean): FallbackFace => {
  const name = font.postscriptName ?? 'Fallback';
  return {
    name,
    family: font.familyName ?? name,
    bold: isBold(font),
    bytes,
    face: collection ? name : undefined,
    font,
  };
};

const openFaces = async (location: FontLocation): Promise<FallbackFace[]> => {
  try {
    const bytes = await readFont(location.path);
    const opened: unknown = fontkit.create(bytes);
    if (!isCollection(opened))
      return usable(opened as Font) ? [face(bytes, opened as Font, false)] : [];
    // Collection faces are chosen by PostScript name when the document embeds them.
    const fonts = opened.fonts.filter((font) => usable(font) && font.postscriptName);
    const named = fonts.filter((font) => font.postscriptName === location.face);
    return (named.length ? named : fonts).map((font) => face(bytes, font, true));
  } catch {
    return [];
  }
};

const unpositioned = { kern: false, mark: false, mkmk: false, curs: false, dist: false };

const styleNames: Record<string, FontStyle> = {
  regular: 'regular',
  bold: 'bold',
  italic: 'italic',
  'bold italic': 'boldItalic',
};

// Each family's first face in each style among the files, by the fonts' own family names.
const familyStyles = async (locations: FontLocation[]) => {
  const families = new Map<string, Partial<Record<FontStyle, FallbackFace>>>();
  for (const location of locations)
    for (const item of await openFaces(location)) {
      const style = styleNames[(item.font.subfamilyName ?? '').toLowerCase()];
      if (!style) continue;
      const found = families.get(item.family) ?? {};
      found[style] ??= item;
      families.set(item.family, found);
    }
  return families;
};

// A family counts only with all four styles, so one document never mixes it with Liberation Sans.
const complete = (found?: Partial<Record<FontStyle, FallbackFace>>) =>
  found && fontStyles.every((style) => found[style])
    ? (found as Record<FontStyle, FallbackFace>)
    : undefined;

const familyFaces = async (search: FontSearch, family: string) =>
  complete((await familyStyles(await search(family))).get(family));

/** Families the files hold in all four styles, by name. */
export const completeFamilies = async (locations: FontLocation[]) =>
  [...(await familyStyles(locations))]
    .filter(([, found]) => complete(found))
    .map(([family]) => family)
    .sort();

/** A fallback font face: a bundled font or one face of a font file found by the search. */
export interface FallbackFace {
  name: string;
  family: string;
  bold: boolean;
  bytes: Uint8Array;
  face?: string;
  font: Font;
  subsetName?: string;
}
/** The main font in the run's own style, or a fallback face. */
export type FontKey = FontStyle | FallbackFace;

const labels: Record<DocumentKind, string> = { resume: 'resume', coverLetter: 'cover letter' };
const isMark = (character: string) => /\p{M}/u.test(character);
export const isBidiControl = (character: string) =>
  /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(character);
const isCjk = (character: string) =>
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]/u.test(
    character,
  );
const isBold = (font: Font) =>
  ((font as Font & { 'OS/2'?: { usWeightClass?: number } })['OS/2']?.usWeightClass ?? 400) >= 600;

// Scripts whose letters change shape with their neighbours or are reordered. fontkit can shape
// them, but pdf-lib maps each glyph to one character, and fonts such as Noto Sans Arabic share one
// glyph between several letters, so copied or parsed text would come out wrong. They stay DOCX only.
const shapedScripts: [RegExp, string][] = [
  [/[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u, 'joins its letters'],
  [
    /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Mongolian}]/u,
    'reorders and combines its letters',
  ],
];

const code = (character: string) =>
  character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');

/**
 * Chooses a font for every character: the requested installed font, or Liberation Sans when it is
 * not installed, first, then the bundled Hebrew fonts, then
 * the fonts the search finds. Combining marks stay with their base character's font.
 */
export class FontChoice {
  private faces: FallbackFace[] = [];
  private serif?: FallbackFace;
  private searched = false;
  private usedStyles = new Set<FontStyle>(['regular']);
  private usedFaces: FallbackFace[] = [];

  private constructor(
    private main: Record<FontStyle, Font>,
    private search: FontSearch,
    private family?: Record<FontStyle, FallbackFace>,
  ) {}

  static open = async (search: FontSearch, useSerif = false, font?: string) => {
    const family = font ? await familyFaces(search, font) : undefined;
    const main = {} as Record<FontStyle, Font>;
    for (const style of fontStyles)
      main[style] = family?.[style].font ?? fontkit.create(await fontBytes(style));
    const choice = new FontChoice(main, search, family);
    if (useSerif) {
      const bytes = await readFont(serifHeadingFont.path);
      choice.serif = { ...face(bytes, fontkit.create(bytes), false), ...serifHeadingFont };
    }
    for (const font of bundledFonts) {
      const bytes = await readFont(font.path);
      choice.faces.push({ ...face(bytes, fontkit.create(bytes), false), ...font });
    }
    return choice;
  };

  covers = (key: FontKey, code: number) => {
    return (typeof key === 'string' ? this.main[key] : key.font).hasGlyphForCodePoint(code);
  };

  private fontFor = (character: string, style: FontStyle, previous?: FontKey, serif?: boolean) => {
    const code = character.codePointAt(0)!;
    if (serif && this.serif && style === 'bold' && this.covers(this.serif, code)) return this.serif;
    if (character === ' ' || this.covers(style, code)) return style;
    if (previous !== undefined && isMark(character) && this.covers(previous, code)) return previous;
    const first = this.faces.find((item) => item.font.hasGlyphForCodePoint(code));
    const bold = style === 'bold' || style === 'boldItalic';
    if (!first || first.bold === bold) return first;
    // Prefer the matching weight of the same family, such as a separate bold file.
    return (
      this.faces.find(
        (item) =>
          item.family === first.family &&
          item.bold === bold &&
          item.font.hasGlyphForCodePoint(code),
      ) ?? first
    );
  };

  /** One font per code point of already cleaned text; bidi controls get the run's style. */
  fonts = (text: string, style: FontStyle, serif?: boolean): FontKey[] => {
    const keys: FontKey[] = [];
    let previous: FontKey | undefined;
    for (const character of text) {
      const key = isBidiControl(character)
        ? style
        : this.fontFor(character, style, previous, serif);
      if (!key) throw new Error(`No font for U+${character.codePointAt(0)!.toString(16)}.`);
      keys.push(key);
      previous = key;
    }
    return keys;
  };

  /** Finds a font for every character, searching for fonts only when the bundled ones miss. */
  cover = async (
    texts: { text: string; style: FontStyle; serif?: boolean }[],
    kind: DocumentKind,
  ) => {
    for (const { text, style, serif } of texts) {
      // Every run style is embedded, as before fallback fonts, so earlier documents keep their bytes.
      this.usedStyles.add(style);
      let previous: FontKey | undefined;
      for (const character of text) {
        if (isBidiControl(character)) continue;
        const unshaped = unshapedCharacter(character, kind);
        if (unshaped) throw unshaped;
        let key = this.fontFor(character, style, previous, serif);
        if (!key && !this.searched) {
          this.searched = true;
          for (const location of await this.search())
            this.faces.push(...(await openFaces(location)));
          key = this.fontFor(character, style, previous, serif);
        }
        if (!key) throw unsupportedCharacter(character, kind);
        if (typeof key !== 'string' && !this.usedFaces.includes(key)) this.usedFaces.push(key);
        previous = key;
      }
    }
  };

  /**
   * Embeds the fonts `cover` found, main font styles first and fallbacks in order of first
   * use, with fixed subset names. Searched faces are named by position and PostScript name, so the
   * same text and fonts give the same bytes without recording file paths.
   */
  embed = async (document: PDFDocument) => {
    const kit = documentFontkit();
    document.registerFontkit(kit.fontkit);
    const embedded = new Map<FontKey, PDFFont>();
    // Fallback fonts keep their fontkit font, so marks can be placed where the font puts them.
    const shaped = new Map<PDFFont, Font>();
    const embed = async (
      bytes: Uint8Array,
      face: string | undefined,
      name: string,
      repair: boolean,
      main = false,
    ) => {
      const { key, font } = kit.prepare(bytes, face, repair);
      // Only mark offsets are drawn, so text without marks skips GPOS positioning. fontkit decodes
      // its lookups again on every layout, which made installed fonts such as Arial several times
      // slower to lay out.
      if (main) {
        const layout = font.layout.bind(font) as (...args: unknown[]) => unknown;
        (font as { layout: unknown }).layout = (
          text: string,
          features?: object,
          ...rest: unknown[]
        ) =>
          layout(text, /\p{M}/u.test(text) ? features : { ...features, ...unpositioned }, ...rest);
      }
      const pdfFont = await document.embedFont(key, {
        subset: true,
        customName: name,
        features: { liga: false },
      });
      if (repair) shaped.set(pdfFont, font);
      return pdfFont;
    };
    for (const style of fontStyles) {
      if (!this.usedStyles.has(style)) continue;
      const face = this.family?.[style];
      const tag = subsetNames[style].split('+')[0];
      embedded.set(
        style,
        face
          ? await embed(
              face.bytes,
              face.face,
              `${tag}+${face.name.replace(/[^\w-]/g, '')}`,
              true,
              true,
            )
          : await embed(await fontBytes(style), undefined, subsetNames[style], false),
      );
    }
    let searched = 0;
    for (const face of this.usedFaces) {
      const tag = `PCRX${String.fromCharCode(65 + Math.floor(searched / 26), 65 + (searched % 26))}`;
      const name = face.subsetName ?? `${tag}+${face.name.replace(/[^\w-]/g, '').slice(0, 56)}`;
      if (!face.subsetName) searched++;
      embedded.set(face, await embed(face.bytes, face.face, name, true));
    }
    return { embedded, shaped };
  };
}

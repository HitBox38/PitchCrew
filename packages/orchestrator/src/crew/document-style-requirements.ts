import { acceptsFile, applicationDocumentSource, type Card, type PaperSize } from '@pitchcrew/core';

const pdf = { name: 'resume.pdf', mimeType: 'application/pdf' } as const;
const docx = {
  name: 'resume.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;
const resumeSubject = /(?:^|\W)(?:r[eé]sum[eé]|cv|curriculum vitae)(?=\W|$)/iu;
const coverLetterSubject = /\bcover letter\b/iu;
const documentSubject = /\b(?:paper size|page size|application documents?)\b/iu;
const wordFormat =
  /\b(?:docx|microsoft word|word (?:file|document|format|(?:or|and) pdf)|(?:or|in|as) word)\b/iu;
const wordProhibited =
  /\b(?:no|not) (?:docx|(?:microsoft )?word)\b|\b(?:docx|(?:microsoft )?word)(?: files?| documents?| format)? (?:is |are )?not (?:accepted|allowed|supported)\b/iu;
const documentSources = ['resume', 'coverLetter'] as const;

const requiredDocumentText = (card: Card) => {
  const context = card.applicationContext;
  if (!context?.confirmedAt || context.confirmedRevision !== context.revision) return [];
  return [
    ...context.requirements
      .filter((item) => item.required && !item.personal)
      .map((item) => item.question),
    ...context.brief.constraints,
  ]
    .map((line) => line.normalize('NFKC'))
    .filter(
      (line) =>
        (resumeSubject.test(line) || coverLetterSubject.test(line) || documentSubject.test(line)) &&
        !/\b(preferred|optional|recommend(?:ed)?|ideally|if possible)\b/i.test(line),
    );
};

export const documentStyleRequirements = (card: Card) => {
  const text = requiredDocumentText(card);
  const a4 = text.some((line) => /\ba4\b/i.test(line));
  const letter = text.some((line) =>
    /\b(?:us[ -]letter|letter[ -]size(?:d)?|letter[ -]paper|(?:paper|page) size\s*:?\s*letter)\b/i.test(
      line,
    ),
  );
  const paper: PaperSize | undefined = a4 === letter ? undefined : a4 ? 'a4' : 'letter';
  const onePageResume = text.some(
    (line) =>
      resumeSubject.test(line) &&
      /\b(?:one|1|single)[ -]page\b|\bpage limit\s*:?\s*1\b/i.test(line),
  );
  const form = card.applicationContext?.form;
  const inspected =
    card.applicationContext?.confirmedAt &&
    card.applicationContext.confirmedRevision === card.applicationContext.revision &&
    form?.status === 'inspected';
  const fields = inspected
    ? form.fields.filter(
        (field) =>
          field.type === 'file' &&
          field.visible &&
          !field.disabled &&
          applicationDocumentSource(field.label),
      )
    : [];
  const sourceFormats = documentSources.map((source) => {
    const lines = text.filter((line) => {
      const resume = resumeSubject.test(line);
      const coverLetter = coverLetterSubject.test(line);
      return source === 'resume' ? resume || !coverLetter : coverLetter || !resume;
    });
    const uploads = fields.filter((field) => applicationDocumentSource(field.label) === source);
    const needsPdf =
      lines.some(
        (line) =>
          /\bpdf\b/i.test(line) &&
          (/\bpdf(?: files?| documents?| format)? only\b|\bonly (?:in |as )?(?:a )?pdf\b/i.test(
            line,
          ) ||
            ((!wordFormat.test(line) || wordProhibited.test(line)) &&
              /\b(?:only|must|mandatory|required|submit|attach|upload)\b/i.test(line))),
      ) ||
      uploads.some(
        (field) =>
          field.required && acceptsFile(field.accept, pdf) && !acceptsFile(field.accept, docx),
      );
    const rejectsWord =
      needsPdf ||
      lines.some((line) => wordProhibited.test(line)) ||
      uploads.some((field) => !acceptsFile(field.accept, docx));
    const acceptsWord =
      !rejectsWord &&
      (uploads.some((field) => !!field.accept && acceptsFile(field.accept, docx)) ||
        lines.some(
          (line) =>
            wordFormat.test(line) && /\b(?:accept|allow|submit|attach|upload|or)\w*\b/i.test(line),
        ));
    return { source, needsPdf, rejectsWord, acceptsWord };
  });
  const pdfRequired = sourceFormats.some((format) => format.needsPdf);
  // A PDF requirement permits Word alongside it only for a document that explicitly accepts Word.
  const docxSources = sourceFormats
    .filter((format) => !format.rejectsWord && (!pdfRequired || format.acceptsWord))
    .map((format) => format.source);
  const wordAccepted =
    docxSources.length === documentSources.length &&
    sourceFormats.some((format) => format.acceptsWord);
  return { paper, onePageResume, pdfRequired, wordAccepted, docxSources };
};

const letterRegions = new Set([
  'BZ',
  'CA',
  'CL',
  'CO',
  'CR',
  'GT',
  'MX',
  'NI',
  'PA',
  'PH',
  'PR',
  'SV',
  'US',
  'VE',
]);
export const regionalPaper = (): PaperSize => {
  const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale);
  return letterRegions.has(locale.region ?? locale.maximize().region ?? '') ? 'letter' : 'a4';
};

import {
  paperSizeLabels,
  paperSizes,
  pdfFonts,
  type PaperSize,
  type PdfFont,
} from '@pitchcrew/core/document-styles';
import { FormSelect } from '@/FormSelect/index.tsx';
import type { PreviewDocument } from './preview-files.ts';
import type { StyleDialogModel } from './useStyleDialog.ts';

const documents = [
  { value: 'resume', label: 'Resume' },
  { value: 'coverLetter', label: 'Cover letter' },
];
const paperOptions = paperSizes.map((value) => ({ value, label: paperSizeLabels[value] }));
const fontOptions = pdfFonts.map((value) => ({ value, label: value }));

export const StyleOptions = ({ model }: { model: StyleDialogModel }) => (
  <div className="flex flex-wrap gap-3">
    <FormSelect
      label="Document"
      value={model.source}
      options={documents}
      onValueChange={(value) => model.setSource(value as PreviewDocument)}
    />
    <FormSelect
      label="Paper size"
      value={model.paper}
      options={paperOptions}
      onValueChange={(value) => model.setPaper(value as PaperSize)}
      disabled={!!model.requiredPaper}
    />
    <FormSelect
      label="Font"
      value={model.font}
      options={fontOptions}
      onValueChange={(value) => model.setFont(value as PdfFont)}
    />
  </div>
);

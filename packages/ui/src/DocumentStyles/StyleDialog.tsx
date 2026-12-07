import { paperSizeLabels, paperSizes, type PaperSize } from '@pitchcrew/core/document-styles';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@pitchcrew/design-system/dialog';
import { FormSelect } from '@/FormSelect/index.tsx';
import { FileViewer } from '@/FileViewer/index.tsx';
import type { PreviewDocument } from './preview-files.ts';
import { StylePreview } from './StylePreview.tsx';
import { StyleDialogActions } from './StyleDialogActions.tsx';
import { useStyleDialog, type DocumentStyleControlProps } from './useStyleDialog.ts';

const documents = [
  { value: 'resume', label: 'Resume' },
  { value: 'coverLetter', label: 'Cover letter' },
];
const paperOptions = paperSizes.map((value) => ({ value, label: paperSizeLabels[value] }));

export const StyleDialog = ({
  close,
  ...props
}: DocumentStyleControlProps & { close: () => void }) => {
  const model = useStyleDialog(props, close);
  return (
    <>
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Compare PDF styles</DialogTitle>
            <DialogDescription>
              {model.content === 'sample' ? 'Fictional sample' : 'Current application draft'}
            </DialogDescription>
          </DialogHeader>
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
          </div>
          {model.requiredPaper ? (
            <p className="quiet">Paper size required by the employer.</p>
          ) : null}
          {model.loading ? <output className="quiet">Rendering preview…</output> : null}
          {model.error ? (
            <p role="alert" className="text-destructive">
              {model.error}
            </p>
          ) : null}
          <div
            className={
              model.content === 'sample' ? 'grid gap-4 sm:grid-cols-2' : 'mx-auto w-full max-w-2xl'
            }
          >
            {model.results.map((preview) => (
              <StylePreview
                key={preview.pdf.style}
                preview={preview}
                source={model.source}
                selected={model.selected === preview.pdf.style}
                select={() => model.select(preview.pdf.style)}
                open={model.setFile}
              />
            ))}
          </div>
          <StyleDialogActions model={model} />
        </DialogContent>
      </Dialog>
      {model.file ? (
        <FileViewer files={[model.file]} initialIndex={0} close={() => model.setFile(undefined)} />
      ) : null}
    </>
  );
};

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@pitchcrew/design-system/dialog';
import { FileViewer } from '@/FileViewer/index.tsx';
import { StylePreview } from './StylePreview.tsx';
import { StyleDialogActions } from './StyleDialogActions.tsx';
import { StyleOptions } from './StyleOptions.tsx';
import { useStyleDialog, type DocumentStyleControlProps } from './useStyleDialog.ts';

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
          <StyleOptions model={model} />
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

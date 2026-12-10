import { useEffect, useState, type ComponentType } from 'react';
import '../styles/pdf-preview.css';

type Props = {
  data: Uint8Array;
  column: string;
};

type PreviewComponent = ComponentType<Props>;

/** Carrega PdfPreview/PDF.js só quando um PDF é aberto. O erro fica local para
 *  não derrubar o ErrorBoundary global do app. */
export function PdfPreviewLoader({ data, column }: Props) {
  const [Preview, setPreview] = useState<PreviewComponent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    import('./PdfPreview')
      .then(module => {
        if (live) setPreview(() => module.PdfPreview);
      })
      .catch(() => {
        if (live) setError('Não foi possível carregar o visualizador de PDF.');
      });
    return () => {
      live = false;
    };
  }, []);

  if (error) {
    return (
      <div className="pdf-preview">
        <div className="pdf-preview__state pdf-preview__state--error">
          <span>{error}</span>
          <span className="lob-preview__hint">Use “Baixar...” para abrir o PDF em outro leitor.</span>
        </div>
      </div>
    );
  }

  if (!Preview) {
    return (
      <div className="pdf-preview">
        <div className="pdf-preview__state">
          <span className="busyline" />
          <span>Carregando visualizador…</span>
        </div>
      </div>
    );
  }

  return <Preview data={data} column={column} />;
}

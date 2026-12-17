import { useEffect, useMemo, useState } from 'react';
import { MonacoEditor } from '../editor/MonacoEditor';
import { Modal } from '../connections/Modal';
import {
  formatByteSize,
  formatCharCount,
  previewKind,
  syntaxLanguage,
  type LobRef,
} from '../../electron/lobContent';
import { IconAlert, IconCopy, IconDownload, IconRefresh } from '../ui/icons';
import { OCTOBASE_BEFORE_MOUNT, SOURCE_OPTIONS } from '../theme/monaco';
import { PdfPreviewLoader } from './PdfPreviewLoader';
import { prettyJson, prettyXml } from './textFormat';

type PreviewKind = 'pdf' | 'image' | 'text' | 'none';
type PreviewReason = 'too-large' | 'binary' | 'empty';

type Props = {
  column: string;
  lob: LobRef;
  loading: boolean;
  error: string | null;
  text?: string;
  mime?: string;
  size: number;
  truncated?: boolean;
  data?: Uint8Array;
  preview?: PreviewKind;
  reason?: PreviewReason;
  monacoTheme: string;
  onClose: () => void;
  onDownload: () => void;
  onRetry: () => void;
};

function reasonMessage(reason?: PreviewReason): string {
  switch (reason) {
    case 'too-large':
      return 'Conteúdo acima do limite de 16 MiB para preview.';
    case 'empty':
      return 'BLOB vazio.';
    default:
      return 'Sem prévia para este formato.';
  }
}

function Placeholder({ message }: { message: string }) {
  return (
    <div className="lob-preview lob-preview__placeholder">
      <IconAlert />
      <p>{message}</p>
      <p className="lob-preview__hint">Use “Baixar...” para obter o arquivo completo.</p>
    </div>
  );
}

/** Visualizador somente-leitura de CLOB/NCLOB/BLOB. HTML/SVG ficam em iframe
 *  sandboxed; PDF usa o viewer PDF.js; imagens usam object URL; texto de
 *  código passa pelo Monaco com a linguagem do mimetype. */
export function LobViewerDialog({
  column,
  lob,
  loading,
  error,
  text,
  mime,
  size,
  truncated,
  data,
  preview,
  reason,
  monacoTheme,
  onClose,
  onDownload,
  onRetry,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [view, setView] = useState<'preview' | 'code'>('preview');
  const [formatted, setFormatted] = useState(true);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const content = text ?? '';
  const sourceLanguage = syntaxLanguage(mime ?? '');
  const mode = previewKind(mime ?? '', Boolean(truncated));
  const binaryPreview = preview === 'pdf' || preview === 'image';
  const xmlMode =
    mode === 'text' &&
    sourceLanguage === 'xml' &&
    String(mime ?? '').toLowerCase() !== 'image/svg+xml';
  const shown = useMemo(() => {
    if (truncated) return content;
    if (mode === 'json') return formatted ? prettyJson(content) : content;
    if (xmlMode) return formatted ? prettyXml(content) : content;
    return content;
  }, [content, formatted, mode, truncated, xmlMode]);

  useEffect(() => {
    setView('preview');
    setFormatted(true);
    setImageError(false);
  }, [lob.__qcLob, mime, data]);

  useEffect(() => {
    if (!data || preview !== 'image') {
      setObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(
      new Blob([data.slice().buffer as ArrayBuffer], {
        type: mime || 'application/octet-stream',
      }),
    );
    setObjectUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [data, mime, preview]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
    } catch {
      setCopyError('Não foi possível copiar para a área de transferência.');
    }
  }

  const sizeLabel = lob.kind === 'BLOB' ? formatByteSize(size) : formatCharCount(size);
  const htmlToggle = (mode === 'html' || mode === 'svg') && !truncated && !binaryPreview;
  const textToggle = (mode === 'json' || xmlMode) && !truncated && !binaryPreview;
  const canToggle = htmlToggle || textToggle;
  const showFrame = htmlToggle && view === 'preview';
  const showEditor =
    !binaryPreview &&
    preview !== 'none' &&
    !showFrame &&
    (mode === 'json' || sourceLanguage !== 'plaintext');
  const canCopy = !binaryPreview && Boolean(content);

  const footer = (
    <>
      {copyError && (
        <span className="lob-meta__warn" role="alert">
          {copyError}
        </span>
      )}
      {canCopy && (
        <button
          type="button"
          className="btn btn--ghost"
          onClick={copy}
          disabled={loading || Boolean(error)}
        >
          <IconCopy size={13} />
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      )}
      <button type="button" className="btn btn--ghost" onClick={onDownload}>
        <IconDownload size={13} />
        Baixar...
      </button>
      <div className="dialog__actions">
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Fechar
        </button>
      </div>
    </>
  );

  return (
    <Modal
      title={`${column} · ${lob.kind}`}
      onClose={onClose}
      className="dialog--lob"
      footer={footer}
    >
      <div className="lob-meta">
        <span className="lob-meta__chip">{mime ?? 'detectando…'}</span>
        <span className="lob-meta__item">{sizeLabel}</span>
        {truncated && <span className="lob-meta__warn">conteúdo truncado</span>}
        {reason === 'too-large' && (
          <span className="lob-meta__warn">acima do limite de preview</span>
        )}
        {canToggle && (
          <div className="lob-view-switch" role="group" aria-label="Modo de visualização">
            <button
              type="button"
              className="lob-view-switch__btn"
              aria-pressed={htmlToggle ? view === 'preview' : formatted}
              onClick={() => (htmlToggle ? setView('preview') : setFormatted(true))}
            >
              {htmlToggle ? 'Visualizar' : 'Formatado'}
            </button>
            <button
              type="button"
              className="lob-view-switch__btn"
              aria-pressed={htmlToggle ? view === 'code' : !formatted}
              onClick={() => (htmlToggle ? setView('code') : setFormatted(false))}
            >
              {htmlToggle ? 'Código' : 'Original'}
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="lob-preview lob-preview--state">
          <span className="busyline" />
          <p className="lob-preview__hint">Carregando conteúdo…</p>
        </div>
      ) : error ? (
        <div className="notice notice--danger" role="alert">
          <IconAlert />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--compact" onClick={onRetry}>
            <IconRefresh size={13} />
            Tentar novamente
          </button>
        </div>
      ) : preview === 'none' ? (
        <Placeholder message={reasonMessage(reason)} />
      ) : preview === 'pdf' ? (
        data ? (
          <PdfPreviewLoader key={lob.__qcLob} data={data} column={column} />
        ) : (
          <Placeholder message="Visualizador de PDF indisponível." />
        )
      ) : preview === 'image' ? (
        objectUrl && !imageError ? (
          <div className="lob-preview lob-preview__image-wrap">
            <img
              className="lob-preview__image"
              src={objectUrl}
              alt={`Conteúdo de ${column}`}
              onError={() => setImageError(true)}
            />
          </div>
        ) : (
          <Placeholder message="Não foi possível renderizar a imagem." />
        )
      ) : showFrame ? (
        <iframe
          className="lob-preview__frame"
          sandbox=""
          referrerPolicy="no-referrer"
          title={`Conteúdo de ${column}`}
          srcDoc={shown}
        />
      ) : showEditor ? (
        <div className="lob-preview__editor">
          <MonacoEditor
            height="100%"
            language={sourceLanguage}
            theme={monacoTheme}
            path={`lob-${lob.__qcLob}-${view}`}
            value={shown}
            options={SOURCE_OPTIONS}
            beforeMount={OCTOBASE_BEFORE_MOUNT}
            loading={<p className="lob-preview__hint">Carregando realce…</p>}
          />
        </div>
      ) : (
        <pre className="lob-preview lob-preview__text">{shown}</pre>
      )}

      {truncated && !loading && !error && (
        <p className="lob-preview__hint">
          Exibindo os primeiros {formatCharCount(content.length)}. Use “Baixar...” para obter o
          conteúdo completo.
        </p>
      )}
    </Modal>
  );
}

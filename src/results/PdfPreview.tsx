import { useEffect, useRef, useState } from 'react';
import {
  AnnotationMode,
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import {
  EventBus,
  FindState,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from 'pdfjs-dist/web/pdf_viewer.mjs';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { IconChevron, IconPrinter, IconRefresh, IconSearch, IconZoomIn, IconZoomOut } from '../ui/icons';
import {
  PDF_PRINT_MAX_PAGES,
  clampPage,
  nextPage,
  passwordMessage,
  prevPage,
  printProgressLabel,
  searchStatusLabel,
  zoomPercent,
  type PdfSearchState,
} from './pdfViewerModel';

GlobalWorkerOptions.workerSrc = workerSrc;

type Props = {
  data: Uint8Array;
  column: string;
};

type PasswordPrompt = {
  updatePassword: (password: string) => void;
  reason: number;
};

function removePrintRoot() {
  document.querySelector('.pdf-print-root')?.remove();
  document.body.classList.remove('pdf-printing');
}

/** Viewer de PDF em canvas, com toolbar própria e PDF.js carregado sob demanda. */
export function PdfPreview({ data, column }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLDivElement | null>(null);
  const eventBusRef = useRef<EventBus | null>(null);
  const findControllerRef = useRef<PDFFindController | null>(null);
  const pdfViewerRef = useRef<PDFViewer | null>(null);
  const loadingTaskRef = useRef<any>(null);
  const pdfDocumentRef = useRef<PDFDocumentProxy | null>(null);
  const cancelledRef = useRef(false);
  const printRunRef = useRef(0);
  const printTimerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);

  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [totalPages, setTotalPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [passwordPrompt, setPasswordPrompt] = useState<PasswordPrompt | null>(null);
  const [passwordValue, setPasswordValue] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchState, setSearchState] = useState<PdfSearchState>('idle');
  const [matches, setMatches] = useState({ current: 0, total: 0 });
  const [printing, setPrinting] = useState<{ done: number; total: number } | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    const viewerElement = viewerRef.current;
    if (!container || !viewerElement) return;

    let disposed = false;
    cancelledRef.current = false;
    printRunRef.current += 1;
    if (printTimerRef.current !== null) {
      window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    removePrintRoot();
    setLoading(true);
    setError(null);
    setPasswordPrompt(null);
    setPasswordValue('');
    setPasswordError(null);
    setSearchOpen(false);
    setQuery('');
    setSearchState('idle');
    setMatches({ current: 0, total: 0 });
    setPrinting(null);
    setPrintError(null);
    removePrintRoot();
    setPage(1);
    setPageInput('1');
    setTotalPages(0);

    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus });
    const findController = new PDFFindController({ eventBus, linkService });
    const pdfViewer = new PDFViewer({
      container,
      viewer: viewerElement,
      eventBus,
      linkService,
      findController,
      annotationMode: AnnotationMode.DISABLE,
    });
    linkService.setViewer(pdfViewer);
    eventBusRef.current = eventBus;
    findControllerRef.current = findController;
    pdfViewerRef.current = pdfViewer;

    const onPagesInit = () => {
      if (disposed) return;
      pdfViewer.currentScaleValue = 'page-width';
      setScale(pdfViewer.currentScale);
    };
    const onPageChanging = (event: any) => {
      if (disposed) return;
      const value = Number(event?.pageNumber) || 1;
      setPage(value);
      setPageInput(String(value));
    };
    const onScaleChanging = (event: any) => {
      if (disposed) return;
      setScale(Number(event?.scale) || pdfViewer.currentScale || 1);
    };
    const onFindMatches = (event: any) => {
      if (disposed) return;
      const count = event?.matchesCount;
      if (!count) return;
      setMatches({ current: Number(count.current) || 0, total: Number(count.total) || 0 });
      setSearchState(Number(count.total) > 0 ? 'found' : 'not-found');
    };
    const onFindState = (event: any) => {
      if (disposed) return;
      const count = event?.matchesCount;
      if (count) {
        setMatches({ current: Number(count.current) || 0, total: Number(count.total) || 0 });
      }
      const state = Number(event?.state);
      if (state === FindState.PENDING) setSearchState('pending');
      else if (state === FindState.NOT_FOUND) setSearchState('not-found');
      else if (state === FindState.FOUND || state === FindState.WRAPPED) {
        setSearchState('found');
      }
    };

    eventBus.on('pagesinit', onPagesInit);
    eventBus.on('pagechanging', onPageChanging);
    eventBus.on('scalechanging', onScaleChanging);
    eventBus.on('updatefindmatchescount', onFindMatches);
    eventBus.on('updatefindcontrolstate', onFindState);

    const loadingTask = getDocument({
      data: data.slice(),
      isEvalSupported: false,
      useSystemFonts: true,
    });
    loadingTaskRef.current = loadingTask;
    loadingTask.onPassword = (updatePassword: (password: string) => void, reason: number) => {
      if (disposed || cancelledRef.current) return;
      setPasswordPrompt({ updatePassword, reason });
      setPasswordError(reason === PasswordResponses.INCORRECT_PASSWORD ? 'Senha incorreta' : null);
    };

    loadingTask.promise
      .then(async (pdfDocument: PDFDocumentProxy) => {
        if (disposed || cancelledRef.current) return;
        pdfDocumentRef.current = pdfDocument;
        setTotalPages(pdfDocument.numPages);
        await pdfViewer.setDocument(pdfDocument);
        if (disposed || cancelledRef.current) return;
        linkService.setDocument(pdfDocument, null);
        setLoading(false);
      })
      .catch((reason: any) => {
        if (disposed || cancelledRef.current) return;
        setLoading(false);
        setError(
          reason?.name === 'PasswordException'
            ? 'PDF protegido por senha; use Baixar… para abrir em outro leitor.'
            : 'Não foi possível renderizar o PDF.',
        );
      });

    return () => {
      disposed = true;
      cancelledRef.current = true;
      printRunRef.current += 1;
      if (printTimerRef.current !== null) {
        window.clearTimeout(printTimerRef.current);
        printTimerRef.current = null;
      }
      eventBus.off('pagesinit', onPagesInit);
      eventBus.off('pagechanging', onPageChanging);
      eventBus.off('scalechanging', onScaleChanging);
      eventBus.off('updatefindmatchescount', onFindMatches);
      eventBus.off('updatefindcontrolstate', onFindState);
      try {
        pdfViewer.setDocument(null as any);
        pdfViewer.cleanup();
      } catch {
        /* viewer já destruído */
      }
      try {
        linkService.setDocument(null, null);
      } catch {
        /* link service já destruído */
      }
      try {
        loadingTask.destroy();
      } catch {
        /* loading task já encerrado */
      }
      eventBusRef.current = null;
      findControllerRef.current = null;
      pdfViewerRef.current = null;
      pdfDocumentRef.current = null;
      loadingTaskRef.current = null;
      viewerElement.replaceChildren();
      removePrintRoot();
    };
  }, [data, reloadKey]);

  function applyPageInput() {
    const value = clampPage(Number.parseInt(pageInput, 10), totalPages);
    setPageInput(String(value));
    if (pdfViewerRef.current) pdfViewerRef.current.currentPageNumber = value;
  }

  function goPrev() {
    if (!pdfViewerRef.current) return;
    const value = prevPage(page, totalPages);
    pdfViewerRef.current.currentPageNumber = value;
  }

  function goNext() {
    if (!pdfViewerRef.current) return;
    const value = nextPage(page, totalPages);
    pdfViewerRef.current.currentPageNumber = value;
  }

  function zoom(delta: number) {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    if (delta > 0) viewer.increaseScale({ steps: 1 });
    else viewer.decreaseScale({ steps: 1 });
    const next = Math.min(4, Math.max(0.5, viewer.currentScale));
    if (next !== viewer.currentScale) viewer.currentScale = next;
    setScale(viewer.currentScale);
  }

  function fitWidth() {
    const viewer = pdfViewerRef.current;
    if (!viewer) return;
    viewer.currentScaleValue = 'page-width';
    setScale(viewer.currentScale);
  }

  function submitPassword() {
    if (!passwordPrompt || !passwordValue) return;
    const prompt = passwordPrompt;
    setPasswordPrompt(null);
    setPasswordValue('');
    prompt.updatePassword(passwordValue);
  }

  function cancelPassword() {
    cancelledRef.current = true;
    setPasswordPrompt(null);
    setPasswordValue('');
    try {
      loadingTaskRef.current?.destroy();
    } catch {
      /* já encerrado */
    }
    setError('PDF protegido por senha; use Baixar… para abrir em outro leitor.');
    setLoading(false);
  }

  function toggleSearch() {
    if (searchOpen) {
      closeSearch();
      return;
    }
    setSearchOpen(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    setQuery('');
    setSearchState('idle');
    setMatches({ current: 0, total: 0 });
    eventBusRef.current?.dispatch('findbarclose', { source: null });
  }

  function runFind(queryValue: string, previous: boolean) {
    const value = queryValue.trim();
    if (!value) return;
    setSearchState('pending');
    eventBusRef.current?.dispatch('find', {
      source: null,
      type: '',
      query: value,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: true,
    });
  }

  function findAgain(previous: boolean) {
    if (!query.trim()) return;
    setSearchState('pending');
    eventBusRef.current?.dispatch('find', {
      source: null,
      type: 'again',
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: true,
    });
  }

  async function printAllPages() {
    const pdf = pdfDocumentRef.current;
    if (!pdf || printing) return;
    if (pdf.numPages > PDF_PRINT_MAX_PAGES) {
      setPrintError(
        `PDF com mais de ${PDF_PRINT_MAX_PAGES} páginas. Use “Baixar...” para imprimir no leitor externo.`,
      );
      return;
    }

    const run = ++printRunRef.current;
    if (printTimerRef.current !== null) {
      window.clearTimeout(printTimerRef.current);
      printTimerRef.current = null;
    }
    setPrintError(null);
    setPrinting({ done: 0, total: pdf.numPages });
    removePrintRoot();
    const root = document.createElement('div');
    root.className = 'pdf-print-root';
    root.setAttribute('aria-hidden', 'true');
    document.body.appendChild(root);
    document.body.classList.add('pdf-printing');
    const current = () => run === printRunRef.current;
    const cleanup = () => {
      window.removeEventListener('afterprint', cleanup);
      if (printTimerRef.current !== null) {
        window.clearTimeout(printTimerRef.current);
        printTimerRef.current = null;
      }
      removePrintRoot();
      if (current() && aliveRef.current) setPrinting(null);
    };

    try {
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        if (!current()) return;
        const page = await pdf.getPage(pageNumber);
        if (!current()) return;
        /* Escala de impressão: 1.5 (~108 DPI) equilibra nitidez e memória. A
           rasterização retém TODAS as páginas como PNG no DOM até o afterprint;
           escala 2 (~144 DPI) em PDFs gráficos chega a centenas de MB. */
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas indisponível para impressão.');
        await page.render({ canvasContext: context, viewport, intent: 'print' }).promise;
        if (!current()) return;
        const img = document.createElement('img');
        img.src = canvas.toDataURL('image/png');
        img.alt = `Página ${pageNumber}`;
        root.appendChild(img);
        if (current() && aliveRef.current) {
          setPrinting({ done: pageNumber, total: pdf.numPages });
        }
        page.cleanup();
      }
      if (!current()) return;
      await Promise.all(
        Array.from(root.querySelectorAll('img')).map(img => img.decode().catch(() => {})),
      );
      if (!current()) return;
      window.addEventListener('afterprint', cleanup, { once: true });
      printTimerRef.current = window.setTimeout(cleanup, 60_000);
      window.print();
    } catch {
      cleanup();
      if (current() && aliveRef.current) {
        setPrintError('Não foi possível preparar a impressão. Use “Baixar...” para o PDF completo.');
      }
    }
  }

  const searchLabel = searchStatusLabel(searchState, matches.current, matches.total);
  const ready = !loading && !error && totalPages > 0;

  return (
    <div className="pdf-preview">
      <div className="pdf-preview__toolbar">
        <div className="pdf-preview__group" aria-label="Navegação de páginas">
          <button
            type="button"
            className="btn btn--ghost btn--compact pdf-preview__nav"
            onClick={goPrev}
            disabled={page <= 1 || loading}
            title="Página anterior"
            aria-label="Página anterior"
          >
            <span className="pdf-preview__chevron-prev">
              <IconChevron size={13} />
            </span>
          </button>
          <input
            className="pdf-preview__page-input"
            value={pageInput}
            onChange={event => setPageInput(event.target.value)}
            onBlur={applyPageInput}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyPageInput();
              }
            }}
            aria-label="Página"
            inputMode="numeric"
            disabled={loading || totalPages === 0}
          />
          <span className="pdf-preview__page-total">/ {totalPages || '—'}</span>
          <button
            type="button"
            className="btn btn--ghost btn--compact pdf-preview__nav"
            onClick={goNext}
            disabled={loading || totalPages === 0 || page >= totalPages}
            title="Próxima página"
            aria-label="Próxima página"
          >
            <IconChevron size={13} />
          </button>
        </div>

        <div className="pdf-preview__group" aria-label="Zoom">
          <button
            type="button"
            className="btn btn--ghost btn--compact"
            onClick={() => zoom(-1)}
            disabled={!ready}
            title="Diminuir zoom"
            aria-label="Diminuir zoom"
          >
            <IconZoomOut size={13} />
          </button>
          <span className="pdf-preview__zoom" title="Zoom atual">
            {zoomPercent(scale)}%
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--compact"
            onClick={() => zoom(1)}
            disabled={!ready}
            title="Aumentar zoom"
            aria-label="Aumentar zoom"
          >
            <IconZoomIn size={13} />
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--compact"
            onClick={fitWidth}
            disabled={!ready}
            title="Ajustar à largura"
          >
            Ajustar
          </button>
        </div>

        <div className="pdf-preview__group pdf-preview__group--end">
          <button
            type="button"
            className="btn btn--ghost btn--compact"
            onClick={() => void printAllPages()}
            disabled={!ready || Boolean(printing)}
            title="Imprimir PDF"
            aria-label="Imprimir PDF"
          >
            <IconPrinter size={13} />
            {printing ? 'Imprimindo…' : 'Imprimir'}
          </button>
          {printing && (
            <span className="pdf-preview__print-status">
              {printProgressLabel(printing.done, printing.total)}
            </span>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--compact"
            onClick={toggleSearch}
            disabled={!ready}
            title={searchOpen ? 'Fechar busca' : 'Buscar no PDF'}
            aria-label={searchOpen ? 'Fechar busca' : 'Buscar no PDF'}
          >
            <IconSearch size={13} />
            Buscar
          </button>
          {searchOpen && (
            <div className="pdf-preview__search">
              <input
                autoFocus
                className="pdf-preview__search-input"
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    event.preventDefault();
                    event.stopPropagation();
                    closeSearch();
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    if (event.shiftKey) findAgain(true);
                    else if (matches.total > 0 && query.trim()) findAgain(false);
                    else runFind(query, false);
                  }
                }}
                placeholder="Buscar…"
                aria-label="Buscar no PDF"
                spellCheck={false}
              />
              <span className="pdf-preview__search-status">
                {searchLabel}
              </span>
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => findAgain(true)}
                disabled={matches.total === 0}
                title="Resultado anterior"
                aria-label="Resultado anterior"
              >
                ↑
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => findAgain(false)}
                disabled={matches.total === 0}
                title="Próximo resultado"
                aria-label="Próximo resultado"
              >
                ↓
              </button>
            </div>
          )}
        </div>
      </div>

      {printError && (
        <div className="pdf-preview__notice" role="alert">
          {printError}
        </div>
      )}

      <div className="pdf-preview__view">
        <div className="pdf-preview__viewport" ref={containerRef}>
          <div className="pdfViewer" ref={viewerRef} />
          {loading && (
            <div className="pdf-preview__state">
              <span className="busyline" />
              <span>Carregando PDF…</span>
            </div>
          )}
          {error && !loading && (
            <div className="pdf-preview__state pdf-preview__state--error">
              <IconRefresh size={14} />
              <span>{error}</span>
              <button
                type="button"
                className="btn btn--ghost btn--compact"
                onClick={() => setReloadKey(value => value + 1)}
              >
                <IconRefresh size={12} />
                Tentar novamente
              </button>
            </div>
          )}
        </div>
      </div>

      {passwordPrompt && (
        <div className="pdf-preview__password" role="dialog" aria-label="PDF protegido por senha">
          <p>{passwordError ?? passwordMessage(passwordPrompt.reason)}</p>
          <input
            autoFocus
            type="password"
            value={passwordValue}
            onChange={event => setPasswordValue(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault();
                submitPassword();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                cancelPassword();
              }
            }}
            aria-label="Senha do PDF"
            placeholder="Senha do PDF"
          />
          <div className="pdf-preview__password-actions">
            <button
              type="button"
              className="btn btn--ghost btn--compact"
              onClick={cancelPassword}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn--primary btn--compact"
              onClick={submitPassword}
              disabled={!passwordValue}
            >
              Abrir
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

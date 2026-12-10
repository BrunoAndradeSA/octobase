/* Tipos mínimos do subpath ESM do PDF.js viewer. O pacote publica os tipos
   em `pdfjs-dist/types/web/pdf_viewer`, mas não os associa ao caminho
   `pdfjs-dist/web/pdf_viewer.mjs`; declaramos só o que o OctoBase usa. */
declare module 'pdfjs-dist/web/pdf_viewer.mjs' {
  import type { PDFDocumentProxy } from 'pdfjs-dist';

  export class EventBus {
    constructor();
    on(name: string, listener: (event: any) => void): void;
    off(name: string, listener: (event: any) => void): void;
    dispatch(name: string, data?: any): void;
  }

  export class PDFLinkService {
    constructor(options: { eventBus: EventBus });
    setViewer(viewer: unknown): void;
    setDocument(pdfDocument: PDFDocumentProxy | null, hash?: string | null): void;
  }

  export class PDFFindController {
    constructor(options: { eventBus: EventBus; linkService: PDFLinkService });
  }

  export class PDFViewer {
    constructor(options: {
      container: HTMLDivElement;
      viewer: HTMLDivElement;
      eventBus: EventBus;
      linkService: PDFLinkService;
      findController: PDFFindController;
      annotationMode?: number;
    });
    setDocument(pdfDocument: PDFDocumentProxy): Promise<void> | void;
    cleanup(): void;
    currentPageNumber: number;
    currentScale: number;
    currentScaleValue: string;
    increaseScale(options?: { steps?: number }): void;
    decreaseScale(options?: { steps?: number }): void;
  }

  export const FindState: {
    FOUND: number;
    NOT_FOUND: number;
    PENDING: number;
    WRAPPED: number;
  };
}

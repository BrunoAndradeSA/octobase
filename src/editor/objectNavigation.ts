/* Navegação Ctrl+Click — SQL Window (docs/GUIDELINES.md).
   O gesto, o destino e os tipos de objeto são decisão local.
   O Monaco entrega o gesto (Ctrl+Click/F12) via DefinitionProvider; a
   location aponta para URI sintético qcraft-obj:// e o opener page-level
   chama o fluxo "Editar" do Explorer (editExplorerObject). */
import type { Monaco } from '@monaco-editor/react';
import type { editor, languages, CancellationToken, IDisposable } from 'monaco-editor';
import { PLSQL_LANG } from '../theme/monaco';
import { literalAt } from './sqlAliases';
import {
  resolveObjectAt, encodeObjectUri, parseObjectUri,
  buildEditableWordMap, wordRangesInLine, markableSpans,
  type NavigationObject, type ObjectTarget,
} from './objectNavigationCore';

export type { NavigationObject, ObjectTarget } from './objectNavigationCore';

export type ObjectNavigation = { dispose(): void };

/** Decorador da sinalização: também aceita rescan() (lista do loader trocou). */
export type ObjectDecor = ObjectNavigation & { rescan(): void };

export function installObjectNavigation(
  monaco: Monaco,
  opts: {
    load: () => Promise<NavigationObject[]>;
    isModelActive: (model: editor.ITextModel) => boolean;
  },
): ObjectNavigation {
  const provider: IDisposable = monaco.languages.registerDefinitionProvider(PLSQL_LANG, {
    async provideDefinition(model, position, token: CancellationToken) {
      if (!opts.isModelActive(model)) return undefined;
      const word = model.getWordAtPosition(position);
      if (!word) return undefined;
      /* Strings e comentários não são nomes de objeto livres; o miolo de
         identificadores citados ("Nome") pode resolver — aspas não são
         detectadas no MVP (lacuna do §7.13). */
      if (literalAt(model.getValue(), model.getOffsetAt(position))) return undefined;
      let objects: NavigationObject[];
      try {
        objects = await opts.load();
      } catch {
        return undefined; /* erro de carga = sem navegação (padrão do §6.2). */
      }
      if (token.isCancellationRequested) return undefined;
      const target = resolveObjectAt(word.word, objects);
      if (!target) return undefined;
      return {
        uri: monaco.Uri.parse(encodeObjectUri(target)),
        range: new monaco.Range(
          position.lineNumber, word.startColumn, position.lineNumber, word.endColumn,
        ),
      } satisfies languages.Location;
    },
  });
  return { dispose: () => provider.dispose() };
}

let openerInstalled = false;
let openerHandler: ((o: ObjectTarget) => void) | null = null;

/* Opener page-level, registrado uma única vez (monaco é singleton); remontagens
   do editor só atualizam o handler. A rota do Ctrl+Click/F12 é
   ICodeEditorService.openCodeEditor (DefinitionAction): monaco.editor.
   registerEditorOpener é a API consultada nela — registerLinkOpener (IOpener-
   Service) pertence ao fluxo de URLs detectadas e NUNCA é consultado aqui;
   sem handler, o default "faz nada" com recurso fora do modelo atual
   (monaco.d.ts registerEditorOpener). Recurso estranho → false e o default
   segue (Review Focus 5). */
export function installObjectOpener(
  monaco: Monaco,
  onOpen: (o: ObjectTarget) => void,
): void {
  openerHandler = onOpen;
  if (openerInstalled) return;
  openerInstalled = true;
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource) {
      const target = parseObjectUri(resource.toString());
      if (!target || !openerHandler) return false;
      openerHandler(target);
      return true;
    },
  });
}

/* Sinalização persistente do Ctrl+Click: sublinha os
   identificadores que resolvem objetos editáveis, sobre a MESMA lista do
   provider (zero consultas novas). Tipos de token vêm com o tokenPostfix
   `.plsql` da linguagem — o filtro é POR PREFIXO via markableSpans (core), que
   também alterna a máscara dos citados: o miolo entre aspas emite `identifier`
   igual ao livre, e quem abre/fecha são os delimitadores `identifier.quote*`.
   `TABLE`/`VIEW`/`SEQUENCE` nunca chegam ao mapa; conteúdo entre `q'[…]'` PODE
   marcar falso (a gramática sql do monaco não tem regra de q-quote — limitação
   documentada em docs/GUIDELINES.md). O tokenize roda
   sobre o VALOR INTEIRO (estado de Monarch carrega de linha em linha — linha
   a linha produziria identifier falso dentro de comentário de bloco
   multi-linha), com debounce de 300ms e guard de geração: scan vencido não
   escreve. Como a marca só aparece com Ctrl pressionado, o scan é feito sob
   demanda no primeiro Ctrl (e não a cada pausa de digitação); lista vazia
   limpa os spans sem tokenizar. O App chama rescan() quando o loader troca
   (efeito do completions) para não acender marcas da conexão anterior. */
export function installObjectLinkDecorations(
  monaco: Monaco,
  opts: {
    editor: editor.IStandaloneCodeEditor;
    load: () => Promise<NavigationObject[]>;
  },
): ObjectDecor {
  const collection = opts.editor.createDecorationsCollection();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight = 0;
  let contentDispose: IDisposable | null = null;
  let keyExtras: IDisposable[] = [];
  /* A marca só tem efeito com Ctrl pressionado (`.qc-ctrl-held .qc-obj-link`).
     Gerar os spans a cada pausa digitada custava um `tokenize` do documento
     inteiro sem nada visível; agora o scan é sob demanda, no primeiro Ctrl. */
  let ctrlHeld = false;
  let dirty = true;

  const stopTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  function bindContent(): IDisposable {
    return opts.editor.onDidChangeModelContent(() => {
      dirty = true;
      /* Invalida um scan em voo: o texto mudou depois que ele leu o modelo. */
      inflight++;
      if (!ctrlHeld) return;
      stopTimer();
      timer = setTimeout(scan, 300);
    });
  }

  function scan(): void {
    stopTimer();
    const model = opts.editor.getModel();
    if (!model) {
      collection.set([]);
      return;
    }
    const gen = ++inflight;
    void opts.load()
      .then((list) => {
        /* Scan vencido ou modelo solto não escreve decorações (modelos trocam
           por aba — Review Focus 2). */
        if (gen !== inflight || model.isDisposed()) return;
        dirty = false;
        const map = buildEditableWordMap(list);
        /* Sem objeto editável não há palavra a marcar: evita tokenizar o
           documento à toa (caso comum de conexão ainda sem sessão). */
        if (map.size === 0) {
          collection.set([]);
          return;
        }
        const allLines = monaco.editor.tokenize(model.getValue(), PLSQL_LANG);
        const count = Math.min(model.getLineCount(), allLines.length);
        const decos: editor.IModelDeltaDecoration[] = [];
        for (let n = 1; n <= count; n++) {
          const tokens = allLines[n - 1];
          if (!tokens?.length) continue;
          const line = model.getLineContent(n);
          if (!line) continue;
          const spans = markableSpans(tokens, line.length);
          if (spans.length === 0) continue;
          for (const r of wordRangesInLine(n, line, spans, map)) {
            decos.push({
              range: new monaco.Range(r.line, r.startCol, r.line, r.endCol),
              options: { inlineClassName: 'qc-obj-link' },
            });
          }
        }
        collection.set(decos);
      })
      .catch(() => {
        /* Falha de carga = sem marca, nunca acumulada (padrão do §6.2). */
        if (gen === inflight) collection.set([]);
      });
  }

  const modelDispose = opts.editor.onDidChangeModel(() => {
    contentDispose?.dispose();
    contentDispose = bindContent();
    dirty = true;
    stopTimer();
    inflight++;
    collection.set([]);
    if (ctrlHeld) scan();
  });
  contentDispose = bindContent();

  /* Afância do Ctrl (correção medida no lab): com listeners no EDITOR, Ctrl
     pressionado sem foco no SQL Window nunca aplicava a classe — keydown não
     chega a um editor sem foco — e o hover ficava morto. Os listeners são de
     WINDOW (focado ou não marca o container); keyup/blur retiram (nada de
     estado preso). O goto-definition-link nativo do monaco nunca decora URIs
     qcraft-obj (createModelReference não acha textModel) — o affordance é o
     CSS :hover da marca. */
  const container = opts.editor.getContainerDomNode?.();
  if (container) {
    const setCtrl = (on: boolean): void => {
      container.classList.toggle('qc-ctrl-held', on);
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Control' || ctrlHeld) return;
      ctrlHeld = true;
      setCtrl(true);
      if (dirty) scan();
    };
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key !== 'Control') return;
      ctrlHeld = false;
      stopTimer();
      setCtrl(false);
    };
    const onWindowBlur = (): void => {
      ctrlHeld = false;
      stopTimer();
      setCtrl(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    keyExtras = [
      { dispose: () => window.removeEventListener('keydown', onKeyDown) },
      { dispose: () => window.removeEventListener('keyup', onKeyUp) },
      { dispose: () => window.removeEventListener('blur', onWindowBlur) },
    ];
  }

  return {
    dispose() {
      stopTimer();
      modelDispose.dispose();
      contentDispose?.dispose();
      contentDispose = null;
      for (const d of keyExtras) d.dispose();
      keyExtras = [];
      collection.set([]);
    },
    /* Re-scan imediato: o App chama quando o loader troca (efeito do
       completions) — sem isso, a lista antiga acenderia marcas da conexão
       anterior até a próxima edição. Sem Ctrl não há marca visível: limpa e
       deixa o próximo Ctrl reconstruir. */
    rescan() {
      dirty = true;
      stopTimer();
      if (!ctrlHeld) {
        inflight++;
        collection.set([]);
        return;
      }
      scan();
    },
  };
}

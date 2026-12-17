/* Carregamento sob demanda do runtime local do Monaco (edcore.main, chunk de
   ~3,3 MB). O loader do @monaco-editor/react só é configurado depois que o
   módulo chega; por isso nenhum <Editor> pode montar antes de ensureMonaco(). */
import { loader } from '@monaco-editor/react';
import {
  setLobPreviewTokenizers,
  type BasicLanguageTokenizer,
} from '../theme/monaco';

type MonacoModule = typeof import('monaco-editor/esm/vs/editor/edcore.main.js');

let pending: Promise<MonacoModule> | null = null;

/** Carrega (uma vez) o runtime local e aponta o loader para ele — nunca CDN.
 *  Os tokenizers xml/html acompanham o próprio Monaco (basic-languages importa
 *  editor.api.js), então vêm no mesmo carregamento sob demanda. */
export function ensureMonaco(): Promise<MonacoModule> {
  if (!pending) {
    pending = Promise.all([
      import('monaco-editor/esm/vs/editor/edcore.main.js'),
      import('monaco-editor/esm/vs/basic-languages/xml/xml.js'),
      import('monaco-editor/esm/vs/basic-languages/html/html.js'),
    ]).then(([monaco, xml, html]) => {
      setLobPreviewTokenizers(
        { conf: xml.conf as BasicLanguageTokenizer['conf'], language: xml.language as BasicLanguageTokenizer['language'] },
        { conf: html.conf as BasicLanguageTokenizer['conf'], language: html.language as BasicLanguageTokenizer['language'] },
      );
      loader.config({ monaco });
      return monaco;
    }).catch((error: unknown) => {
      pending = null;
      throw error;
    });
  }
  return pending;
}

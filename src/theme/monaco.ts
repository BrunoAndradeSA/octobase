/* Temas do Monaco do OctoBase — editor de vidro (fundo transparente) com
   sintaxe derivada da paleta ativa. Um tema por paleta de UI
   (src/theme/palettes.ts); o fundo continua transparente para o vidro do app.
   Também registra a linguagem `plsql` (tokenizer SQL do Monaco + vocabulário
   PL/SQL), compartilhada pelo editor e pelo painel Fonte. */
import type { BeforeMount, Monaco } from '@monaco-editor/react';
import type { editor, languages } from 'monaco-editor';
/* Tokenizer SQL que acompanha o monaco-editor: arquivo de dados puro, sem runtime.
   É a base da nossa linguagem — só a lista de palavras e tipos é estendida. */
import { conf as SQL_CONF, language as SQL_TOKENS } from 'monaco-editor/esm/vs/basic-languages/sql/sql.js';
import { allMonacoThemes } from './monacoTheme';

/** Linguagem usada no editor e no painel Fonte. */
export const PLSQL_LANG = 'plsql';

/** Registra um tema por paleta (gerados em monacoTheme.ts). */
export function defineOctoBaseThemes(monaco: Monaco) {
  for (const { id, data } of allMonacoThemes()) monaco.editor.defineTheme(id, data);
}

/* ----------------------------- PL/SQL ------------------------------------- */

/* Palavras do PL/SQL que o tokenizer SQL do Monaco não conhece (o resto — SELECT,
   BEGIN, END, EXCEPTION, PRAGMA, RAISE, CURSOR… — já vem dele e segue valendo). */
const PLSQL_KEYWORDS = [
  'PACKAGE',
  'BODY',
  'LOOP',
  'ELSIF',
  'TYPE',
  'SUBTYPE',
  'CONSTANT',
  'NOCOPY',
  'COLLECT',
  'FORALL',
  'AUTHID',
  'DETERMINISTIC',
  'PIPELINED',
  'RESULT_CACHE',
  'PARALLEL_ENABLE',
  'AUTONOMOUS_TRANSACTION',
  'SERIALLY_REUSABLE',
  'WRAPPED',
  'OVERLOADING',
  'REFERENCING',
  'INSERTING',
  'UPDATING',
  'DELETING',
  'CALLING',
  'NOTFOUND',
  'ISOPEN',
  'CLUSTER',
  'SEQUENCE',
  'CYCLE',
  'NOCYCLE',
  'NOMAXVALUE',
  'NOMINVALUE',
  'TABLESPACE',
  'PURGE',
  'ENABLE',
  'DISABLE',
  'ROLLUP',
  'CUBE',
  'MINUS',
  'ROWNUM',
  'START',
  'TREAT',
  'SYNONYM',
];

/* Tipos de dado: no SQL genérico são palavras-chave; aqui ganham a cor de `type`,
   que o tema já define — tipo deixa de se confundir com comando. */
const PLSQL_TYPES = [
  'VARCHAR2',
  'NVARCHAR2',
  'VARCHAR',
  'CHAR',
  'NCHAR',
  'NUMBER',
  'DECIMAL',
  'NUMERIC',
  'INTEGER',
  'INT',
  'SMALLINT',
  'FLOAT',
  'REAL',
  'DOUBLE',
  'PRECISION',
  'BINARY_FLOAT',
  'BINARY_DOUBLE',
  'PLS_INTEGER',
  'BINARY_INTEGER',
  'SIMPLE_INTEGER',
  'POSITIVE',
  'POSITIVEN',
  'NATURAL',
  'NATURALN',
  'SIGNTYPE',
  'BOOLEAN',
  'DATE',
  'TIMESTAMP',
  'INTERVAL',
  'CLOB',
  'NCLOB',
  'BLOB',
  'BFILE',
  'RAW',
  'LONG',
  'ROWID',
  'UROWID',
  'XMLTYPE',
  'JSON',
  'SYS_REFCURSOR',
  'REFCURSOR',
  'RECORD',
  'VARRAY',
  'ROWTYPE',
];

const PLSQL_VARIABLES = ['SYSDATE', 'SYSTIMESTAMP'];
const PLSQL_FUNCTIONS = ['SQLERRM'];

/* Vocabulário que o editor converte para MAIÚSCULAS ao digitar (ver
   src/editor/keywordCase.ts): as palavras-chave do SQL e do PL/SQL, os operadores
   textuais (AND, IN, LIKE, IS…) e os tipos de dado. Nomes de funções embutidas
   (`nvl`, `to_char`) não entram — não são reservados —, então ficam como digitados. */
export const RESERVED_WORDS: ReadonlySet<string> = new Set(
  [
    ...SQL_TOKENS.keywords,
    ...SQL_TOKENS.operators,
    ...PLSQL_KEYWORDS,
    ...PLSQL_TYPES,
    ...PLSQL_VARIABLES,
    ...PLSQL_FUNCTIONS,
  ]
    .filter(w => /^[A-Za-z_][A-Za-z0-9_]*$/.test(w))
    .map(w => w.toUpperCase()),
);

const SQL_ROOT = SQL_TOKENS.tokenizer.root;

/** Regra genérica de palavra do tokenizer SQL (`[\w@#$]+` + cases). */
const WORD_RULE_AT = SQL_ROOT.findIndex(
  r => Array.isArray(r) && r[0] instanceof RegExp && r[0].source === '[\\w@#$]+',
);

const WORD_RULE = WORD_RULE_AT >= 0 ? (SQL_ROOT[WORD_RULE_AT] as [RegExp, languages.IMonarchLanguageAction]) : null;

/* A regra de palavras do tokenizer SQL é reescrita com `@plsqlTypes` na frente: o
   Monarch NÃO segue para a próxima regra quando nenhum `case` casa — ele consome a
   palavra com token vazio. Por isso os tipos entram na mesma regra, antes de
   palavra-chave e identificador, que continuam resolvendo todo o resto. */
type WordAction = languages.IExpandedMonarchLanguageAction & { cases?: Record<string, string> };

function plsqlWordRule(): [RegExp, languages.IMonarchLanguageAction] {
  if (!WORD_RULE) return [/[\w@#$]+/, { cases: { '@plsqlTypes': 'type', '@default': 'identifier' } }];
  const [regex, action] = WORD_RULE;
  const { cases, ...rest } = action as WordAction;
  return [regex, { ...rest, cases: { '@plsqlTypes': 'type', ...(cases ?? {}) } }];
}

const PLSQL_ROOT: languages.IMonarchLanguageRule[] =
  WORD_RULE_AT >= 0
    ? [...SQL_ROOT.slice(0, WORD_RULE_AT), plsqlWordRule(), ...SQL_ROOT.slice(WORD_RULE_AT + 1)]
    : SQL_ROOT;

let plsqlRegistered = false;

/** Registra `plsql` uma única vez por página (o Monaco é singleton). */
export function registerPlSql(monaco: Monaco) {
  if (plsqlRegistered) return;
  plsqlRegistered = true;

  monaco.languages.register({
    id: PLSQL_LANG,
    aliases: ['PL/SQL', 'SQL'],
    extensions: ['.sql', '.pls', '.pks', '.pkb', '.prc', '.fnc', '.trg', '.typ', '.tps', '.tpb'],
  });
  monaco.languages.setLanguageConfiguration(PLSQL_LANG, SQL_CONF);
  monaco.languages.setMonarchTokensProvider(PLSQL_LANG, {
    ...SQL_TOKENS,
    /* Tokens namespaceados como `keyword.plsql`, `type.plsql`… — sem isto o
       tokenPostfix ".sql" da config original faria o tema base do Monaco vencer
       as nossas regras em `operator.sql` / `predefined.sql`. */
    tokenPostfix: '.plsql',
    keywords: [...SQL_TOKENS.keywords, ...PLSQL_KEYWORDS],
    builtinVariables: [...(SQL_TOKENS.builtinVariables ?? []), ...PLSQL_VARIABLES],
    builtinFunctions: [...(SQL_TOKENS.builtinFunctions ?? []), ...PLSQL_FUNCTIONS],
    plsqlTypes: PLSQL_TYPES,
    tokenizer: {
      ...SQL_TOKENS.tokenizer,
      root: PLSQL_ROOT,
    },
  });
}

/* --------------------- Idiomas do preview de LOB ---------------------------- */
/* syntaxLanguage (electron/lobContent.ts) devolve json/xml/html para o Editor do
   LobViewerDialog. O app roda local (sem CDN) e o Electron serve a página via
   file://, então usamos Só tokenizers Monarch (main thread, sem workers): xml e
   html vêm dos dados do pacote (mesmo arquivo puro do SQL) e o json tem
   tokenizer enxuto próprio — o pacote só oferece JSON via serviço com worker.
   Os escopos (string/number/keyword/delimiter) são os que o tema já colore. */

const JSON_TOKENS: languages.IMonarchLanguage = {
  tokenizer: {
    root: [
      [/"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/, 'string'],
      [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
      [/(?:true|false|null)\b/, 'keyword'],
      [/[{}[\],:]/, 'delimiter'],
      [/[ \t\r\n]+/, ''],
    ],
  },
};

const JSON_CONF: languages.LanguageConfiguration = {
  brackets: [
    ['{', '}'],
    ['[', ']'],
  ],
};

export type BasicLanguageTokenizer = {
  conf: languages.LanguageConfiguration;
  language: languages.IMonarchLanguage;
};

let lobTokenizers: { xml: BasicLanguageTokenizer; html: BasicLanguageTokenizer } | null = null;

/** Recebe os tokenizers xml/html do carregador sob demanda (monacoLoader). */
export function setLobPreviewTokenizers(xml: BasicLanguageTokenizer, html: BasicLanguageTokenizer) {
  lobTokenizers = { xml, html };
}

let lobLanguagesRegistered = false;

/** Registra xml/html/json uma única vez por página (o Monaco é singleton). */
export function registerLobPreviewLanguages(monaco: Monaco) {
  if (lobLanguagesRegistered || !lobTokenizers) return;
  lobLanguagesRegistered = true;

  const defs: { id: string; conf: languages.LanguageConfiguration; tokens: languages.IMonarchLanguage }[] = [
    { id: 'xml', conf: lobTokenizers.xml.conf, tokens: lobTokenizers.xml.language },
    { id: 'html', conf: lobTokenizers.html.conf, tokens: lobTokenizers.html.language },
    { id: 'json', conf: JSON_CONF, tokens: JSON_TOKENS },
  ];
  for (const { id, conf, tokens } of defs) {
    monaco.languages.register({ id });
    monaco.languages.setLanguageConfiguration(id, conf);
    monaco.languages.setMonarchTokensProvider(id, tokens);
  }
}

/** beforeMount único dos editores do OctoBase: temas + linguagem. */
export const OCTOBASE_BEFORE_MOUNT: BeforeMount = monaco => {
  defineOctoBaseThemes(monaco);
  registerPlSql(monaco);
  registerLobPreviewLanguages(monaco);
};

/* Opções compartilhadas do editor — denso, calmo, sem ruído visual. */
export const EDITOR_OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  minimap: { enabled: false },
  fontFamily: "'Geist Mono', ui-monospace, 'JetBrains Mono', Menlo, monospace",
  fontSize: 13,
  lineHeight: 22,
  fontLigatures: true,
  letterSpacing: 0.1,
  padding: { top: 14, bottom: 14 },
  scrollBeyondLastLine: false,
  renderLineHighlight: 'all',
  renderLineHighlightOnlyWhenFocus: false,
  smoothScrolling: true,
  cursorBlinking: 'smooth',
  cursorSmoothCaretAnimation: 'on',
  roundedSelection: true,
  automaticLayout: true,
  fixedOverflowWidgets: true,
  bracketPairColorization: { enabled: true },
  guides: { indentation: false, bracketPairs: false, highlightActiveBracketPair: false },
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9, useShadows: false },
  wordWrap: 'off',
  tabSize: 2,
  renderWhitespace: 'selection',
  contextmenu: true,
  stickyScroll: { enabled: false },
  /* Code Assistant: após 3 caracteres a lista de objetos aparece sozinha.
     Tab aceita a sugestão selecionada; com o widget fechado, tenta a melhor
     sugestão da palavra (a consulta de nomes / docs/GUIDELINES.md). */
  quickSuggestions: { other: true, comments: false, strings: false },
  suggestOnTriggerCharacters: true,
  acceptSuggestionOnEnter: 'on',
  tabCompletion: 'on',
};

/* Painel Fonte: mesma linguagem e tema do editor, só leitura — o realce vem do
   mesmo tokenizer, então o que se lê no Fonte é lido com as mesmas cores. */
export const SOURCE_OPTIONS: editor.IStandaloneEditorConstructionOptions = {
  ...EDITOR_OPTIONS,
  readOnly: true,
  domReadOnly: true,
  renderLineHighlight: 'line',
  cursorStyle: 'line-thin',
  padding: { top: 10, bottom: 12 },
  folding: true,
  showFoldingControls: 'mouseover',
  wordBasedSuggestions: 'off',
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  acceptSuggestionOnEnter: 'off',
  tabCompletion: 'off',
  occurrencesHighlight: 'off',
  selectionHighlight: false,
};

/* O @monaco-editor/react cria o editor dentro de um wrapper cujo tamanho inicial
   pode ser 5×5 antes do flex/grid assentar; nesse caso o `automaticLayout` não
   recebe um resize e o editor fica invisível. Reforça o layout no mount e observa
   o container para acompanhar a troca de abas, temas e redimensionamento. */
export function installEditorLayout(editorInstance: editor.IStandaloneCodeEditor): () => void {
  let disposed = false;

  const layout = () => {
    if (disposed) return;
    if (!editorInstance.getDomNode()) return;
    editorInstance.layout();
    /* Sem o redraw explícito o editor fica com o tamanho certo, mas a camada de
       texto permanece vazia após sair do tamanho inicial de 5×5. */
    editorInstance.render(true);
  };

  layout();
  /* `requestAnimationFrame` pode ficar pausado quando a janela Electron está
     atrás de outra; timers garantem o relayout depois que o flex/grid assenta. */
  const timers = [window.setTimeout(layout, 0), window.setTimeout(layout, 120)];
  const target = editorInstance.getDomNode()?.parentElement ?? null;
  const observer = target ? new ResizeObserver(layout) : null;
  if (target && observer) observer.observe(target);
  window.addEventListener('resize', layout);

  return () => {
    disposed = true;
    timers.forEach(clearTimeout);
    observer?.disconnect();
    window.removeEventListener('resize', layout);
  };
}

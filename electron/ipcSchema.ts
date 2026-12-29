/* Schemas runtime dos payloads IPC (M18).
 *
 * O contrato TypeScript (`src/types/octobaseApi.ts`) protege o renderer em tempo
 * de compilação, mas não o processo principal: qualquer objeto atravessa o
 * `ipcRenderer.invoke`. Esta tabela declara, para cada canal, a forma esperada
 * dos argumentos e é aplicada por `handleIpc` antes do handler. A validação é
 * estrutural (tipos, campos obrigatórios, limites e enums); regras de negócio
 * continuam nos handlers, que devolvem `{ ok:false, code, message }`.
 *
 * A validação é uma decisão local de robustez, registrada em docs/GUIDELINES.md. */

export type IpcSchemaNode = {
  kind: 'string' | 'number' | 'boolean' | 'enum' | 'array' | 'object' | 'any' | 'oneOf';
  optional?: boolean;
  nullable?: boolean;
  nonBlank?: boolean;
  minLength?: number;
  /** Limite em bytes UTF-8 (não em unidades UTF-16). */
  maxBytes?: number;
  min?: number;
  max?: number;
  integer?: boolean;
  values?: readonly (string | number | boolean | null)[];
  items?: IpcSchemaNode;
  fields?: Record<string, IpcSchemaNode>;
  options?: readonly IpcSchemaNode[];
};

export type IpcChannelSchema = {
  /** Argumentos posicionais do `ipcRenderer.invoke`, na ordem do preload. */
  args: readonly IpcSchemaNode[];
};

export class IpcSchemaError extends Error {
  readonly code = 'E_IPC_SCHEMA';

  constructor(
    readonly channel: string,
    readonly path: string,
    message: string,
  ) {
    super(`IPC ${channel}: ${path}: ${message}`);
    this.name = 'IpcSchemaError';
  }
}

const MAX_SQL_BYTES = 20 * 1024 * 1024;
const MAX_PASSWORD_BYTES = 4096;
const MAX_PATH_BYTES = 32 * 1024;
const MAX_NAME_BYTES = 512;
const MAX_TYPE_BYTES = 128;
const MAX_ID_BYTES = 256;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_ROWS = 1_000_000;
const MAX_COLUMNS = 10_000;
const MAX_ARRAY = 100_000;
const MAX_BREAKPOINTS = 10_000;
const MAX_DEPTH = 32;

const str = (maxBytes = MAX_NAME_BYTES, minLength = 0): IpcSchemaNode => ({
  kind: 'string',
  maxBytes,
  minLength,
});
const id = (): IpcSchemaNode => ({ kind: 'string', maxBytes: MAX_ID_BYTES, minLength: 1, nonBlank: true });
const path = (): IpcSchemaNode => ({
  kind: 'string',
  maxBytes: MAX_PATH_BYTES,
  minLength: 1,
  nonBlank: true,
});
const text = (maxBytes = MAX_SQL_BYTES): IpcSchemaNode => ({ kind: 'string', maxBytes });
const int = (min = 0, max = Number.MAX_SAFE_INTEGER): IpcSchemaNode => ({
  kind: 'number',
  integer: true,
  min,
  max,
});
const bool = (): IpcSchemaNode => ({ kind: 'boolean' });
const any = (): IpcSchemaNode => ({ kind: 'any' });
const nullable = (node: IpcSchemaNode): IpcSchemaNode => ({ ...node, nullable: true });
const opt = (node: IpcSchemaNode): IpcSchemaNode => ({ ...node, optional: true });
const oneOf = (...options: IpcSchemaNode[]): IpcSchemaNode => ({ kind: 'oneOf', options });
const enumOf = (...values: readonly (string | number | boolean | null)[]): IpcSchemaNode => ({
  kind: 'enum',
  values,
});
const arr = (items?: IpcSchemaNode, max = MAX_ARRAY): IpcSchemaNode => ({
  kind: 'array',
  items,
  max,
});
const obj = (fields: Record<string, IpcSchemaNode> = {}): IpcSchemaNode => ({
  kind: 'object',
  fields,
});
const record = (): IpcSchemaNode => obj();

const sessionId = () => id();
const connectionId = () => id();
const debugId = () => id();
const owner = () => str(MAX_NAME_BYTES);
const name = () => str(MAX_NAME_BYTES);
const objectType = () => str(MAX_TYPE_BYTES);
const password = () => str(MAX_PASSWORD_BYTES);
const sql = () => text(MAX_SQL_BYTES);

const connParams = obj({
  user: str(MAX_NAME_BYTES),
  password: password(),
  connectString: str(MAX_PATH_BYTES),
  privilege: opt(int(0, 3)),
});

const forceOpts = obj({ force: opt(bool()) });

const resultPage = obj({
  sessionId: sessionId(),
  cursorId: id(),
  pageSize: opt(int(1, 100_000)),
});

const exportFormat = enumOf('csv', 'json', 'xml', 'html');

const exportRequest = obj({
  format: exportFormat,
  columns: arr(str(MAX_TEXT_BYTES), MAX_COLUMNS),
  rows: arr(record(), MAX_ROWS),
  includeHeader: opt(bool()),
  token: opt(id()),
  sessionId: opt(sessionId()),
  cursorId: opt(id()),
});

const lobRead = obj({
  sessionId: opt(sessionId()),
  token: opt(id()),
  maxChars: opt(int(0, 100_000_000)),
});

const lobSave = obj({
  sessionId: opt(sessionId()),
  token: opt(id()),
  editId: opt(id()),
  rowId: opt(str(MAX_TEXT_BYTES)),
  column: opt(str(MAX_NAME_BYTES)),
  row: opt(int(0, Number.MAX_SAFE_INTEGER)),
});

const postCell = obj({
  sessionId: sessionId(),
  editId: id(),
  rowId: str(MAX_TEXT_BYTES),
  column: str(MAX_NAME_BYTES),
  value: nullable(
    oneOf(str(MAX_SQL_BYTES), obj({ fileToken: str(MAX_PATH_BYTES) })),
  ),
});

const pickBlobFile = obj({
  sessionId: sessionId(),
  column: opt(str(MAX_NAME_BYTES)),
});

const objectAction = obj({
  connectionId: connectionId(),
  owner: owner(),
  name: name(),
  type: objectType(),
  password: opt(password()),
  cascade: opt(enumOf('constraints', 'force')),
});

const jobAction = obj({
  connectionId: connectionId(),
  owner: owner(),
  name: name(),
  kind: enumOf('scheduler', 'legacy'),
  action: enumOf('enable', 'disable', 'run'),
  password: opt(password()),
});

const invalidCompileAll = obj({
  sessionId: sessionId(),
  password: opt(password()),
});

const invalidCompileOne = obj({
  sessionId: sessionId(),
  name: name(),
  type: objectType(),
  password: opt(password()),
});

const compileRequest = obj({
  owner: owner(),
  name: name(),
  type: objectType(),
  source: sql(),
  forDebug: opt(bool()),
});

const debugTargetValue = obj({
  name: str(MAX_NAME_BYTES),
  dataType: str(MAX_NAME_BYTES),
  mode: opt(str(64)),
  value: opt(nullable(any())),
  hasValue: opt(bool()),
});

const programRef = obj({
  namespace: int(0, 2_147_483_647),
  name: name(),
  owner: owner(),
  dblink: opt(nullable(str(MAX_NAME_BYTES))),
});

const breakpointSpec = obj({
  namespace: int(0, 2_147_483_647),
  name: name(),
  owner: owner(),
  dblink: opt(nullable(str(MAX_NAME_BYTES))),
  line: int(0, 2_147_483_647),
});

const debugStart = obj({
  tabId: id(),
  connectionId: connectionId(),
  password: opt(password()),
  owner: owner(),
  name: name(),
  type: objectType(),
  subprogram: opt(nullable(str(MAX_NAME_BYTES))),
  returnType: opt(nullable(str(MAX_NAME_BYTES))),
  values: opt(arr(debugTargetValue, MAX_BREAKPOINTS)),
  breakpoints: opt(arr(breakpointSpec, MAX_BREAKPOINTS)),
  oerBreakpoints: opt(arr(int(0, 2_147_483_647), MAX_BREAKPOINTS)),
  targetSql: opt(sql()),
  targetBinds: opt(record()),
});

const debugContinue = obj({
  debugId: debugId(),
  breakOnException: opt(bool()),
  skipExternal: opt(bool()),
});

const debugStop = obj({
  debugId: debugId(),
  confirmTx: opt(bool()),
});

const debugVariables = obj({
  debugId: debugId(),
  names: opt(arr(str(MAX_NAME_BYTES), MAX_ARRAY)),
  frame: opt(int(0, 2_147_483_647)),
});

const debugBacktrace = obj({ debugId: debugId() });

const debugSourceUnit = obj({
  debugId: debugId(),
  owner: owner(),
  name: name(),
  namespace: opt(nullable(int(0, 2_147_483_647))),
  line: opt(nullable(int(0, 2_147_483_647))),
});

const debugBreakpoints = obj({
  debugId: debugId(),
  op: enumOf('set', 'delete', 'enable', 'disable'),
  program: programRef,
  line: opt(int(0, 2_147_483_647)),
  breakpoint: opt(int(0, 2_147_483_647)),
});

const debugOerBreakpoints = obj({
  debugId: debugId(),
  op: enumOf('add', 'remove', 'list'),
  oer: opt(int(0, 2_147_483_647)),
});

const debugCompile = obj({
  connectionId: connectionId(),
  password: opt(password()),
  sessionId: opt(sessionId()),
  owner: owner(),
  name: name(),
  type: objectType(),
});

const debugPreflight = obj({
  connectionId: connectionId(),
  password: opt(password()),
  sessionId: opt(sessionId()),
  owner: owner(),
  name: name(),
  type: objectType(),
});

const debugParams = obj({
  connectionId: connectionId(),
  password: opt(password()),
  sessionId: opt(sessionId()),
  owner: owner(),
  name: name(),
  type: objectType(),
  subprogram: opt(nullable(str(MAX_NAME_BYTES))),
  overload: opt(nullable(str(MAX_NAME_BYTES))),
});

const connectionRole = enumOf('sql', 'program', 'diagram', 'command');
const connectionType = enumOf('serviceName', 'tns');
const privilege = enumOf('normal', 'sysdba', 'sysoper');
const color = enumOf(
  'amethyst',
  'blue',
  'cyan',
  'esmeralda',
  'ambar',
  'laranja',
  'rosa',
  'vermelho',
  'none',
);

const saveDraft = obj({
  id: opt(id()),
  name: name(),
  user: name(),
  connectionType: opt(connectionType),
  host: opt(str(MAX_NAME_BYTES)),
  port: opt(oneOf(int(0, 65_535), str(16))),
  serviceName: opt(str(MAX_NAME_BYTES)),
  tnsAlias: opt(str(MAX_NAME_BYTES)),
  tnsAdmin: opt(nullable(str(MAX_PATH_BYTES))),
  connectString: opt(str(MAX_PATH_BYTES)),
  privilege: opt(privilege),
  color: opt(color),
  savePassword: opt(bool()),
  password: opt(password()),
  folderId: opt(nullable(id())),
});

const connectionOpen = obj({
  id: connectionId(),
  password: opt(password()),
  role: opt(connectionRole),
});

const connectionTest = obj({
  id: opt(connectionId()),
  draft: opt(saveDraft),
});

const layout = obj({
  folders: opt(
    arr(
      obj({
        id: id(),
        order: opt(int(0, Number.MAX_SAFE_INTEGER)),
        collapsed: opt(bool()),
      }),
      MAX_ARRAY,
    ),
  ),
  connections: opt(
    arr(
      obj({
        id: id(),
        folderId: opt(nullable(id())),
        order: opt(int(0, Number.MAX_SAFE_INTEGER)),
      }),
      MAX_ARRAY,
    ),
  ),
});

const folderPatch = obj({
  id: opt(id()),
  name: opt(name()),
  order: opt(int(0, Number.MAX_SAFE_INTEGER)),
  collapsed: opt(bool()),
});

const saveSql = obj({
  path: opt(nullable(path())),
  text: text(MAX_SQL_BYTES),
  suggestedName: opt(str(MAX_NAME_BYTES)),
});

const statSql = obj({ path: path() });

const callTarget = obj({
  owner: opt(owner()),
  packageName: opt(nullable(str(MAX_NAME_BYTES))),
  name: opt(name()),
  kind: opt(str(64)),
});

const objectList = oneOf(str(MAX_TYPE_BYTES), obj({ type: opt(str(MAX_TYPE_BYTES)), name: opt(str(MAX_NAME_BYTES)), limit: opt(int(1, 100_000)) }));

const objectsBatch = obj({
  types: arr(str(MAX_TYPE_BYTES), MAX_COLUMNS),
  name: opt(str(MAX_NAME_BYTES)),
  limit: opt(int(1, 100_000)),
});

/** Canais registrados em `electron/main.ts`; o teste garante a cobertura 1:1. */
export const IPC_SCHEMAS: Record<string, IpcChannelSchema> = {
  'oracle:clientStatus': { args: [] },
  'oracle:clientFailureDialog': { args: [] },
  'oracle:connect': { args: [connParams] },
  'oracle:break': { args: [sessionId()] },
  'oracle:disconnect': { args: [sessionId(), opt(forceOpts)] },
  'oracle:execute': { args: [sessionId(), sql(), opt(record()), opt(record())] },
  'oracle:executeScript': {
    args: [sessionId(), sql(), opt(obj({ binds: opt(record()) }))],
  },
  'oracle:explainPlan': {
    args: [obj({ sessionId: sessionId(), statement: sql() })],
  },
  'oracle:resultPage': { args: [resultPage] },
  'results:pickExportPath': { args: [obj({ format: exportFormat })] },
  'results:exportFile': { args: [exportRequest] },
  'results:cancelExport': { args: [obj({ token: id() })] },
  'results:postCell': { args: [postCell] },
  'results:pickBlobFile': { args: [pickBlobFile] },
  'results:lobEditText': { args: [lobRead] },
  'results:lobRead': { args: [lobRead] },
  'results:lobPreview': {
    args: [
      obj({
        sessionId: opt(sessionId()),
        token: opt(id()),
        maxBytes: opt(int(0, 100_000_000)),
      }),
    ],
  },
  'results:lobSave': { args: [lobSave] },
  'oracle:tableDetails': { args: [sessionId(), owner(), name()] },
  'oracle:schemaDiagram': { args: [sessionId()] },
  'oracle:objectDetails': { args: [sessionId(), owner(), name(), objectType()] },
  'oracle:objectSection': {
    args: [sessionId(), owner(), name(), objectType(), str(64)],
  },
  'oracle:commit': { args: [sessionId()] },
  'oracle:rollback': { args: [sessionId()] },
  'sessions:list': { args: [obj({ sessionId: sessionId() })] },
  'sessions:kill': {
    args: [obj({ sessionId: sessionId(), sid: int(1), serial: int(1) })],
  },
  'invalid-objects:list': { args: [obj({ sessionId: sessionId() })] },
  'invalid-objects:compileAll': { args: [invalidCompileAll] },
  'invalid-objects:compile': { args: [invalidCompileOne] },
  'oracle:objects': { args: [sessionId(), opt(objectList)] },
  'oracle:objectCounts': {
    args: [
      sessionId(),
      opt(obj({ type: opt(str(MAX_TYPE_BYTES)), name: opt(str(MAX_NAME_BYTES)) })),
    ],
  },
  'oracle:objectsBatch': { args: [sessionId(), opt(objectsBatch)] },
  'oracle:objectsInvalidate': { args: [nullable(connectionId())] },
  'oracle:completionObjects': { args: [sessionId()] },
  'oracle:completionColumns': { args: [sessionId(), owner(), name()] },
  'oracle:completionPackageMembers': { args: [sessionId(), owner(), name()] },
  'oracle:source': { args: [sessionId(), owner(), name(), objectType()] },
  'oracle:errors': { args: [sessionId(), owner(), name(), opt(objectType())] },
  'oracle:compile': { args: [sessionId(), compileRequest] },
  'oracle:objectDrop': { args: [objectAction] },
  'oracle:objectCompile': { args: [objectAction] },
  'oracle:jobAction': { args: [jobAction] },
  'oracle:viewSections': { args: [sessionId(), owner(), name()] },
  'oracle:viewJoinGraph': { args: [sessionId(), owner(), name()] },
  'oracle:callGraph': { args: [sessionId(), owner(), name(), objectType()] },
  'oracle:callExpand': { args: [sessionId(), callTarget] },
  'files:openSql': { args: [] },
  'files:statSql': { args: [statSql] },
  'files:watchSql': { args: [obj({ path: nullable(path()) })] },
  'files:saveSql': { args: [saveSql] },
  'connections:list': { args: [] },
  'connections:save': { args: [saveDraft] },
  'connections:duplicate': { args: [connectionId()] },
  'connections:delete': { args: [connectionId(), opt(forceOpts)] },
  'connections:closeSessions': { args: [connectionId(), opt(forceOpts)] },
  'connections:layout': { args: [layout] },
  'folders:save': { args: [folderPatch] },
  'folders:delete': { args: [id()] },
  'connections:exportFile': { args: [] },
  'connections:importFile': { args: [] },
  'connections:open': { args: [connectionOpen] },
  'connections:test': { args: [connectionTest] },
  'connections:tnsAliases': { args: [opt(obj({ tnsAdmin: opt(str(MAX_PATH_BYTES)) }))] },
  'connections:pickTnsAdmin': { args: [opt(obj({ current: opt(str(MAX_PATH_BYTES)) }))] },
  'debug:preflight': { args: [debugPreflight] },
  'debug:params': { args: [debugParams] },
  'debug:start': { args: [debugStart] },
  'debug:continue': { args: [debugContinue] },
  'debug:stepOver': { args: [debugContinue] },
  'debug:stepInto': { args: [debugContinue] },
  'debug:stepOut': { args: [debugContinue] },
  'debug:stop': { args: [debugStop] },
  'debug:end': { args: [debugStop] },
  'debug:abort': { args: [debugStop] },
  'debug:variables': { args: [debugVariables] },
  'debug:backtrace': { args: [debugBacktrace] },
  'debug:sourceUnit': { args: [debugSourceUnit] },
  'debug:breakpoints': { args: [debugBreakpoints] },
  'debug:oerBreakpoints': { args: [debugOerBreakpoints] },
  'debug:compileDependencies': {
    args: [obj({ sessionId: sessionId(), owner: owner(), name: name(), type: objectType() })],
  },
  'debug:compileForDebug': { args: [debugCompile] },
};

/** Falha cedo no registro do handler: um canal novo sem schema não sobe. */
export function assertIpcChannel(channel: string): void {
  if (!Object.prototype.hasOwnProperty.call(IPC_SCHEMAS, channel)) {
    throw new Error(`IPC ${channel}: canal sem schema runtime (M18).`);
  }
}

function fail(channel: string, path: string, message: string): never {
  throw new IpcSchemaError(channel, path, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateNode(
  channel: string,
  path: string,
  value: unknown,
  schema: IpcSchemaNode,
  ancestors: Set<object>,
  depth: number,
): void {
  if (value === undefined) {
    if (schema.optional) return;
    fail(channel, path, 'argumento obrigatório ausente');
  }
  if (value === null) {
    if (schema.nullable) return;
    fail(channel, path, 'não aceita null');
  }
  if (depth > MAX_DEPTH) {
    fail(channel, path, `payload excede a profundidade máxima de ${MAX_DEPTH}`);
  }

  switch (schema.kind) {
    case 'string': {
      if (typeof value !== 'string') fail(channel, path, 'esperado texto');
      if (schema.nonBlank && !value.trim()) fail(channel, path, 'texto vazio');
      if (value.length < (schema.minLength ?? 0)) {
        fail(channel, path, `texto menor que ${schema.minLength} caractere(s)`);
      }
      if (schema.maxBytes != null && Buffer.byteLength(value, 'utf8') > schema.maxBytes) {
        fail(channel, path, `texto excede ${schema.maxBytes} byte(s)`);
      }
      return;
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail(channel, path, 'esperado número finito');
      }
      if (schema.integer && !Number.isSafeInteger(value)) {
        fail(channel, path, 'esperado inteiro');
      }
      if (schema.min != null && value < schema.min) {
        fail(channel, path, `número menor que ${schema.min}`);
      }
      if (schema.max != null && value > schema.max) {
        fail(channel, path, `número maior que ${schema.max}`);
      }
      return;
    }
    case 'boolean': {
      if (typeof value !== 'boolean') fail(channel, path, 'esperado booleano');
      return;
    }
    case 'enum': {
      if (!schema.values?.includes(value as any)) {
        fail(channel, path, 'valor fora do enum permitido');
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) fail(channel, path, 'esperado array');
      if (schema.max != null && value.length > schema.max) {
        fail(channel, path, `array excede ${schema.max} item(ns)`);
      }
      if (schema.items) {
        value.forEach((item, index) =>
          validateNode(channel, `${path}[${index}]`, item, schema.items!, ancestors, depth + 1),
        );
      }
      return;
    }
    case 'object': {
      if (!isPlainObject(value)) fail(channel, path, 'esperado objeto');
      if (ancestors.has(value)) fail(channel, path, 'payload circular');
      ancestors.add(value);
      try {
        for (const [key, field] of Object.entries(schema.fields ?? {})) {
          validateNode(channel, `${path}.${key}`, value[key], field, ancestors, depth + 1);
        }
      } finally {
        ancestors.delete(value);
      }
      return;
    }
    case 'oneOf': {
      const options = schema.options ?? [];
      const matched = options.some(option => {
        try {
          validateNode(channel, path, value, option, ancestors, depth);
          return true;
        } catch {
          return false;
        }
      });
      if (!matched) fail(channel, path, 'não corresponde a nenhuma forma aceita');
      return;
    }
    case 'any': {
      const type = typeof value;
      if (type === 'function' || type === 'symbol' || type === 'bigint') {
        fail(channel, path, 'tipo não serializável');
      }
      return;
    }
  }
}

/** Valida os argumentos de um invoke; lança `IpcSchemaError` sem ecoar valores. */
export function validateIpcArgs(channel: string, args: readonly unknown[]): void {
  const schema = IPC_SCHEMAS[channel];
  if (!schema) fail(channel, 'args', 'canal sem schema runtime');
  if (args.length > schema.args.length) {
    fail(channel, `args[${schema.args.length}]`, 'argumento não previsto');
  }
  schema.args.forEach((arg, index) => {
    validateNode(channel, `args[${index}]`, args[index], arg, new Set<object>(), 0);
  });
}

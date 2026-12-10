/* Checagens puras do smoke thick (PRD-005), separadas do acesso ao banco para
 * serem testáveis. Nenhuma delas toca rede nem driver.
 */

/** `NLS_LANG` não deve estar definido: o node-oracledb thick usa AL32UTF8. */
export function checkNlsLang(env, { failWhenSet = true } = {}) {
  const value = String(env?.NLS_LANG ?? '').trim();
  return {
    set: value !== '',
    value: value || null,
    failure: failWhenSet && value !== ''
      ? `NLS_LANG está definido (${value}); o smoke exige NLS_LANG não definido`
      : null,
  };
}

/**
 * Charset observado. `NLS_SESSION_PARAMETERS` nem sempre traz `NLS_CHARACTERSET`
 * (é parâmetro de banco), por isso o smoke consulta as duas vistas e registra o
 * que encontrou. O `unicodeRoundTrip` é a evidência real do charset AL32UTF8 do
 * cliente.
 */
export function checkCharset({ sessionRows = [], databaseRows = [], unicodeRoundTrip, expectAl32Utf8 = false }) {
  const toMap = rows => Object.fromEntries((rows ?? []).map(r => [String(r.PARAMETER ?? r.parameter), String(r.VALUE ?? r.value)]));
  const session = toMap(sessionRows);
  const database = toMap(databaseRows);
  const failures = [];

  if (!unicodeRoundTrip) {
    failures.push('string Unicode (ação € 日本) não voltou idêntica — charset do cliente não é AL32UTF8');
  }

  const dbCharset = database.NLS_CHARACTERSET ?? session.NLS_CHARACTERSET ?? null;
  const dbNCharset = database.NLS_NCHAR_CHARACTERSET ?? session.NLS_NCHAR_CHARACTERSET ?? null;

  if (expectAl32Utf8) {
    if (!dbCharset) failures.push('QC_SMOKE_EXPECT_AL32UTF8=1 mas nenhum NLS_CHARACTERSET foi observado');
    else if (dbCharset.toUpperCase() !== 'AL32UTF8') failures.push(`NLS_CHARACTERSET do banco é ${dbCharset}, não AL32UTF8`);
    /* NLS_NCHAR_CHARACTERSET é AL16UTF16 por desenho (charset nacional da Oracle)
       e UTF8 em bancos muito antigos — não é o charset do cliente, então não
       pode ser tratado como falha do thick. */
    if (dbNCharset && !/^AL16UTF16|UTF8$/.test(dbNCharset.toUpperCase())) {
      failures.push(`NLS_NCHAR_CHARACTERSET inesperado: ${dbNCharset}`);
    }
  }

  return {
    session,
    database,
    observedCharset: dbCharset,
    observedNCharset: dbNCharset,
    unicodeRoundTrip: Boolean(unicodeRoundTrip),
    failures,
  };
}

/** Banner de versão com a expectativa 11g: indisponível é falha, não pulo.
 *  O banner real é "Oracle Database 11g Enterprise Edition Release 11.2.0.4.0",
 *  então a família 11 se reconhece pelo prefixo, não por "11.". */
const IS_11G = /^Oracle Database 11/i;

export function checkVersionBanner({ banner, bannerError, expect11g = false }) {
  const matches = banner ? IS_11G.test(banner) : null;
  if (!expect11g) return { failures: [], matches };
  if (bannerError) {
    return { failures: [`QC_SMOKE_EXPECT_11G=1 mas v$version não pôde ser lido: ${bannerError}`], matches: null };
  }
  if (!banner) return { failures: ['QC_SMOKE_EXPECT_11G=1 mas nenhum banner foi retornado'], matches: null };
  return {
    failures: matches ? [] : [`banner não é Oracle Database 11.x: ${banner}`],
    matches,
  };
}

/** Expectativa de NNE: quando pedida, a ausência de evidência é falha. */
export function checkNne({ banners = [], error, expectNne = false }) {
  const list = (banners ?? []).map(String);
  const result = {
    banners: list,
    encryption: list.some(b => /encryption/i.test(b)),
    integrity: list.some(b => /integrity|checksum/i.test(b)),
    failures: [],
  };
  if (expectNne) {
    if (error) result.failures.push(`QC_SMOKE_EXPECT_NNE=1 mas v$session_connect_info falhou: ${error}`);
    else if (!result.encryption) result.failures.push('nenhuma linha de encryption em NETWORK_SERVICE_BANNER');
    else if (!result.integrity) result.failures.push('nenhuma linha de integrity/checksum em NETWORK_SERVICE_BANNER');
  }
  return result;
}

/** Expectativa de descriptor resolvido para alias TNS por conexão. */
export function checkTnsResolution({ tnsAdmin, alias, descriptor, expectAlias = false }) {
  const failures = [];
  if (expectAlias) {
    if (!tnsAdmin) failures.push('QC_SMOKE_EXPECT_TNS=1 mas QC_SMOKE_TNS_ADMIN não foi definido');
    if (!alias) failures.push('QC_SMOKE_EXPECT_TNS=1 mas nenhum alias foi informado');
    if (!descriptor) failures.push(`alias ${alias} não resolveu para descriptor em ${tnsAdmin}`);
  }
  return { resolved: Boolean(descriptor), failures };
}

/**
 * Resumo final. `assertions` é a lista de falhas acumuladas; `ok` só é true sem
 * falhas e com `thin === false`.
 */
export function finalize({ thin, assertions = [], skipped = null }) {
  const failures = [...assertions];
  if (!skipped && thin !== false) failures.push('oracledb.thin não é false');
  return { ok: failures.length === 0 && (skipped ? true : thin === false), failures };
}

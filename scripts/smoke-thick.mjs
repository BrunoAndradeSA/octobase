#!/usr/bin/env node
/*
 * Smoke do thick global (PRD-005).
 *
 * Sempre valida o cliente e `oracledb.thin === false`. Com as variáveis de
 * banco preenchidas, conecta e coleta evidências de NNE, charset/Unicode e
 * listagem TNS. Sem elas, imprime um JSON de "skipped" e sai 0 (use
 * `--require-db` para exigir o banco).
 *
 * Variáveis:
 *   QC_SMOKE_USER, QC_SMOKE_PASSWORD, QC_SMOKE_CONNECT_STRING
 *   QC_SMOKE_TNS_ADMIN, QC_SMOKE_TNS_ALIAS (opcionais)
 *   OCTOBASE_CLIENT_LIB_DIR (override do client)
 *   QC_SMOKE_EXPECT_11G=1        banner precisa ser Oracle Database 11.x
 *   QC_SMOKE_EXPECT_AL32UTF8=1   NLS_CHARACTERSET do banco precisa ser AL32UTF8
 *   QC_SMOKE_EXPECT_NNE=1        NETWORK_SERVICE_BANNER precisa mostrar cripto+checksum
 *   QC_SMOKE_EXPECT_TNS=1        alias com pasta por conexão precisa resolver
 *
 * `NLS_LANG` é removido do ambiente (inclusive do filho re-executado): o
 * node-oracledb thick usa AL32UTF8 e a aceitação exige a variável não definida.
 *
 * Uso:
 *   npm run smoke:thick
 *   QC_SMOKE_USER=scott QC_SMOKE_PASSWORD=tiger \
 *     QC_SMOKE_CONNECT_STRING=db1:1521/orcl npm run smoke:thick -- --require-db
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const { initThickClient, planLinuxReexec, resolveClientDir } = require('../dist-electron/oracleClient.js');
const { prepareOracleConfigDir } = require('../dist-electron/oracleConfig.js');
const { parseTnsnames, readTnsnamesFile, resolveTnsAlias } = require('../dist-electron/tnsnames.js');
const {
  checkCharset,
  checkNlsLang,
  checkNne,
  checkTnsResolution,
  checkVersionBanner,
  finalize,
} = require('./lib/smoke-checks.mjs');

const requireDb = process.argv.includes('--require-db');
const expect = name => String(process.env[name] ?? '').trim() === '1';
const summary = {
  ok: false,
  thick: false,
  thin: null,
  clientVersion: null,
  libDir: null,
  platform: `${process.platform}-${process.arch}`,
};

function emit() {
  console.log(JSON.stringify(summary, null, 2));
}

function failEarly(extra = {}) {
  Object.assign(summary, extra);
  emit();
  process.exit(1);
}

const resolved = resolveClientDir({
  isPackaged: false,
  resourcesPath: '',
  appPath: repoRoot,
  platform: process.platform,
  arch: process.arch,
  env: process.env,
});
summary.libDir = resolved.libDir;

/* Ambiente sem NLS_LANG para este processo e para o filho re-executado. */
if (process.env.NLS_LANG) {
  summary.nlsLangCleared = { original: process.env.NLS_LANG, action: 'removido do ambiente' };
  delete process.env.NLS_LANG;
}

/* Mesmo plano do app (Linux exige o libDir primeiro no LD_LIBRARY_PATH antes de
   o loader rodar); o smoke usa o próprio marcador e nunca re-executa em loop. */
const plan = planLinuxReexec({
  platform: process.platform,
  env: process.env,
  libDir: resolved.libDir,
  isPackaged: false,
  execPath: process.execPath,
  marker: 'QC_SMOKE_REEXEC',
});
if (plan.reexec) {
  const child = spawnSync(plan.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: 'inherit',
    env: { ...plan.env, NLS_LANG: undefined },
  });
  process.exit(child.status ?? 1);
}

const config = prepareOracleConfigDir({
  userDataPath: path.join(repoRoot, '.tmp', 'smoke-userdata'),
  env: process.env,
});
if (config.reason) summary.configWarning = config.reason;
summary.configDir = config.configDir ?? null;

const oracledb = require('oracledb');
const init = initThickClient(oracledb, resolved.libDir, config.configDir);
if (!init.ok) {
  failEarly({ error: { code: init.code, message: init.message, missing: init.missing } });
}
summary.thick = true;
summary.thin = oracledb.thin;
summary.clientVersion = init.version;

if (oracledb.thin !== false) {
  failEarly({ error: { code: 'E_ORACLE_CLIENT_NOT_THICK', message: 'oracledb.thin !== false' } });
}

const user = String(process.env.QC_SMOKE_USER ?? '').trim();
const password = String(process.env.QC_SMOKE_PASSWORD ?? '');
let connectString = String(process.env.QC_SMOKE_CONNECT_STRING ?? '').trim();
const tnsAdmin = String(process.env.QC_SMOKE_TNS_ADMIN ?? '').trim();
const tnsAlias = String(process.env.QC_SMOKE_TNS_ALIAS ?? '').trim();

if (!user || !password || !connectString) {
  summary.skipped = 'defina QC_SMOKE_USER, QC_SMOKE_PASSWORD e QC_SMOKE_CONNECT_STRING para o teste com banco';
  const result = finalize({ thin: oracledb.thin, assertions: [], skipped: summary.skipped });
  summary.ok = requireDb ? false : result.ok;
  emit();
  process.exit(summary.ok ? 0 : 1);
}

const assertions = [];
let conn = null;
try {
  if (tnsAdmin) {
    summary.tns = { dir: tnsAdmin, alias: tnsAlias || null, aliases: null, descriptor: null };
    try {
      summary.tns.aliases = await oracledb.getNetworkServiceNames(tnsAdmin);
      summary.tns.listingSource = 'client';
    } catch (error) {
      const content = readTnsnamesFile(tnsAdmin);
      summary.tns.aliases = content ? [...parseTnsnames(content).keys()] : null;
      summary.tns.listingSource = 'parser';
      summary.tns.listingError = error?.message ?? String(error);
    }
    const aliasToCheck = tnsAlias || (connectString.startsWith('(') ? '' : connectString);
    if (aliasToCheck) {
      const descriptor = resolveTnsAlias(readTnsnamesFile(tnsAdmin) ?? '', aliasToCheck);
      summary.tns.descriptor = descriptor ? descriptor.slice(0, 120) : null;
      if (descriptor) connectString = descriptor;
      const tnsCheck = checkTnsResolution({
        tnsAdmin,
        alias: aliasToCheck,
        descriptor,
        expectAlias: expect('QC_SMOKE_EXPECT_TNS'),
      });
      summary.tns.resolved = tnsCheck.resolved;
      assertions.push(...tnsCheck.failures);
    } else if (expect('QC_SMOKE_EXPECT_TNS')) {
      assertions.push('QC_SMOKE_EXPECT_TNS=1 mas o connect string já é um descriptor/EZ Connect');
    }
  }

  conn = await oracledb.getConnection({ user, password, connectString });
  const dual = await conn.execute(
    `select 1 as n, 'ação € 日本' as txt,
            sys_context('USERENV','DB_NAME') as db,
            sys_context('USERENV','SID') as sid
       from dual`,
    {},
    { outFormat: oracledb.OUT_FORMAT_OBJECT },
  );
  const row = dual.rows?.[0] ?? {};
  summary.connection = {
    db: String(row.DB ?? ''),
    sid: String(row.SID ?? ''),
    select1: Number(row.N ?? 0),
    unicodeOk: String(row.TXT ?? '') === 'ação € 日本',
    unicodeValue: String(row.TXT ?? ''),
  };

  let banner = null;
  let bannerError = null;
  try {
    const version = await conn.execute(
      `select banner from v$version where rownum = 1`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    banner = String(version.rows?.[0]?.BANNER ?? '') || null;
  } catch (error) {
    bannerError = error?.message ?? String(error);
  }
  summary.connection.banner = banner;
  if (bannerError) summary.connection.bannerError = bannerError;
  const versionCheck = checkVersionBanner({
    banner,
    bannerError,
    expect11g: expect('QC_SMOKE_EXPECT_11G'),
  });
  summary.connection.is11g = versionCheck.matches;
  assertions.push(...versionCheck.failures);

  /* Charset: NLS_SESSION_PARAMETERS nem sempre expõe NLS_CHARACTERSET (é
     parâmetro de banco), então consultamos as duas vistas e registramos o que
     existe. A evidência do charset do cliente é o round-trip Unicode. */
  let sessionRows = [];
  let databaseRows = [];
  const nlsErrors = [];
  try {
    const session = await conn.execute(
      `select parameter, value from nls_session_parameters`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    sessionRows = session.rows ?? [];
  } catch (error) {
    nlsErrors.push(`nls_session_parameters: ${error?.message ?? error}`);
  }
  try {
    const database = await conn.execute(
      `select parameter, value from nls_database_parameters
        where parameter in ('NLS_CHARACTERSET', 'NLS_NCHAR_CHARACTERSET')`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    databaseRows = database.rows ?? [];
  } catch (error) {
    nlsErrors.push(`nls_database_parameters: ${error?.message ?? error}`);
  }
  const charsetCheck = checkCharset({
    sessionRows,
    databaseRows,
    unicodeRoundTrip: summary.connection.unicodeOk,
    expectAl32Utf8: expect('QC_SMOKE_EXPECT_AL32UTF8'),
  });
  summary.nls = charsetCheck.session;
  summary.nlsDatabase = charsetCheck.database;
  summary.charset = {
    observed: charsetCheck.observedCharset,
    nchar: charsetCheck.observedNCharset,
    unicodeRoundTrip: charsetCheck.unicodeRoundTrip,
  };
  if (nlsErrors.length) summary.charsetError = nlsErrors;
  assertions.push(...charsetCheck.failures);

  const nlsLangCheck = checkNlsLang(process.env);
  summary.nlsLang = nlsLangCheck;
  assertions.push(...(nlsLangCheck.failure ? [nlsLangCheck.failure] : []));

  let nneBanners = [];
  let nneError = null;
  try {
    const nne = await conn.execute(
      `select network_service_banner
         from v$session_connect_info
        where sid = sys_context('USERENV','SID')`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    nneBanners = (nne.rows ?? []).map(r => String(r.NETWORK_SERVICE_BANNER ?? ''));
  } catch (error) {
    nneError = error?.message ?? String(error);
  }
  const nneCheck = checkNne({
    banners: nneBanners,
    error: nneError,
    expectNne: expect('QC_SMOKE_EXPECT_NNE'),
  });
  summary.nne = nneError ? { error: nneError, ...nneCheck } : nneCheck;
  assertions.push(...nneCheck.failures);

  if (summary.connection.select1 !== 1) assertions.push('SELECT 1 FROM dual não retornou 1');

  const result = finalize({ thin: oracledb.thin, assertions });
  summary.assertions = result.failures;
  summary.ok = result.ok;
} catch (error) {
  summary.ok = false;
  summary.error = { message: error?.message ?? String(error), code: error?.code ?? null };
} finally {
  if (conn) {
    try { await conn.close(); } catch { /* já caiu */ }
  }
  emit();
}

process.exit(summary.ok ? 0 : 1);

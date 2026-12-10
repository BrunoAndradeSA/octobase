/* ============================================================================
   Cria/atualiza a tabela QC_LOB_PREVIEW_TEST na conexão salva "Oracle Docker".

   Roda dentro do Electron porque a senha salva é cifrada com safeStorage.
   Uso:
     npm run seed:lob-demo
     npm run seed:lob-demo -- --connection "Oracle Cópia"
   ========================================================================== */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const libDir = path.join(root, 'vendor', 'instantclient', `${process.platform}-${process.arch}`);

/* LD_LIBRARY_PATH é lido pelo loader antes do primeiro require; mudar a env
   dentro do processo não basta. Reexecuta uma vez com a pasta do client. */
if (
  process.platform === 'linux' &&
  fs.existsSync(path.join(libDir, 'libclntsh.so')) &&
  !String(process.env.LD_LIBRARY_PATH || '').split(':').includes(libDir) &&
  process.env.OB_LOB_SEED_REEXEC !== '1'
) {
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
      OB_LOB_SEED_REEXEC: '1',
    },
  });
  process.exit(result.status ?? 1);
}

const { app, safeStorage } = require('electron');
const oracledb = require('oracledb');
const { splitScript } = require(path.join(root, 'dist-electron', 'sqlSplit.js'));

app.setName('octobase');
app.setPath('userData', path.join(app.getPath('appData'), 'octobase'));

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

function obfKey(userDataPath) {
  return crypto
    .createHash('sha256')
    .update(`octobase::v1::${os.hostname()}::${userDataPath}`)
    .digest();
}

function deobfuscate(payload, userDataPath) {
  const buf = Buffer.from(payload, 'base64');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const dec = crypto.createDecipheriv('aes-256-gcm', obfKey(userDataPath), iv);
  dec.setAuthTag(tag);
  return Buffer.concat([dec.update(data), dec.final()]).toString('utf8');
}

function openPassword(rec, userDataPath) {
  if (rec.passwordScheme === 'enc' && rec.passwordEnc) {
    return safeStorage.decryptString(Buffer.from(rec.passwordEnc, 'base64'));
  }
  if (rec.passwordScheme === 'obf' && rec.passwordObf) {
    return deobfuscate(rec.passwordObf, userDataPath);
  }
  return null;
}

function executableStatement(statement) {
  const trimmed = String(statement || '').trim();
  const code = trimmed
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  /* OCI não aceita o `;` final de SQL/DDL; blocos PL/SQL precisam do `end;`. */
  return /^(begin|declare)\b/i.test(code) ? trimmed : trimmed.replace(/[\s;]+$/, '');
}

function isCommentOnly(statement) {
  return !statement
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
}

async function main() {
  await app.whenReady();

  const userDataPath = app.getPath('userData');
  const storePath = path.join(userDataPath, 'connections.json');
  if (!fs.existsSync(storePath)) throw new Error(`connections.json não encontrado em ${storePath}`);
  const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const wanted = argValue('--connection') || 'Oracle Docker';
  const rec = (store.connections || []).find(item => item.name === wanted);
  if (!rec) {
    const names = (store.connections || []).map(item => item.name).join(', ');
    throw new Error(`Conexão "${wanted}" não encontrada. Salvas: ${names || '(nenhuma)'}`);
  }

  const password = openPassword(rec, userDataPath);
  if (!password) throw new Error(`Não foi possível abrir a senha salva da conexão "${rec.name}".`);

  if (!fs.existsSync(path.join(libDir, 'libclntsh.so'))) {
    throw new Error(`Instant Client não encontrado em ${libDir}. Rode npm run vendor:instantclient.`);
  }
  try {
    oracledb.initOracleClient({ libDir });
  } catch (err) {
    if (!/NJS-090/.test(String(err && err.message))) throw err;
  }

  const sqlFile = path.join(__dirname, 'seed-lob-preview-test.sql');
  const script = fs.readFileSync(sqlFile, 'utf8');
  const statements = splitScript(script).filter(statement => !isCommentOnly(statement));

  const conn = await oracledb.getConnection({
    user: rec.user,
    password,
    connectString: rec.connectString,
  });

  try {
    let executed = 0;
    for (const statement of statements) {
      await conn.execute(executableStatement(statement), {}, {
        outFormat: oracledb.OUT_FORMAT_OBJECT,
        autoCommit: false,
      });
      executed += 1;
      const firstLine = statement
        .split(/\r?\n/)
        .map(line => line.trim())
        .find(line => line && !line.startsWith('--')) || '(bloco)';
      console.log(`[lob-preview-seed] ${executed}/${statements.length} ${firstLine.slice(0, 90)}`);
    }
    await conn.commit();

    const sizes = await conn.execute(
      `select id, cenario, mime_esperado,
              dbms_lob.getlength(blob_data) as blob_len,
              dbms_lob.getlength(clob_data) as clob_len,
              dbms_lob.getlength(nclob_data) as nclob_len
         from qc_lob_preview_test
        order by id`,
      {},
      { outFormat: oracledb.OUT_FORMAT_OBJECT },
    );
    console.log(`[lob-preview-seed] QC_LOB_PREVIEW_TEST criada em ${rec.user}@${rec.connectString}`);
    for (const row of sizes.rows) {
      console.log(
        `[lob-preview-seed] #${row.ID} ${row.CENARIO} · BLOB=${row.BLOB_LEN ?? 'null'} CLOB=${row.CLOB_LEN ?? 'null'} NCLOB=${row.NCLOB_LEN ?? 'null'}`,
      );
    }
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* preserva o erro original */
    }
    throw err;
  } finally {
    try {
      await conn.close();
    } catch {
      /* conexão já encerrada */
    }
  }
}

main()
  .then(() => app.quit())
  .catch(err => {
    console.error('[lob-preview-seed] FALHOU:', err && err.message ? err.message : err);
    process.exitCode = 1;
    app.quit();
  });

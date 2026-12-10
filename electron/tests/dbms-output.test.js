/** Testes de ensureDbmsOutput/drainDbmsOutput (electron/dbms-output.ts) — plano Task 3.
 *  Complemento ao plano: enable/drenagem rodam contra sessão falsa (contrato
 *  OutputCapableSession) — sem banco real. Requer build:electron prévio.
 *  Rodar via: node electron/tests/dbms-output.test.js */
'use strict';
const assert = require('assert');

main();

async function main() {
const { ensureDbmsOutput, drainDbmsOutput, OUTPUT_LINE_CAP } = require('../../dist-electron/dbms-output.js');

assert.strictEqual(typeof ensureDbmsOutput, 'function');
assert.strictEqual(typeof drainDbmsOutput, 'function');
assert.strictEqual(OUTPUT_LINE_CAP, 1000);

const BIND_OUT = 3003; // oracledb.BIND_OUT — confere a direção dos binds abaixo

function fakeSession(model) {
  const calls = [];
  const idx = { n: 0 };
  model ??= () => ({});
  return {
    calls,
    dbmsOut: undefined,
    conn: {
      execute(sql, binds) {
        calls.push({ sql, binds });
        return model(idx.n++) ?? { outBinds: { ln: null, st: 1 } };
      },
    },
    checkBinds() {
      const b = this.calls[0].binds;
      assert.strictEqual(b.ln.dir, BIND_OUT, 'ln deve ser BIND_OUT');
      assert.strictEqual(b.st.dir, BIND_OUT, 'st deve ser BIND_OUT');
      assert.strictEqual(b.ln.maxSize, 32767, 'linha completa até 32767');
    },
  };
}

let passed = 0;

// 1) ensure: primeira chamada habilita; segunda não repete
{
  const s = fakeSession();
  await ensureDbmsOutput(s);
  await ensureDbmsOutput(s);
  assert.deepStrictEqual(s.calls.map(c => c.sql), ['BEGIN\n  dbms_output.enable(null);\nEND;'],
    'enable roda uma única vez por sessão');
  assert.strictEqual(s.dbmsOut, true);
  passed++;
  console.log('ok 1 — ensureDbmsOutput habilita uma única vez');
}

// 2) ensure: falha degrada (dbmsOut=false) sem lançar; retry não re-executa
{
  const s = fakeSession(i => { throw new Error('ORA-01031'); });
  await assert.doesNotReject(() => ensureDbmsOutput(s));
  assert.strictEqual(s.dbmsOut, false);
  await assert.doesNotReject(() => ensureDbmsOutput(s));
  assert.ok(s.calls.length >= 1, 'enable tenta uma vez antes de degradar');
  passed++;
  console.log('ok 2 — enable falho degrada sem lançar');
}

// 3) drain: coleta linhas em loop até status ≠ 0
{
  const s = fakeSession();
  s.dbmsOut = true;
  const lines = ['Olá, mundo!', 'segunda linha'];
  s.conn.execute = (sql, binds) => {
    s.calls.push({ sql, binds });
    const i = idx(lines.length);
    if (i < lines.length) return { outBinds: { ln: lines[i], st: 0 } };
    return { outBinds: { ln: null, st: 1 } };
    function idx(l) {
      return s.calls.length - 1;
    }
  };
  const out = await drainDbmsOutput(s);
  assert.deepStrictEqual(out, { lines, capped: false });
  assert.ok(s.calls.length >= lines.length + 1, 'loop GET_LINE até o fim do buffer');
  s.checkBinds();
  passed++;
  console.log('ok 3 — drain coleta GET_LINE até status 1');
}

// 4) drain: cap em OUTPUT_LINE_CAP, mas o excedente é consumido do servidor
{
  const s = fakeSession();
  s.dbmsOut = true;
  const total = OUTPUT_LINE_CAP + 500;
  s.conn.execute = (sql, binds) => {
    s.calls.push({ sql, binds });
    const i = s.calls.length - 1;
    return i < total
      ? { outBinds: { ln: `linha ${i + 1}`, st: 0 } }
      : { outBinds: { ln: null, st: 1 } };
  };
  const out = await drainDbmsOutput(s);
  assert.strictEqual(out.lines.length, OUTPUT_LINE_CAP);
  assert.strictEqual(out.capped, true);
  assert.strictEqual(
    s.calls.length,
    total + 1,
    'excedente precisa ser drenado para não vazar no próximo statement',
  );
  passed++;
  console.log('ok 4 — cap com excedente consumido (sem bleed)');
}

// 5) drain: falhas da drenagem degradam sem lançar
{
  const s = fakeSession(i => { throw new Error('ORA-24313'); });
  s.dbmsOut = true;
  const out = await drainDbmsOutput(s);
  assert.deepStrictEqual(out, { lines: [], capped: false });
  passed++;
  console.log('ok 5 — drain falho degrada sem lançar');
}

console.log(`${passed} passed`);
}

/** Testes de simpleProjectionTable (electron/linkShape.ts).
 *  Rodar via: npm run test:link-shape (compila em .tmp/linkshape). */
'use strict';

const assert = require('assert');
const { simpleProjectionTable } = require('../../.tmp/linkshape/linkShape.js');

const ACCEPT = [
  ['select * from emp', { table: 'EMP' }],
  ['select * from emp;', { table: 'EMP' }],
  ['select * from scott.emp', { owner: 'SCOTT', table: 'EMP' }],
  ['select * from "SCOTT"."EMP"', { owner: 'SCOTT', table: 'EMP' }],
  ['SELECT empno, deptno FROM emp', { table: 'EMP' }],
  ['select e.empno, e.deptno from emp e', { table: 'EMP' }],
  ['select emp.* from emp', { table: 'EMP' }],
  ['select * from emp where deptno = 10', { table: 'EMP' }],
  ["select * from emp where ename = 'from x'", { table: 'EMP' }],
  ['select * from emp order by empno', { table: 'EMP' }],
  ['select * from emp -- nota', { table: 'EMP' }],
  ['select * from "My Schema"."My Table"', { owner: 'My Schema', table: 'My Table' }],
  ['select "Emp No" from "My Table"', { table: 'My Table' }],
  ['select * from "A""B"', { table: 'A"B' }],
  ["select * from emp where ename = 'linha\nquebrada'", { table: 'EMP' }],
];

const REJECT = [
  'select * from emp, dept',
  'select * from emp e, dept d',
  'select * from emp join dept on emp.deptno = dept.deptno',
  'select * from emp e join dept d on e.deptno = d.deptno',
  'with x as (select * from emp) select * from x',
  'select * from (select * from emp)',
  'select deptno + 1 from emp',
  'select deptno as d from emp',
  'select count(*) from emp',
  'select distinct deptno from emp',
  'select * from emp group by deptno',
  'select * from emp union select * from emp',
  'select 1 from emp',
  'select * from emp@remote',
  'select * from emp for update',
  'select * from dual',
  'select ename e from emp',
];

let passed = 0;
for (const [sql, expected] of ACCEPT) {
  assert.deepStrictEqual(simpleProjectionTable(sql), expected, `aceitar: ${sql}`);
  passed++;
}
for (const sql of REJECT) {
  assert.strictEqual(simpleProjectionTable(sql), null, `rejeitar: ${sql}`);
  passed++;
}
console.log(`${passed} passed`);

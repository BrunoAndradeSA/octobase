/** Testes do modelo puro do viewer de PDF (src/results/pdfViewerModel.ts).
 *  Rodar via: npm run test:pdf-viewer (compila em .tmp/pdfviewermodel). */
'use strict';

const assert = require('assert');
const model = require('../../.tmp/pdfviewermodel/results/pdfViewerModel.js');

let passed = 0;
function check(name, actual, expected) {
  assert.deepStrictEqual(actual, expected, name);
  passed++;
}

check('clamp abaixo', model.clampPage(0, 10), 1);
check('clamp acima', model.clampPage(11, 10), 10);
check('clamp NaN', model.clampPage(Number.NaN, 10), 1);
check('clamp total zero', model.clampPage(3, 0), 1);
check('próxima página', model.nextPage(2, 3), 3);
check('próxima no fim', model.nextPage(3, 3), 3);
check('anterior', model.prevPage(2, 3), 1);
check('anterior no começo', model.prevPage(1, 3), 1);
check('zoom 0.5', model.zoomPercent(0.5), 50);
check('zoom 1.25', model.zoomPercent(1.25), 125);
check('zoom 4', model.zoomPercent(4), 400);
check('busca idle', model.searchStatusLabel('idle', 0, 0), '');
check('busca pending', model.searchStatusLabel('pending', 0, 0), '…');
check('busca sem resultado', model.searchStatusLabel('not-found', 0, 0), '0 resultados');
check('busca com resultado', model.searchStatusLabel('found', 2, 7), '2/7');
check('impressão 0/3', model.printProgressLabel(0, 3), 'Preparando impressão… 0/3');
check('impressão 3/3', model.printProgressLabel(3, 3), 'Preparando impressão… 3/3');
check('senha necessária', model.passwordMessage(1), 'PDF protegido por senha');
check('senha incorreta', model.passwordMessage(2), 'Senha incorreta');
check('limite de impressão', model.PDF_PRINT_MAX_PAGES, 200);
console.log(`pdf-viewer-model: ${passed} checks passed`);

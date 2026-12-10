/** Testes do modelo puro de LOB (electron/lobContent.ts).
 *  Rodar via: npm run test:lob-content (compila em .tmp/lobcontent). */
'use strict';

const assert = require('assert');
const lc = require('../../.tmp/lobcontent/lobContent.js');

let passed = 0;
function check(name, actual, expected) {
  assert.deepStrictEqual(actual, expected, name);
  passed++;
}

check('HTML com doctype', lc.detectTextMime('  <!doctype html><html></html>'), 'text/html');
check('HTML com <html>', lc.detectTextMime('<html lang="pt-BR"><body/></html>'), 'text/html');
check('XML', lc.detectTextMime('<?xml version="1.0"?><a/>'), 'application/xml');
check('XML com BOM', lc.detectTextMime('\uFEFF<?xml version="1.0"?><a/>'), 'application/xml');
check('SVG sem XML', lc.detectTextMime('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), 'image/svg+xml');
check('SVG com XML', lc.detectTextMime('<?xml version="1.0"?><svg xmlns="..."></svg>'), 'image/svg+xml');
check('JSON objeto', lc.detectTextMime('{"a":1}'), 'application/json');
check('JSON array', lc.detectTextMime('[1,2,3]'), 'application/json');
check('JSON inválido cai para texto', lc.detectTextMime('{a: 1}'), 'text/plain');
check('RTF', lc.detectTextMime('{\\rtf1\\ansi}'), 'application/rtf');
check('PDF em texto', lc.detectTextMime('%PDF-1.7'), 'application/pdf');
check('texto comum', lc.detectTextMime('texto comum'), 'text/plain');
check('vazio', lc.detectTextMime(''), 'text/plain');
check('só espaços', lc.detectTextMime('   \n\t'), 'text/plain');

check('PNG', lc.detectBinaryMime(Buffer.from('89504E470D0A1A0A', 'hex')), 'image/png');
check('JPEG', lc.detectBinaryMime(Buffer.from('FFD8FFE0', 'hex')), 'image/jpeg');
check('GIF', lc.detectBinaryMime(Buffer.from('GIF89a')), 'image/gif');
check('PDF', lc.detectBinaryMime(Buffer.from('%PDF-1.4')), 'application/pdf');
check('ZIP', lc.detectBinaryMime(Buffer.from('PK\x03\x04')), 'application/zip');
check('GZIP', lc.detectBinaryMime(Buffer.from('1F8B08', 'hex')), 'application/gzip');
check('desconhecido', lc.detectBinaryMime(Buffer.from([0, 1, 2])), null);

check('extensão HTML', lc.extensionForMime('text/html'), 'html');
check('extensão JSON', lc.extensionForMime('application/json'), 'json');
check('extensão XML', lc.extensionForMime('application/xml'), 'xml');
check('extensão SVG', lc.extensionForMime('image/svg+xml'), 'svg');
check('extensão PNG', lc.extensionForMime('image/png'), 'png');
check('extensão JPEG', lc.extensionForMime('image/jpeg'), 'jpg');
check('extensão PDF', lc.extensionForMime('application/pdf'), 'pdf');
check('extensão ZIP', lc.extensionForMime('application/zip'), 'zip');
check('extensão texto', lc.extensionForMime('text/plain'), 'txt');
check('extensão desconhecida', lc.extensionForMime('application/octet-stream'), 'bin');

check('nome com linha', lc.suggestedLobFileName('BLOB_DATA', 3, 'image/png'), 'BLOB_DATA-3.png');
check(
  'nome sem linha e com separadores',
  lc.suggestedLobFileName('a/b\\c', undefined, 'text/plain'),
  'a_b_c.txt',
);
check(
  'nome remove caracteres inválidos',
  lc.suggestedLobFileName('a:b*c?d"e<f>g|h', 1, 'application/json'),
  'a_b_c_d_e_f_g_h-1.json',
);

check('bytes 0', lc.formatByteSize(0), '0 B');
check('bytes 1536', lc.formatByteSize(1536), '1,5 KB');
check('bytes 8 MiB', lc.formatByteSize(8 * 1024 * 1024), '8 MB');
check('caracteres 1234', lc.formatCharCount(1234), '1.234 caracteres');
check('label BLOB', lc.lobLabel({ kind: 'BLOB', size: 1536 }), '<BLOB · 1,5 KB>');
check('label CLOB', lc.lobLabel({ kind: 'CLOB', size: 1234 }), '<CLOB · 1.234 caracteres>');
check('label NCLOB', lc.lobLabel({ kind: 'NCLOB', size: 12 }), '<NCLOB · 12 caracteres>');

check('preview HTML', lc.previewKind('text/html', false), 'html');
check('preview HTML truncado', lc.previewKind('text/html', true), 'text');
check('preview XHTML', lc.previewKind('application/xhtml+xml', false), 'html');
check('preview SVG', lc.previewKind('image/svg+xml', false), 'svg');
check('preview JSON', lc.previewKind('application/json', false), 'json');
check('preview texto', lc.previewKind('application/xml', false), 'text');

check('mime textual HTML', lc.isTextMime('text/html'), true);
check('mime textual JSON', lc.isTextMime('application/json'), true);
check('mime binário PDF', lc.isTextMime('application/pdf'), false);
check('preview binário PDF', lc.binaryPreviewKind('application/pdf', false), 'pdf');
check('preview binário PNG', lc.binaryPreviewKind('image/png', false), 'image');
check('preview binário TIFF sem preview', lc.binaryPreviewKind('image/tiff', false), 'none');
check('preview binário HTML', lc.binaryPreviewKind('text/html', false), 'text');
check('preview binário desconhecido', lc.binaryPreviewKind('application/zip', false), 'none');
check('preview binário grande demais', lc.binaryPreviewKind('application/pdf', true), 'none');
check('linguagem JSON', lc.syntaxLanguage('application/json'), 'json');
check('linguagem XML', lc.syntaxLanguage('application/xml'), 'xml');
check('linguagem SVG', lc.syntaxLanguage('image/svg+xml'), 'xml');
check('linguagem HTML', lc.syntaxLanguage('text/html'), 'html');
check('linguagem texto', lc.syntaxLanguage('text/plain'), 'plaintext');
check('texto com tab', lc.looksLikeText(Buffer.from('a\tb\nc')), true);
check('texto acima de 4 KiB', lc.looksLikeText(Buffer.alloc(9000, 0x61)), true);
check('texto acentuado', lc.looksLikeText(Buffer.from('ação')), true);
check('binário com NUL', lc.looksLikeText(Buffer.from([0x61, 0x00, 0x62])), false);
check('binário com controle', lc.looksLikeText(Buffer.from([0x61, 0x01, 0x62])), false);
check(
  'UTF-8 cortado no fim da amostra',
  lc.looksLikeText(Buffer.concat([Buffer.alloc(8191, 0x61), Buffer.from([0xe2, 0x82, 0xac])])),
  true,
);
check('UTF-8 inválido no meio', lc.looksLikeText(Buffer.from([0x61, 0xe2, 0x28, 0xa1, 0x62])), false);

check('preview binário SVG', lc.binaryPreviewKind('image/svg+xml', false), 'text');
check('preview binário JSON', lc.binaryPreviewKind('application/json', false), 'text');
check('preview binário XML', lc.binaryPreviewKind('application/xml', false), 'text');
check('preview binário vazio/desconhecido', lc.binaryPreviewKind('', false), 'none');
check('linguagem XHTML', lc.syntaxLanguage('application/xhtml+xml'), 'html');
check('linguagem text/xml', lc.syntaxLanguage('text/xml'), 'xml');

check('isLobRef válido', lc.isLobRef({ __qcLob: 't', kind: 'BLOB', size: 1 }), true);
check('isLobRef inválido', lc.isLobRef({ kind: 'BLOB' }), false);
check('isLobRef null', lc.isLobRef(null), false);

console.log(`lob-content: ${passed} checks passed`);

/* Leitura das dependências nativas do Instant Client (PRD-004/PRD-005).
 *
 * Separada do script para ser testável: `dumpbin`/`ldd` podem não existir no
 * host de revisão, mas a análise da saída é a mesma.
 */

/**
 * DLLs básicas do Windows: não estão no pacote nem são do VC++, vêm do SO.
 * A lista cobre o que o `oci.dll` do Basic 19c importa; qualquer outra
 * dependência é tratada como ausente e faz o verify falhar.
 */
const WINDOWS_BASE_DLLS = new Set([
  'advapi32.dll', 'apphelp.dll', 'bcrypt.dll', 'crypt32.dll', 'dbghelp.dll',
  'gdi32.dll', 'imm32.dll', 'iphlpapi.dll', 'kernel32.dll', 'msvcrt.dll',
  'netapi32.dll', 'ntdll.dll', 'ole32.dll', 'oleaut32.dll', 'secur32.dll',
  'shell32.dll', 'user32.dll', 'userenv.dll', 'uxtheme.dll', 'version.dll',
  'winspool.drv', 'wintypes.dll', 'ws2_32.dll', 'wsock32.dll',
]);

/** Nome das runtimes do VC++ 2015–2022 x64 de que a `oci.dll` depende. */
export const VCPP_RUNTIMES = ['VCRUNTIME140.dll', 'VCRUNTIME140_1.dll', 'MSVCP140.dll', 'MSVCP140_1.dll'];

/**
 * Parseia a saída de `dumpbin /dependents` em uma lista de DLLs.
 * Aceita o formato clássico (`    KERNEL32.dll`) e o cabeçalho decorativo.
 */
export function parseDumpbinDependents(stdout) {
  const names = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const match = /^\s+([A-Za-z0-9_.\-]+\.dll)\s*$/i.exec(line);
    if (match) names.push(match[1]);
  }
  return [...new Set(names)];
}

/**
 * Parseia a saída de `ldd`.
 * `found` = SONAMEs resolvidos; `paths` = caminhos absolutos resolvidos;
 * `missing` = nomes que o loader não encontrou.
 */
export function parseLdd(stdout) {
  const found = [];
  const missing = [];
  const paths = [];
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    const resolved = /^\s*(\S+)\s*=>\s*(\/\S+)/.exec(line);
    if (resolved) {
      found.push(resolved[1]);
      paths.push(resolved[2]);
      continue;
    }
    const notFound = /^\s*(\S+)\s*=>\s*not found/.exec(line);
    if (notFound) {
      missing.push(notFound[1]);
      continue;
    }
    /* A última linha do ldd é o próprio loader, sem `=>`:
       `\t/lib64/ld-linux-x86-64.so.2 (0x0000...)`. */
    const bare = /^\s*(\/\S+)(?:\s+\(0x[0-9a-f]+\))?\s*$/i.exec(line);
    if (bare) {
      found.push(bare[1].split('/').pop());
      paths.push(bare[1]);
    }
  }
  return { found: [...new Set(found)], missing: [...new Set(missing)], paths: [...new Set(paths)] };
}

/**
 * Classifica as dependências da oci.dll.
 *
 * `dirFiles` = nomes de arquivo presentes na pasta do Instant Client;
 * `systemFiles` = nomes resolvidos no sistema (System32/PATH). Uma DLL que não
 * está nem em um nem no outro é dependência ausente. VC++ ausente vira mensagem
 * própria, porque a correção é instalar o Redistributable, não copiar arquivo.
 */
/**
 * Classifica as dependências da `oci.dll`.
 *
 * `clientFiles` = nomes presentes na pasta do Instant Client;
 * `systemFiles` = nomes resolvidos no sistema (System32/PATH). Uma DLL que não
 * está em nenhuma das listas é dependência ausente. VC++ ausente vira mensagem
 * própria, porque a correção é instalar o Redistributable, não copiar arquivo.
 * Apenas o próprio arquivo dumpado (`oci.dll`) é ignorado.
 */
export function classifyWindowsDependents({ dependents, clientFiles = [], systemFiles = [] }) {
  const inClient = new Set((clientFiles ?? []).map(f => f.toLowerCase()));
  const inSystem = new Set((systemFiles ?? []).map(f => f.toLowerCase()));
  const dumped = 'oci.dll';
  const vcpp = new Set(VCPP_RUNTIMES.map(f => f.toLowerCase()));
  const missing = [];
  const vcppMissing = [];
  const resolved = [];

  for (const name of dependents) {
    const key = name.toLowerCase();
    if (key === dumped) continue;
    if (inClient.has(key) || inSystem.has(key) || WINDOWS_BASE_DLLS.has(key)) {
      resolved.push(name);
      continue;
    }
    if (vcpp.has(key)) {
      vcppMissing.push(name);
      continue;
    }
    missing.push(name);
  }

  return { resolved, missing, vcppMissing };
}

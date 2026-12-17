# Localidade em Formatos de dados — design

Data: 2026-12-16
Tamanho: mudança pequena (design curto, sem builder check)

## Intenção e por quê

Na página **Preferências > Formatos de dados**, permitir escolher uma localidade
(ex.: Brasil) em um combo. Ao escolher, as máscaras de exibição por tipo Oracle
são preenchidas com os padrões da localidade, e o usuário continua editando cada
máscara. A localidade escolhida também define nomes de mês/dia e separadores
decimal/milhar usados na formatação.

## Objetivos

- Combo de localidade com catálogo curado: Brasil, Estados Unidos, Reino Unido,
  Espanha, México, França, Alemanha, Itália, Portugal, Japão, China e Rússia.
- Selecionar uma localidade substitui as cinco máscaras existentes (DATE,
  TIMESTAMP, TIMESTAMP WITH TIME ZONE, TIMESTAMP WITH LOCAL TIME ZONE e NUMBER)
  pelos presets da localidade e guarda o id escolhido.
- As máscaras continuam editáveis; editá-las não perde a localidade-base usada
  para nomes e separadores.
- A formatação de data (nomes e caixa), de número (separadores G/D/X) e o
  fallback de data sem máscara passam a respeitar a localidade.
- Quando as máscaras divergem do preset, o combo indica `Personalizado`.
- Preferências sobem para `version: 5`, migrando v4 sem perder máscaras salvas.

## Não-objetivos e anti-objetivos

- Não criar formato de moeda nem novos tipos de máscara; moeda não é tratada
  separadamente porque o Oracle não separa currency de NUMBER.
- Não derivar máscaras automaticamente do `Intl`.
- Não alterar valor nativo, SQL, ordenação, edição, `NULL` ou LOBs.
- Não localizar textos do chrome/UI (calendário do editor, histórico, tamanhos
  de LOB, datas da interface); a localidade vale para os dados formatados.
- Não usar a localidade para parsear valores digitados na edição.
- Anti-objetivo: mudar os defaults Oracle de quem já tem preferências salvas ou
  perder máscaras customizadas na migração.

## Restrições

- `src/services/dataFormats.ts` continua puro (Node/renderer, sem React/Electron).
- O validador atual de máscaras é a fonte de verdade; todo preset precisa passar
  nele.
- Formatação é só de apresentação/exportação; o valor bruto fica intacto
  (`docs/GUIDELINES.md` §1.3).
- Preferências são versionadas e migradas (`docs/GUIDELINES.md` §1.7).
- Código novo precisa de teste que prove o comportamento (`docs/GUIDELINES.md`,
  regra de cobertura).
- UI segue `docs/DESIGN.md`: lista em linhas do modal, foco/`aria-*`, sem
  sobreposição; `select.input` já existe no CSS.

## Abordagens consideradas

1. **Catálogo curado com presets explícitos + `Intl` para nomes/separadores —
   escolhida.** Máscaras determinísticas, revisadas uma a uma, validadas pelo
   validador atual e fáceis de testar; nada muda com a versão do CLDR. Custo: a
   lista é finita e cada localidade nova exige uma entrada na tabela.
2. **Derivação automática das máscaras via `Intl` — descartada.** Cobriria
   qualquer locale aceito pelo runtime, mas a inferência de ordem, literais,
   ciclo de 12/24h e fuso é frágil e varia entre versões do Electron/Node.

## Decisões

### Modelo de dados

- `DataFormats` ganha `locale: string` (id BCP 47 do catálogo, default
  `'pt-BR'`).
- `DEFAULT_DATA_FORMATS` mantém as máscaras canônicas do Oracle e ganha
  `locale: 'pt-BR'`; os defaults existentes não mudam.
- Em `src/services/dataFormats.ts` vivem o catálogo `DATA_LOCALES`
  (`id`, `label`, cinco máscaras congeladas), `DEFAULT_DATA_LOCALE` e helpers
  puros: busca por id, validação de locale, aplicação do preset e detecção de
  preset/`Personalizado`.
- Locale desconhecido ou inválido normaliza para `pt-BR`.

### Presets

Localidades iniciais e padrão de data/hora:

| id | rótulo | data | hora |
| --- | --- | --- | --- |
| `pt-BR` | Brasil (pt-BR) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `en-US` | Estados Unidos (en-US) | `MM/DD/YYYY` | `HH12:MI:SS AM` |
| `en-GB` | Reino Unido (en-GB) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `es-ES` | Espanha (es-ES) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `es-MX` | México (es-MX) | `DD/MM/YYYY` | `HH12:MI:SS AM` |
| `fr-FR` | França (fr-FR) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `de-DE` | Alemanha (de-DE) | `DD.MM.YYYY` | `HH24:MI:SS` |
| `it-IT` | Itália (it-IT) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `pt-PT` | Portugal (pt-PT) | `DD/MM/YYYY` | `HH24:MI:SS` |
| `ja-JP` | Japão (ja-JP) | `YYYY/MM/DD` | `HH24:MI:SS` |
| `zh-CN` | China (zh-CN) | `YYYY/MM/DD` | `HH24:MI:SS` |
| `ru-RU` | Rússia (ru-RU) | `DD.MM.YYYY` | `HH24:MI:SS` |

- `date = "<data> <hora>"`. DATE mantém a hora para não regredir o grid (decisão
  vigente do `DESIGN.md`); a parte de data segue o padrão da localidade.
- `timestamp` insere `XFF6` antes do meridiano quando houver: pt-BR
  `DD/MM/YYYY HH24:MI:SSXFF6`, en-US `MM/DD/YYYY HH12:MI:SSXFF6 AM`;
  `timestampTz` acrescenta ` TZR`; `timestampLtz` é igual a `timestamp`. `X` é o
  separador decimal da localidade, já suportado pela máscara.
- `number = "FM999G999G999G999G990D00"` em todas: `G`/`D` fazem os separadores
  virem da localidade, então prévia e saída mudam (pt-BR `1.234.567,89`,
  en-US `1,234,567.89`). O usuário pode trocar por `TM9`, vazio ou outra máscara
  válida.

### Formatação

- `formatDateMask(date, mask, locale = 'pt-BR')`: usa
  `Intl.DateTimeFormat(locale)` cacheado para `MON`/`MONTH`/`DY`/`DAY`/`TZD` e
  caixa via `toLocaleUpperCase`/`toLocaleLowerCase(locale)`; offset local e
  demais tokens não mudam. Locale inválido cai em `pt-BR` sem lançar.
- `formatNumberMask(value, mask, locale = 'pt-BR')`: separadores decimal e de
  grupo derivados de `Intl.NumberFormat(locale)`, com cache por locale.
- `formatCellValue` e `formatRowsForExport` usam `formats.locale`; as prévias de
  `FormatsPage` passam a localidade; `asDate` do grid ganha locale opcional
  (default `pt-BR`) e `ResultGrid` passa `formats.locale`.
- O parâmetro `locale` é opcional nos formatadores para não quebrar chamadas e
  testes existentes.

### Preferências

- `Preferences.version` passa a `5`.
- `normalizePreferences` aceita versões <= 4 e devolve v5 preservando os campos
  existentes; `dataFormats` sem locale recebe `pt-BR` (mantém a saída atual, pois
  os formatadores eram fixos em pt-BR). Schema > 5 continua caindo nos defaults.
- `normalizeDataFormats` valida o locale contra o catálogo e continua validando
  as cinco máscaras.

### UI (`FormatsPage`)

- No topo da página, seção **Localidade** com `<select className="input">`
  contendo apenas o catálogo (lista fixa, não texto livre), com label acessível
  e descrição: ao escolher, as máscaras abaixo usam os padrões da localidade e
  continuam editáveis.
- Valor do select: o id da localidade quando as cinco máscaras batem com o
  preset; caso contrário, exibe a opção `Personalizado` (selecionada) e uma nota
  curta indicando qual localidade-base segue valendo para nomes e separadores.
  Assim, escolher novamente a mesma localidade reaplica o preset mesmo a partir
  do estado personalizado.
- Selecionar localidade substitui as cinco máscaras pelo preset e grava o
  locale, sem mexer nas demais preferências. A prévia ao vivo e OK/Aplicar/
  Cancelar continuam como hoje (rascunho do diálogo).
- Editar uma máscara altera só a máscara; o locale-base permanece.
- **Restaurar padrões do Oracle** repõe `DEFAULT_DATA_FORMATS` (máscaras
  canônicas + locale `pt-BR`).
- As prévias por linha usam a localidade selecionada; erros de validação
  continuam bloqueando Aplicar/OK.
- Textos de ajuda deixam de citar pt-BR fixo e explicam que nomes/separadores
  seguem a localidade selecionada. CSS ganha apenas o bloco de layout da nova
  linha/seção.

### Documentação

- `docs/DESIGN.md` (Preferências — Formatos de dados): combo de localidade,
  estado `Personalizado`, presets com `G`/`D`/`X` e lista curada; mapa de
  implementação atualizado.
- `docs/GUIDELINES.md`: registrar a decisão de 2026-12-16 e ajustar §1.3/§1.7 se
  necessário.

## O que fica com o builder

- Nomes exatos dos helpers e classes CSS; disposição fina do select na seção.
- Redação final dos textos de ajuda.
- Ampliar a lista de localidades além das iniciais fica para depois, sem bloquear
  esta entrega.

## Verificação

- `npm run test:data-formats`: catálogo (ids únicos, suporte pelo `Intl`, cinco
  máscaras válidas), presets pt-BR/en-US, formatação de data/número por locale,
  `normalizeDataFormats`, fallback de locale inválido, aplicação de preset e
  detecção de `Personalizado`.
- `npm run test:preferences`: v4 → v5 preservando máscaras com locale default
  `pt-BR`; round-trip v5; locale inválido cai em `pt-BR`; schema futuro cai nos
  defaults.
- `npm run test:grid-model` se `asDate` ganhar locale.
- `npm run typecheck`, `npm run lint`, `npm test`.

# Third-party notices

O OctoBase distribui, junto com os artefatos de Windows x64 e Linux x64, o
**Oracle Instant Client Basic 19c Release Update 19.28** (`19.28.0.0.0`), x64,
de propriedade da Oracle.

## Oracle Instant Client Basic 19.28

- Copyright © Oracle e/ou afiliadas. Todos os direitos reservados.
- Licença: **Oracle Free Use Terms and Conditions** (atualizada em 8 de outubro
  de 2018), conforme o arquivo `BASIC_LICENSE` incluído no pacote oficial da
  Oracle. Texto integral em
  [`docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt`](docs/thick-client/licenses/ORACLE-INSTANT-CLIENT-EULA.txt).
- Origem dos binários e SHA256: `scripts/instantclient-manifest.json`.
- O OctoBase não modifica os arquivos do Instant Client, não os vende e não
  cobra do usuário final pelo uso do Instant Client. O OctoBase é gratuito.
- A licença do OctoBase não substitui nem altera a licença da Oracle; os
  avisos de copyright da Oracle são mantidos nos binários distribuídos.

O EULA e os avisos de copyright da Oracle são copiados para `resources/licenses/`
nos artefatos; o Instant Client fica em `resources/instantclient/` no Windows e
em `usr/lib/` no Linux (junto do seu `BASIC_LICENSE`). Dentro do artefato este
arquivo vive em `resources/licenses/THIRD_PARTY_NOTICES.md`, ao
lado de `ORACLE-INSTANT-CLIENT-EULA.txt` (os links relativos só funcionam no
repositório). A revisão jurídica do texto final do instalador é uma pendência
declarada de release (PRD-006).

## QueryLens (referência de produto)

- **QueryLens** — Copyright © 2026 QueryLens — licença **MIT** —
  <https://github.com/BrunoAndradeSA/query-lens>.
- O Modelo de joins de views e o Modelo de chamadas PL/SQL do OctoBase foram desenhados a partir
  das **ideias** do QueryLens (grafo de tabelas/CTEs/subqueries com arestas de join, ordem de
  leitura e painel de custo não adotado; a árvore de chamadas usa o mesmo vocabulário visual de
  cards/arestas). O parser/tokenizer do OctoBase foi reimplementado em TypeScript e endurecido
  para Oracle; **nenhum arquivo-fonte do QueryLens é distribuído** no OctoBase. O aviso MIT é
  mantido por transparência da referência de produto.

## PDF.js

- **PDF.js / `pdfjs-dist` 4.10.38** — Copyright © Mozilla Foundation — licença
  **Apache License 2.0** — <https://mozilla.github.io/pdf.js/>.
- O viewer de PDF do OctoBase usa o build genérico do PDF.js e o worker distribuído no pacote
  npm `pdfjs-dist`; ambos são bundlados localmente pelo Vite, sem CDN em runtime.
- O CSS escopado em `src/styles/pdf-preview.css` contém regras de layout derivadas de
  `pdfjs-dist/web/pdf_viewer.css`, mantendo o aviso de licença Apache 2.0 no arquivo.

## Tipografia

- **Geist / Geist Mono** — Copyright © 2024 The Geist Project Authors — licença
  **SIL Open Font License 1.1** — <https://github.com/vercel/geist-font>.
  A interface carrega Geist via Google Fonts em runtime; o wordmark do logo usa
  caminhos vetoriais derivados dos glifos SemiBold. Nenhum arquivo de fonte é
  redistribuído nos artefatos.

## Paletas de tema

As paletas alternativas de Aparência (`src/theme/palettes.ts`,
`src/styles/tokens.css` e `src/theme/monaco.ts`) são inspiradas nos esquemas de
cores abaixo. Apenas **valores de cor** são usados; nenhum código desses projetos
é distribuído. Os nomes das paletas pertencem aos seus autores.

- **Dracula / Alucard** — Copyright © 2023 Dracula Theme — licença MIT —
  <https://draculatheme.com>. Variante clara Alucard do repositório
  <https://github.com/dracula/dracula-theme>.
- **Catppuccin Mocha / Latte** — Copyright © 2021 Catppuccin — licença MIT —
  <https://catppuccin.com>.
- **Tokyo Night / Tokyo Night Day** — Copyright © folke — licença Apache 2.0 —
  <https://github.com/folke/tokyonight.nvim>.
- **Gruvbox Dark / Light** — Copyright © 2017 Pavel Pertsev — licença MIT/X11 —
  <https://github.com/morhetz/gruvbox>.

O tema **Default (Ametista)** é original do OctoBase e não deriva desses
projetos.

### Temas do VS Code (10 escuros + 10 claros)

Também são usados apenas valores de cor, sem código-fonte. A seleção parte dos
temas mais instalados no VS Code Marketplace; temas pagos ou com licença
incompatível (Monokai Pro, Bluloco) foram substituídos por equivalentes livres.

- **One Dark Pro** — MIT — <https://github.com/Binaryify/OneDark-Pro>.
- **GitHub Theme (Dark/Light)** — MIT — <https://github.com/primer/github-vscode-theme>.
- **Night Owl / Light Owl** — MIT — <https://github.com/sdras/night-owl-vscode-theme>.
- **Community Material Theme (Darker/Lighter)** — Apache 2.0 —
  <https://github.com/material-theme/vsc-community-material-theme>.
- **Ayu (Dark/Light)** — MIT — <https://github.com/ayu-theme/vscode-ayu>.
- **Monokai** — MIT (tema embutido do VS Code) —
  <https://github.com/microsoft/vscode>; paleta original de Wimer Hazenberg.
- **Winter Is Coming (Dark/Light)** — MIT —
  <https://github.com/johnpapa/vscode-winteriscoming>.
- **One Monokai** — MIT — <https://github.com/azemoh/vscode-one-monokai>.
- **Palenight** — MIT — <https://github.com/whizkydee/vscode-material-palenight-theme>.
- **Nord** — MIT — <https://github.com/arcticicestudio/nord-visual-studio-code>.
- **Atom One Light** — MIT — <https://github.com/akamud/vscode-theme-onelight>.
- **Noctis (Lux)** — MIT — <https://github.com/liviuschera/noctis>.
- **Min Theme (Light)** — MIT — <https://github.com/miguelsolorio/min-theme>.
- **Solarized (Light)** — MIT — <https://github.com/altercation/solarized>.
- **Quiet Light** — MIT (tema embutido do VS Code) —
  <https://github.com/microsoft/vscode>.

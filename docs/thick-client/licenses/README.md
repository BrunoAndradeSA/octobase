# Licenças de terceiros

Este diretório contém os textos de licença de componentes de terceiros
distribuídos com o OctoBase.

## ORACLE-INSTANT-CLIENT-EULA.txt

- **Produto:** Oracle Instant Client Basic 19c RU 19.28 (x64).
- **Arquivo de origem:** `BASIC_LICENSE` dentro de
  `instantclient-basic-windows.x64-19.28.0.0.0dbru.zip` e
  `instantclient-basic-linux.x64-19.28.0.0.0dbru.zip`.
- **Título:** Oracle Free Use Terms and Conditions.
- **Última atualização indicada pela Oracle:** 8 de outubro de 2018.
- **SHA256 (por plataforma, registrados no manifesto):**
  - Windows (CRLF): `d177529e9f582c126bdf5939fc160f2489086d2edfefa6c65142e114f7116920`
  - Linux (LF): `3f93d041a4f86a820697a6fca29e859b37afa9a7a31897f793bbd92276059dc1`
  - Cópia deste repositório (idêntica ao pacote Windows):
    `d177529e9f582c126bdf5939fc160f2489086d2edfefa6c65142e114f7116920`
- **Origem oficial:** <https://www.oracle.com/database/technologies/instant-client.html>
  (página de download; o texto aplicável acompanha o pacote).
- **Regra:** o arquivo é uma cópia literal do texto da Oracle. Não editar,
  resumir ou traduzir. Se a Oracle atualizar o `BASIC_LICENSE`, atualizar o
  manifesto (por plataforma), este arquivo e os hashes acima.
- **Verificação:** `npm run verify:instantclient` confere o `BASIC_LICENSE` da
  árvore extraída contra `license.sha256.<plataforma>` e este arquivo contra
  `license.docSha256`; `npm run verify:package` confere a cópia do artefato.
  Presença sozinha não é aceita como prova.

O PRD-001 menciona a “OTN Development and Distribution License for Instant
Client”; o pacote 19.28 distribuído em 2026 traz a “Oracle Free Use Terms and
Conditions” como licença aplicável. A cópia literal do pacote prevalece e a
divergência está registrada em `docs/thick-client/prd/prd-001-instant-client-vendor.md`.

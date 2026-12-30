# JORNAL: open-transcriber

Diário das alterações deste projeto, escrito pelo agente no fim de cada tarefa. Regras completas no `CLAUDE.md` global do João, secção «Diário do projeto».

- As entradas novas vão para o fim do ficheiro. Só se muda numa entrada antiga o estado do PR.
- **Este ficheiro é público:** nada de dados de pessoas, segredos, conversas privadas, pontos de segurança por resolver nem detalhes da produção.

### 2026-12-28 · 🔴 Risco · Preparar o site para correr a partir deste repositório

- O que mudou e porquê: o transcriber.works vai passar a publicar a partir daqui. A pasta das cópias de segurança passa a poder ser escolhida, para o site continuar a usar a que já tem. Entraram também as regras do projeto, este diário e a chave pública das cópias.
- PR: https://github.com/jpp910/open-transcriber/pull/1 · juntado em 2026-12-28.
- Pendente: ligar o site a este repositório; mostrar reuniões de exemplo em inglês a quem usa a demo em inglês.

### 2026-12-28 · 🟢 Ajuste · Dizer no README como nasceu o projeto

- O que mudou e porquê: o README diz que começou como projeto pessoal e que tem sido desenvolvido para uma empresa de consultoria. As regras do projeto dizem que os testes do GitHub não correm nos rascunhos privados de segurança e que se correm no computador. O site já corre a partir deste repositório desde 2026-12-28.
- PR: https://github.com/jpp910/open-transcriber/pull/2 · juntado em 2026-12-28.
- Pendente: nada.

### 2026-12-28 · 🔴 Risco · Demo sem servidor, no GitHub Pages

- O que mudou e porquê: a aplicação inteira passa a poder correr no browser de quem visita, com dados inventados, em https://jpp910.github.io/open-transcriber/. Assim a demo não precisa de servidor, e nada do que se escreve nela sai da página. Vive no ramo `demo`, à parte do `main`: o site alojado não muda. Explicação em `docs/DEMO.md`.
- PR: https://github.com/jpp910/open-transcriber/pull/3 · juntado em 2026-12-28.
- Pendente: pôr o link da demo no README e na descrição do repositório; reuniões de exemplo em inglês; a demo num telemóvel aparece desarrumada, porque a aplicação é só para computador.

### 2026-12-28 · 🟡 Normal · Link da demo nova no README

- O que mudou e porquê: o link «Try the demo» do README passa a abrir a demo no GitHub Pages, que corre só no browser de quem visita. O site e a página de demo dele não mudam. A demo está explicada no ramo `demo`, em `docs/DEMO.md`.
- PR: https://github.com/jpp910/open-transcriber/pull/4 · juntado em 2026-12-28.
- Pendente: nada.

### 2026-12-29 · 🟢 Ajuste · Nome novo da conta do GitHub

- O que mudou e porquê: a conta passou a chamar-se `jpp-works` e a demo antiga já não abre. Os links do README usam o nome novo.
- PR: https://github.com/jpp-works/open-transcriber/pull/5 · juntado em 2026-12-29.
- Pendente: passar a mudança para o ramo `demo` e corrigir lá o endereço em `docs/DEMO.md`.

### 2026-12-29 · 🟢 Ajuste · Nome novo da conta no ramo da demo

- O que mudou e porquê: o ramo `demo` recebeu a mudança do `main` e o endereço em `docs/DEMO.md` usa o nome novo. A demo em si não muda.
- PR: https://github.com/jpp-works/open-transcriber/pull/6 · juntado em 2026-12-29.
- Pendente: nada.

### 2026-12-29 · 🟡 Normal · A app passa a funcionar no telemóvel

- O que mudou e porquê: no telemóvel a app era difícil de usar, porque só tinha sido feita para computador. Agora o menu fica no fundo do ecrã, a Agenda mostra um dia de cada vez, a reunião fica numa só coluna, as Tarefas mostram uma coluna de cada vez e a Gestão mostra cada utilizador num bloco. No telemóvel as tarefas não se arrastam: abre-se a tarefa e muda-se o Estado. No computador (1024 px ou mais) nada muda. A regra «só para computador» saiu do `CLAUDE.md`.
- PR: https://github.com/jpp-works/open-transcriber/pull/7 · juntado em 2026-12-29.
- Pendente: confirmar num iPhone a sério o teclado aberto e o telemóvel deitado, que os testes não cobrem. A demo do ramo `demo` ainda não tem este desenho.

### 2026-12-29 · 🟡 Normal · A demo passa a funcionar no telemóvel

- O que mudou e porquê: a demo pública tinha sido feita antes da versão de telemóvel e não cabia no ecrã. Recebeu a versão atual da app. O botão «Recomeçar», que no telemóvel desaparecia, está agora na barra de cima. Há testes de telemóvel próprios da demo, em Chrome e no motor do Safari. O README deixa de dizer que a demo é só para computador.
- PR: https://github.com/jpp-works/open-transcriber/pull/8 (demo) e https://github.com/jpp-works/open-transcriber/pull/9 (README) · juntados em 2026-12-29.
- Pendente: confirmar num iPhone a sério os botões «Seguinte» e «Saltar» da visita guiada, o teclado aberto e o telemóvel deitado.

### 2026-12-29 · 🔴 Risco · Uma só pasta para trabalhar no projeto

- O que mudou e porquê: o João quer ter numa só pasta tudo o que é preciso para trabalhar. O git, o lint, os tipos, os testes e a imagem das cópias passam a ignorar a pasta `private/`, que fica só no computador. O `CLAUDE.md` diz onde está e avisa que o `git clean` pode apagar ficheiros que não estão no git. A app não muda.
- PR: https://github.com/jpp-works/open-transcriber/pull/10 · juntado em 2026-12-29.
- Pendente: um teste do telemóvel (`mobile.spec.ts`) falhou uma vez por um arredondamento de 0,00002 px e passou na corrida seguinte; não foi mudado.

### 2026-12-30 · 🟡 Normal · «Project manager» por extenso e faixa da demo mais curta

- O que mudou e porquê: as três aplicações passam a ter um aspeto comum e esta é o modelo. A sigla «PM» passou a «Project manager» em todos os textos, em português e inglês. A faixa da demo tem um texto mais curto e, no telemóvel, duas linhas: o aviso com «Ver tutorial» e, por baixo, «Ver como» com as três opções. Com o nome mais comprido, o botão «Editar» ficava cortado na tabela de utilizadores a 1024 px e a etiqueta partia na ficha da pessoa; estão corrigidos. O título «Nome» da mesma tabela ficou alinhado com as linhas.
- PR: https://github.com/jpp-works/open-transcriber/pull/11 (app) e https://github.com/jpp-works/open-transcriber/pull/12 (demo) · juntados em 2026-12-30.
- Pendente: confirmar num telemóvel a sério. O teste do painel «Editar» em `mobile.spec.ts` ainda falha de vez em quando por um arredondamento de 0,00002 px; não foi mudado.

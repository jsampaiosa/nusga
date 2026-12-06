# 01 — Pesquisa e verificação

## Sumário
1. Da área temática à pergunta central
2. Hierarquia de fontes por área
3. Como pesquisar de verdade
4. O fact log
5. Classificação de evidência e linguagem correspondente
6. Números, unidades e comparações de escala
7. Datas e cronologias
8. Superlativos e "primeiros"
9. Fontes históricas primárias e seus vieses
10. Mitos zumbis: o que checar sempre
11. Especialistas e citações
12. Entrega da etapa

---

## 1. Da área temática à pergunta central

Tema amplo não vira vídeo; **pergunta específica vira**. Transforme o assunto em uma pergunta que o vídeo consegue responder na duração disponível.

| Tema | Pergunta central | Escola |
|---|---|---|
| Buracos negros | O que aconteceria com a luz e com o tempo perto de um buraco negro? | Nat Geo (escala) |
| Polvo | Como um animal que não enxerga cores consegue se camuflar tão bem? | BBC |
| Roma | Como uma aldeia às margens do Tibre se tornou um império, e o que dele existe até hoje? | Cronológico |
| Cérebro | Por que sonhamos, e o que a ciência ainda não sabe sobre isso? | BBC + Nat Geo |
| Terra | Como a Terra passou de uma bola de rocha derretida ao planeta azul? | Cronológico (tempo profundo) |

Defina também:
- o que o espectador precisa entender ao final (no máximo 3 ideias);
- o que fica de fora, e por quê;
- quais conceitos exigem explicação e qual é a analogia de cada um;
- qual é a maior incerteza do tema (ela costuma ser um ótimo final).

---

## 2. Hierarquia de fontes por área

Regra geral: **primária e especializada > secundária reputada > divulgação > nunca: posts virais, páginas sem autoria, sites de curiosidades, vídeos de outros canais.**

| Área | Fontes de base | Apoio | Cuidado |
|---|---|---|---|
| Vida selvagem e biologia | Artigos revisados por pares, revisões, Lista Vermelha da IUCN, museus de história natural, guias de campo, bancos como Animal Diversity Web | Divulgação de universidades, revistas científicas de divulgação reputadas | Comportamento observado em cativeiro vs. natureza; nomes científicos atualizados |
| Oceanos | NOAA, institutos oceanográficos (MBARI, WHOI, Schmidt Ocean Institute), artigos | Expedições documentadas | Profundidades e recordes mudam com novas expedições |
| Astronomia e espaço | NASA, ESA, ESO, JAXA, observatórios, IAU (nomes e definições), artigos revisados | arXiv (pré-prints: marcar como "ainda não revisado") | Status de missões muda; distinguir imagem real de "concepção artística" |
| Terra e geologia | USGS, serviços geológicos nacionais, Carta Cronoestratigráfica Internacional (ICS), artigos | Museus | Datas com margem de erro; terminologia de eras |
| Clima | IPCC, NASA, NOAA, Copernicus, organizações meteorológicas | Revisões | Diferenciar tempo (clima do dia) de clima (tendência); escalas temporais |
| Corpo humano e saúde | Revisões sistemáticas (Cochrane), diretrizes de sociedades médicas, OMS, livros-texto | Divulgação de hospitais universitários | Não dar conselho individual; estudos em animais não valem para humanos sem ressalva |
| História e arqueologia | Fontes primárias (crônicas, inscrições, documentos) + historiografia acadêmica moderna, relatórios de escavação, catálogos de museus | Obras de síntese de historiadores reconhecidos | Viés das fontes primárias; cronologias disputadas; descobertas recentes |
| Geografia e demografia | Agências estatísticas nacionais (IBGE), ONU, Banco Mundial | Atlas reconhecidos | Números com data de referência |

---

## 3. Como pesquisar de verdade

1. **Comece por uma síntese confiável** (revisão acadêmica, verbete de museu ou instituição) para mapear o tema e os termos técnicos.
2. **Desça às fontes primárias** citadas pela síntese para as afirmações centrais.
3. **Abra e leia a fonte.** Resumos de buscadores e de IA erram números, datas e nomes. A afirmação só entra no fact log com o trecho real que a sustenta.
4. **Procure a contestação:** busque "[afirmação] controvérsia", "[afirmação] refutado", "[afirmação] estudo recente". Se houver debate, ele entra no roteiro.
5. **Cheque a data:** ciência e arqueologia mudam. Uma informação de 2005 pode ter sido revista em 2024.
6. **Triangule:** afirmações centrais precisam de duas fontes independentes sempre que possível (independentes = uma não copia a outra).
7. **Sem ferramenta de busca:** se não for possível pesquisar no ambiente, diga isso ao usuário e marque as afirmações como `a verificar`. Nunca apresente conhecimento de memória como "checado".

---

## 4. O fact log

Use `templates/fact-log.csv`. Cada afirmação factual do roteiro tem uma linha:

| Campo | Conteúdo |
|---|---|
| `id` | F01, F02... (referenciado no roteiro entre colchetes: `[F07]`) |
| `afirmacao_no_roteiro` | A frase exatamente como será narrada |
| `afirmacao_na_fonte` | O que a fonte diz de fato (trecho ou dado) |
| `fonte` | Autor/instituição, título, veículo |
| `url` | Link direto |
| `data_fonte` | Ano ou data de publicação |
| `classificacao` | estabelecido / recente / hipótese / controvérsia / desconhecido |
| `segunda_fonte` | Link da confirmação independente (ou "não encontrada") |
| `ressalvas` | Limites, margem de erro, contexto |
| `usado_em` | Timecode ou bloco do roteiro |
| `status` | verificado / a verificar / reescrever / cortar |

Quando a frase do roteiro ficar mais forte do que a fonte ("cientistas provaram" quando a fonte diz "sugere"), **reescreva a frase, não a fonte.**

---

## 5. Classificação de evidência e linguagem correspondente

| Classificação | Quando | Como narrar |
|---|---|---|
| **Fato estabelecido** | Consenso amplo, múltiplas linhas de evidência | Afirmar diretamente: "A Terra tem cerca de 4,5 bilhões de anos." |
| **Evidência recente** | Estudo novo, ainda pouco replicado | "Um estudo de 2024 sugere que..." / "Pesquisas recentes indicam..." |
| **Hipótese ou modelo** | Explicação proposta, com apoio parcial | "Uma das hipóteses é que..." / "Segundo o modelo mais aceito..." |
| **Controvérsia** | Especialistas discordam | "Aqui os cientistas se dividem. Uns defendem... outros..." |
| **Desconhecido** | Não há resposta | "E a verdade é que ninguém sabe." (Use. É um dos momentos mais fortes de um documentário.) |
| **Lenda ou tradição** | Narrativa tradicional sem comprovação | "Segundo a lenda..." / "A tradição romana conta que..." |

Evite transformar correlação em causalidade ("comunidades que comem X vivem mais" não é "X faz viver mais").

---

## 6. Números, unidades e comparações de escala

- **Arredonde com honestidade:** "cerca de 8 bilhões de pessoas" é melhor que "8.142.000.000" na narração; o número exato pode ir para a tela se importar.
- **Unidades:** sistema métrico em pt-BR; converta quando a fonte usar unidades imperiais. Confira conversões duas vezes.
- **Margem de erro:** "entre 3,5 e 3,8 bilhões de anos atrás" é mais honesto que um número único quando a fonte dá um intervalo.
- **Comparações de escala precisam ser calculadas, não intuídas.** Antes de dizer "se o Sol fosse uma bola de futebol, a Terra seria um grão de pimenta a 25 metros", faça a conta e registre-a no fact log.
- **Número do roteiro = número do gráfico = número da descrição.** Divergências entre eles são um erro clássico de QA.
- **Porcentagens:** diga sempre "de quê" ("30% das espécies de anfíbios avaliadas", não "30% dos anfíbios").

---

## 7. Datas e cronologias

Essencial para o formato cronológico.

- **Convenção:** escolha "a.C./d.C." ou "AEC/EC" e mantenha no vídeo inteiro (inclusive nos gráficos).
- **Tempo profundo:** "milhões de anos atrás" (Ma) e "bilhões de anos atrás" (Ga); use a Carta Cronoestratigráfica Internacional (ICS) para limites de eras, que têm margem de erro.
- **"Cerca de" e intervalos:** datas antigas raramente são exatas. Use "por volta de", "c." ou intervalos.
- **Cronologias disputadas:** quando escolas historiográficas divergem (por exemplo, datações do antigo Egito ou da Mesopotâmia), diga qual cronologia o vídeo segue.
- **Calendários:** datas anteriores à adoção do calendário gregoriano (1582, em datas diferentes conforme o país) podem aparecer em juliano nas fontes; atenção a eventos exatos.
- **Tradição vs. evidência:** a data tradicional de fundação de Roma (753 a.C.) vem da tradição romana; a arqueologia mostra ocupação mais antiga e um processo gradual. Diga as duas coisas.
- **Linha do tempo de controle:** monte uma tabela única com todas as datas do vídeo, em ordem, e confira se nenhuma contradiz outra.

---

## 8. Superlativos e "primeiros"

"O maior", "o mais antigo", "o primeiro", "o único", "o mais mortal" são as afirmações mais frequentemente erradas em vídeos de curiosidade.

Para usar um superlativo:
1. defina o escopo ("o maior *animal vivo* em massa" ≠ "o maior animal que já existiu");
2. tenha uma fonte que afirme exatamente isso, com data;
3. considere se o recorde pode ter mudado;
4. na dúvida, troque por "um dos maiores", ou mostre o número e deixe o espectador concluir.

---

## 9. Fontes históricas primárias e seus vieses

Fontes primárias são preciosas e perigosas:
- **Distância temporal:** muitos historiadores antigos escreviam séculos depois dos fatos.
- **Propaganda:** inscrições reais celebram vitórias e omitem derrotas.
- **Números inflados:** exércitos de centenas de milhares de soldados em fontes antigas costumam ser vistos com ceticismo por historiadores modernos.
- **Ponto de vista único:** muitas vezes só temos a versão de um lado (dos romanos sobre os gauleses, dos conquistadores sobre os povos conquistados).

Como narrar: atribua ("segundo Heródoto..."), contextualize ("que escrevia para um público grego e tinha seus motivos...") e confronte com a arqueologia ou a historiografia moderna quando possível.

Citações traduzidas: indique de qual tradução vieram ou traduza você mesmo marcando "tradução livre".

---

## 10. Mitos zumbis: o que checar sempre

Afirmações falsas que reaparecem em vídeos de curiosidade. Se o roteiro contiver algo parecido, verifique duas vezes. Se o tema permitir, desmentir um mito é um ótimo gancho.

| Mito | O que se sabe |
|---|---|
| "Usamos só 10% do cérebro" | Exames de imagem mostram atividade em praticamente todo o cérebro ao longo do dia |
| "Peixe-dourado tem memória de 3 segundos" | Estudos mostram memória de semanas a meses |
| "Morcegos são cegos" | Morcegos enxergam; muitos também usam ecolocalização |
| "Avestruzes enterram a cabeça na areia" | Comportamento não observado; elas abaixam a cabeça para cuidar dos ovos ou se esconder |
| "Lemingues cometem suicídio em massa" | Mito reforçado por cenas encenadas no filme *White Wilderness* (Disney, 1958) |
| "Humanos evoluíram dos chimpanzés" | Humanos e chimpanzés compartilham um ancestral comum |
| "Humanos e dinossauros não avianos conviveram" | Separados por cerca de 66 milhões de anos; aves são dinossauros vivos |
| "A evolução é uma marcha rumo ao humano" | A evolução não tem direção nem objetivo; a imagem da "marcha do progresso" é enganosa |
| "Vikings usavam capacetes com chifres" | Não há evidência de uso em combate; a imagem popular é do século XIX |
| "Na Idade Média achavam que a Terra era plana" | Pessoas instruídas na Europa medieval sabiam que a Terra é esférica |
| "Colombo provou que a Terra era redonda" | A esfericidade era conhecida desde a Antiguidade |
| "A Muralha da China é visível da Lua a olho nu" | Não é |
| "Napoleão era muito baixo" | Tinha altura média para a época; a confusão envolve unidades de medida e propaganda |
| "'Sobrevivência do mais apto' é frase de Darwin" | A expressão é de Herbert Spencer, adotada por Darwin em edições posteriores de *A Origem das Espécies* |
| "Camaleões mudam de cor para se camuflar" | A mudança de cor serve principalmente à comunicação e à regulação térmica; a camuflagem é parte da história, não o todo |
| "No espaço se ouvem explosões" | Som não se propaga no vácuo |

---

## 11. Especialistas e citações

- **Nunca invente** especialista, instituição, entrevista ou citação, nem "um cientista de Harvard disse".
- **Citação direta** só com fonte verificável (artigo, entrevista publicada, livro), registrada no fact log com link.
- **Paráfrase atribuída** é mais segura: "A bióloga X, que estuda polvos há 20 anos, descreve esse comportamento como...".
- **Consultoria:** em projetos maiores, recomende revisão por um especialista do tema antes da publicação. Registre quem revisou e o quê.

---

## 12. Entrega da etapa

- Pergunta central + 3 ideias que o espectador leva.
- Fact log completo (`templates/fact-log.csv`).
- Tabela de controle de datas (formato cronológico).
- Lista de mitos ou armadilhas do tema e como o roteiro os trata.
- Lista de pontos que exigem ressalva na narração.
- Afirmações marcadas como `a verificar`, se houver, explicitadas para o usuário.

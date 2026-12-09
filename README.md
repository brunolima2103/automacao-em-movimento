# Automação em Movimento

Site didático do projeto de extensão de Engenharia Elétrica, APIEXT V, UNINORTE.

**Site:** https://brunolima2103.github.io/automacao-em-movimento/

Inclui simulador funcional da esteira, monitor serial virtual, firmware original para Arduino UNO, programa Python de visão computacional, animação 3D, arquivos de corte MDF 3 mm, visualizador dos cinco STL originais, pacote de fabricação revisão 5.4 e roteiro ilustrado de montagem em 14 passos.

O simulador representa a lógica em JavaScript. Não executa o firmware no microcontrolador e não comprova validação física. Os valores do odômetro e os resultados de classificação são virtuais.

## Usar

O site é estático e não usa dependências externas, cadastro ou banco de dados. Abra `index.html` em um navegador moderno ou sirva a pasta com um servidor HTTP. O conteúdo usa caminhos relativos e funciona em GitHub Pages sob `/automacao-em-movimento/`.

## Simulador

- Sensores: peças altas vão para a rampa; baixas seguem reto.
- Dois paletes de coleta mostram os blocos que já saíram da esteira, agrupados pela cor azul ou vermelha. Os totais incluem toda a coleta desde o último esvaziamento; a ilustração mostra até os últimos 24 blocos por palete. Esvaziar paletes mantém as peças em trânsito e os contadores de saída. O comando `z` zera os paletes e os contadores de peças.
- Câmera virtual: vermelhas desviam e azuis seguem reto. A resposta automática pode ser desligada para testar `d<n>`, `s<n>` e a ausência de resposta.
- Emergência: acione, libere o botão e pressione PARAR para rearmar. O reinício exige INICIAR.
- F1: sensor bloqueado durante avanço superior a 80 mm. F2: injeção de nove leituras na fila de oito. F3: três janelas críticas de vibração com MPU6050 virtual habilitado.
- Preventiva: alerta após 50 m virtuais. O atalho de 49,8 m acelera a demonstração. Preditiva: alerta a partir de 1,6× e falha crítica a partir de 3× da referência, por três janelas de 0,5 s em regime.
- O arquivo original `config.h` mantém `USAR_MPU6050 = 0`; o controle virtual não altera o firmware.

## Fabricação e revisões

A estrutura base usa os arquivos da revisão 4 em `corte_mdf_3mm`. Os arquivos da revisão 5.4 atualizam os roletes, cubo da palheta e suporte de webcam/Arduino. A chapa 08 contém as fixações atualizadas; os dois SVG avulsos permitem recortar apenas algumas alterações e não são chapas adicionais obrigatórias.

O guia e a animação preservam o material original e mostram configurações anteriores. Siga as notas da revisão 5.4 para as alterações. O pacote ZIP original inclui G-code de Ender 3; confira o perfil da sua impressora antes de usá-lo. Notas antigas permanecem no TXT original, abaixo das instruções mais recentes.

O gabarito de uso interno e os relatórios acadêmicos com dados dos discentes não integram o site.

## Publicar no GitHub Pages

Em Settings → Pages, selecione **Deploy from a branch**, branch **main**, pasta **/(root)** e salve. Os arquivos deste diretório devem estar na raiz do repositório. Não é necessária compilação.

Projeto e desenvolvimento técnico: Bruno Amaral de Lima. Orientação: professor Elias Aguiar.

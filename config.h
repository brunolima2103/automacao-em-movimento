// =====================================================================
//  Esteira didática com desviador - configuração
//  Arduino UNO + CNC Shield V3 + 2 drivers DRV8825 (micropasso 1/16)
//  Tudo o que se ajusta no projeto está neste arquivo.
// =====================================================================
#ifndef CONFIG_H
#define CONFIG_H

#include <stdint.h>

// ------------------------------------------------------------- opções
#define USAR_EMERGENCIA   1   // 1 = botão de emergência NF ligado em A0. 0 = sem botão
#define USAR_MPU6050      0   // 1 = acelerômetro MPU6050 em A4/A5 (manutenção preditiva)
#define SENSOR_ATIVO_BAIXO 1  // 1 = módulo IR entrega LOW quando vê a peça (FC-51)
#define VISAO_AO_LIGAR    0   // 1 = já liga no modo câmera (o notebook também liga esse modo sozinho)
#define INVERTER_CORREIA  0   // troque para 1 se a correia andar ao contrário
#define INVERTER_PALHETA  0   // troque para 1 se a palheta abrir para o lado errado

// ------------------------------------------- pinos (fixos no CNC Shield V3)
#define PIN_STEP_CORREIA     2    // eixo X: STEP
#define PIN_DIR_CORREIA      5    // eixo X: DIR
#define PIN_STEP_PALHETA     3    // eixo Y: STEP
#define PIN_DIR_PALHETA      6    // eixo Y: DIR
#define PIN_ENABLE           8    // EN dos drivers (LOW = ligados)
#define PIN_SENSOR_PRESENCA  9    // fim de curso X: sensor de baixo (vê qualquer peça)
#define PIN_SENSOR_ALTA     10    // fim de curso Y: sensor de cima (vê só peça alta)
#define PIN_BUZZER          11    // fim de curso Z: buzzer ativo de 5 V
#define PIN_LED_VERDE       12    // SpnEn
#define PIN_LED_VERMELHO    13    // SpnDir (acende junto o LED da placa)
#define PIN_BTN_EMERGENCIA  A0    // Abort: contato NF entre o pino e o GND
#define PIN_BTN_PARAR       A1    // Hold: botão NA entre o pino e o GND
#define PIN_BTN_INICIAR     A2    // Resume: botão NA entre o pino e o GND
#define PIN_LED_AMARELO     A3    // CoolEn
// A4 (SDA) e A5 (SCL): MPU6050, quando usado

// ------------------------------------------------------------- correia
#define PASSOS_POR_VOLTA     200      // NEMA 17 de 1,8 grau
#define MICROPASSO           16       // DRV8825: só o jumper M2 = 1/16
#define DIAMETRO_EFETIVO_MM  26.5     // tubo de 25 mm + 1,5 mm de correia. Ajuste na calibração
#define VEL_PADRAO_MM_S      80       // velocidade de trabalho
#define VEL_MIN_MM_S         10
#define VEL_MAX_MM_S         150
#define ACEL_MM_S2           200      // rampa de partida e parada

// ------------------------------------------------------------- palheta
#define PALHETA_GRAUS          38     // abertura
#define PALHETA_HOME_GRAUS     50     // giro contra o batente para achar o zero
#define PALHETA_FOLGA_PASSOS   8      // recuo depois do batente (0,9 grau)
#define PALHETA_VEL_MIN_SPS    600    // micropassos por segundo no início da rampa
#define PALHETA_VEL_MAX_SPS    1800   // micropassos por segundo em cruzeiro
#define PALHETA_VEL_HOME_SPS   500    // devagar: o motor vai travar no batente
#define PALHETA_RAMPA_PASSOS   48     // passos de aceleração e de frenagem
#define TEMPO_ABRIR_MS         250    // tempo que a palheta leva para abrir, com folga

// ------------------- distâncias, em mm, medidas a partir da linha dos sensores
// (quanto a FRENTE da peça andou depois de passar pelo sensor)
#define DIST_CONTATO_MM   125   // a frente da peça chega à palheta: ela já tem de estar aberta
#define MARGEM_ABRIR_MM   10    // folga antes do contato
#define DIST_FECHA_MM     270   // a peça alta já caiu na rampa: pode fechar
#define DIST_FIM_MM       320   // a peça baixa chegou à calha de descarga
#define COMP_MIN_PECA_MM  5     // leitura menor que isso é ruído do sensor
#define COMP_MAX_PECA_MM  80    // sensor tampado por mais que isso = peça travada
#define ESPACO_BASE_MM    220   // espaço mínimo entre a frente de uma peça e a da seguinte, para peças
                                // de até 50 mm. O firmware soma o avanço da palheta: 240 mm a 80 mm/s
#define FILA_MAX          8     // peças acompanhadas ao mesmo tempo

// --------------------------------------------------------- manutenção
#define INTERVALO_PREVENTIVA_M  50    // metros rodados entre manutenções (curto, para a oficina)
#define VIB_FATOR_ALERTA_X10    16    // preditiva: alerta com 1,6 vez a vibração de referência
#define VIB_FATOR_CRITICO_X10   30    // preditiva: para a esteira com 3,0 vezes
#define VIB_JANELAS_SEGUIDAS    3     // janelas de 0,5 s acima do limite para confirmar

// ------------------------------------------------------------- diversos
#define SERIAL_BAUD       115200
#define DEBOUNCE_BOTAO_MS 30
#define DEBOUNCE_SENSOR_MS 4
#define DESLIGA_MOTORES_MS 10000  // parado por este tempo, os drivers são desligados

// estados da máquina (ficam aqui para a IDE do Arduino enxergar o tipo antes das funções)
enum Estado : uint8_t { PARADO, RODANDO, FALHA, EMERGENCIA };
enum Falha : uint8_t { SEM_FALHA = 0, F1_PECA_TRAVADA = 1, F2_FILA_CHEIA = 2, F3_VIBRACAO = 3 };

#endif

// =====================================================================
//  ESTEIRA DIDÁTICA COM DESVIADOR - projeto "Automação em Movimento"
//
//  Arduino UNO + CNC Shield V3 + 2 DRV8825 + 2 motores NEMA 17
//    eixo X do shield = correia      eixo Y do shield = palheta
//
//  O que faz:
//    - move a correia com rampa de partida e de parada;
//    - lê dois sensores IR: o de baixo vê qualquer peça, o de cima só as altas;
//    - acompanha cada peça pela posição da correia e abre a palheta para as altas;
//    - no modo câmera, quem decide é o notebook (programa visao_esteira.py);
//    - conta peças, mede o comprimento delas e os metros rodados;
//    - demonstra manutenção corretiva (falhas), preventiva (metros rodados)
//      e preditiva (vibração, com MPU6050 opcional).
//
//  Bibliotecas: só as que já vêm com a IDE (EEPROM e Wire).
//  Monitor serial: 115200 baud. Envie ? para ver os comandos.
// =====================================================================
#include <Arduino.h>
#include <EEPROM.h>
#include <util/atomic.h>
#include <util/delay.h>
#include "config.h"
#include "Rastreio.h"
#include "Entradas.h"
#if USAR_MPU6050
#include "Vibracao.h"
Vibracao vib;
#endif

// ----------------------------------------------- constantes calculadas
const float PASSOS_POR_MM = (PASSOS_POR_VOLTA * (float)MICROPASSO) / (3.14159265f * (float)DIAMETRO_EFETIVO_MM);
const uint32_t PASSOS_POR_METRO = (uint32_t)(PASSOS_POR_MM * 1000.0f + 0.5f);
const int16_t PALHETA_PASSOS = (int16_t)(((int32_t)PASSOS_POR_VOLTA * MICROPASSO * PALHETA_GRAUS) / 360);
const int16_t PALHETA_HOME_PASSOS = (int16_t)(((int32_t)PASSOS_POR_VOLTA * MICROPASSO * PALHETA_HOME_GRAUS) / 360);
const int16_t POS_FECHADA = PALHETA_FOLGA_PASSOS;
const int16_t POS_ABERTA = PALHETA_FOLGA_PASSOS + PALHETA_PASSOS;
const uint16_t VEL_PISO_SPS = 150;                 // abaixo disso a correia para
const uint16_t ACEL_SPS_POR_TICK = (uint16_t)(ACEL_MM_S2 * PASSOS_POR_MM * 0.004f + 0.5f);   // tick de 4 ms

static inline uint32_t mm2p(float mm) { return (uint32_t)(mm * PASSOS_POR_MM + 0.5f); }
static inline uint16_t mm_s2sps(uint16_t v) { return (uint16_t)(v * PASSOS_POR_MM + 0.5f); }

// =====================================================================
//  CORREIA: Timer1 gera os pulsos de passo, sem tremor
// =====================================================================
volatile uint32_t gPosCorreia = 0;        // passos dados desde que ligou
volatile uint16_t gPeriodoCorreia = 65535; // contagem do Timer1 entre passos (0,5 us cada)
uint16_t velAtualSps = 0, velAlvoSps = 0;

ISR(TIMER1_COMPA_vect) {
  PORTD |= _BV(PIN_STEP_CORREIA);
  OCR1A = gPeriodoCorreia;
  gPosCorreia++;
  _delay_us(1);                            // o DRV8825 pede pulso de 1,9 us ou mais
  PORTD &= ~_BV(PIN_STEP_CORREIA);
}

void correiaIniciar() {
  pinMode(PIN_STEP_CORREIA, OUTPUT);
  pinMode(PIN_DIR_CORREIA, OUTPUT);
  digitalWrite(PIN_DIR_CORREIA, INVERTER_CORREIA ? LOW : HIGH);
  TCCR1A = 0;
  TCCR1B = _BV(WGM12) | _BV(CS11);         // modo CTC, 2 MHz
  OCR1A = 65535;
  TIMSK1 = 0;
}

uint32_t correiaPos() {
  uint32_t p;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { p = gPosCorreia; }
  return p;
}

void correiaPararJa() {                    // sem rampa: falha e emergência
  TIMSK1 &= ~_BV(OCIE1A);
  velAtualSps = 0;
  velAlvoSps = 0;
}

void correiaRampa() {                      // chamada a cada 4 ms
  if (velAtualSps < velAlvoSps) {
    velAtualSps = (velAtualSps < VEL_PISO_SPS) ? VEL_PISO_SPS : velAtualSps + ACEL_SPS_POR_TICK;
    if (velAtualSps > velAlvoSps) velAtualSps = velAlvoSps;
  } else if (velAtualSps > velAlvoSps) {
    velAtualSps = (velAtualSps > velAlvoSps + ACEL_SPS_POR_TICK) ? velAtualSps - ACEL_SPS_POR_TICK : velAlvoSps;
    if (velAtualSps < VEL_PISO_SPS) velAtualSps = (velAlvoSps == 0) ? 0 : VEL_PISO_SPS;
  }
  if (velAtualSps == 0) {
    TIMSK1 &= ~_BV(OCIE1A);
    return;
  }
  uint16_t per = (uint16_t)(2000000UL / velAtualSps - 1);
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { gPeriodoCorreia = per; }
  if (!(TIMSK1 & _BV(OCIE1A))) {           // estava parada: liga o timer
    TCNT1 = 0;
    OCR1A = per;
    TIFR1 = _BV(OCF1A);
    TIMSK1 |= _BV(OCIE1A);
  }
}

// =====================================================================
//  PALHETA: Timer2 gera os passos, com rampa em tabela
// =====================================================================
volatile int16_t gPalPos = 0;              // posição em micropassos (0 = no batente)
volatile uint16_t gPalRestam = 0, gPalFeitos = 0;
volatile int8_t gPalDir = 1;
volatile uint8_t gPalLenta = 0;
uint8_t gRampa[PALHETA_RAMPA_PASSOS];      // valores de OCR2A (125 kHz / velocidade - 1)
const uint8_t OCR_HOME = (uint8_t)(125000UL / PALHETA_VEL_HOME_SPS - 1);

ISR(TIMER2_COMPA_vect) {
  if (gPalRestam == 0) {
    TIMSK2 &= ~_BV(OCIE2A);
    return;
  }
  PORTD |= _BV(PIN_STEP_PALHETA);
  gPalPos += gPalDir;
  gPalRestam--;
  gPalFeitos++;
  uint16_t k = (gPalFeitos < gPalRestam) ? gPalFeitos : gPalRestam;   // acelera no começo, freia no fim
  if (k >= PALHETA_RAMPA_PASSOS) k = PALHETA_RAMPA_PASSOS - 1;
  OCR2A = gPalLenta ? OCR_HOME : gRampa[k];
  PORTD &= ~_BV(PIN_STEP_PALHETA);
}

void palhetaIniciar() {
  pinMode(PIN_STEP_PALHETA, OUTPUT);
  pinMode(PIN_DIR_PALHETA, OUTPUT);
  for (uint8_t k = 0; k < PALHETA_RAMPA_PASSOS; k++) {
    uint16_t v = PALHETA_VEL_MIN_SPS + (uint32_t)(PALHETA_VEL_MAX_SPS - PALHETA_VEL_MIN_SPS) * k / (PALHETA_RAMPA_PASSOS - 1);
    uint16_t ocr = (uint16_t)(125000UL / v - 1);
    gRampa[k] = (ocr > 255) ? 255 : (ocr < 20 ? 20 : (uint8_t)ocr);
  }
  TCCR2A = _BV(WGM21);                     // modo CTC
  TCCR2B = _BV(CS22) | _BV(CS20);          // 16 MHz / 128 = 125 kHz
  TIMSK2 = 0;
}

bool palhetaMovendo() { return TIMSK2 & _BV(OCIE2A); }

int16_t palhetaPos() {
  int16_t p;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { p = gPalPos; }
  return p;
}

void palhetaMover(int16_t passos, bool lenta) {
  if (passos == 0) return;
  bool abrindo = passos > 0;
  digitalWrite(PIN_DIR_PALHETA, (abrindo != (bool)INVERTER_PALHETA) ? HIGH : LOW);
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) {
    gPalDir = abrindo ? 1 : -1;
    gPalRestam = (uint16_t)(abrindo ? passos : -passos);
    gPalFeitos = 0;
    gPalLenta = lenta;
  }
  delayMicroseconds(5);                    // tempo do sinal DIR antes do primeiro passo
  TCNT2 = 0;
  OCR2A = lenta ? OCR_HOME : gRampa[0];
  TIFR2 = _BV(OCF2A);
  TIMSK2 |= _BV(OCIE2A);
}

void palhetaPararJa() {
  TIMSK2 &= ~_BV(OCIE2A);
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { gPalRestam = 0; }
}

// =====================================================================
//  ENTRADAS com filtro de repique
// =====================================================================
Filtro btnIniciar, btnParar, btnEmerg, senPresenca, senAlta;

bool sensorVe(const Filtro &f) { return SENSOR_ATIVO_BAIXO ? f.baixo() : !f.baixo(); }
bool emergenciaAtiva() { return USAR_EMERGENCIA && !btnEmerg.baixo(); }   // contato NF aberto = emergência

// =====================================================================
//  SINALIZAÇÃO: LEDs e buzzer, sem travar o programa
// =====================================================================
uint8_t bipRestam = 0;
uint16_t bipLigado = 80, bipDesligado = 80;
uint32_t bipT = 0;
bool bipOn = false;

void bipar(uint8_t n, uint16_t ligado, uint16_t desligado) {
  bipRestam = n; bipLigado = ligado; bipDesligado = desligado;
  bipOn = true; bipT = millis();
  digitalWrite(PIN_BUZZER, HIGH);
}

void buzzerAtualizar() {
  if (bipRestam == 0) return;
  uint32_t dt = millis() - bipT;
  if (bipOn && dt >= bipLigado) {
    digitalWrite(PIN_BUZZER, LOW);
    bipOn = false; bipT = millis();
    bipRestam--;
  } else if (!bipOn && dt >= bipDesligado && bipRestam > 0) {
    digitalWrite(PIN_BUZZER, HIGH);
    bipOn = true; bipT = millis();
  }
}

// =====================================================================
//  MEMÓRIA (EEPROM): metros rodados, manutenção e referência de vibração
// =====================================================================
struct Memoria {
  uint16_t marca;            // 0xE57A = dados válidos
  uint32_t odometroMm;       // total rodado
  uint32_t manutMm;          // odômetro na última manutenção preventiva
  uint32_t segundos;         // tempo com a correia ligada
  uint16_t nManut;           // quantas manutenções foram registradas
  uint16_t vibBase;          // vibração de referência (mg), 0 = não gravada
} mem;
uint32_t posBaseOdometro = 0;       // posição da correia que corresponde a mem.odometroMm
uint32_t odometroSalvo = 0;

uint32_t odometroMm() {
  uint32_t passos = correiaPos() - posBaseOdometro;
  return mem.odometroMm + (uint32_t)(((uint64_t)passos * 1000ULL) / PASSOS_POR_METRO);
}

void memoriaSalvar() {
  uint32_t pos = correiaPos();
  uint32_t passos = pos - posBaseOdometro;
  uint32_t mm = (uint32_t)(((uint64_t)passos * 1000ULL) / PASSOS_POR_METRO);
  mem.odometroMm += mm;
  posBaseOdometro += (uint32_t)(((uint64_t)mm * PASSOS_POR_METRO) / 1000ULL);   // guarda o resto
  odometroSalvo = mem.odometroMm;
  EEPROM.put(0, mem);                 // só regrava os bytes que mudaram
}

void memoriaCarregar() {
  EEPROM.get(0, mem);
  if (mem.marca != 0xE57A) {
    mem.marca = 0xE57A;
    mem.odometroMm = 0; mem.manutMm = 0; mem.segundos = 0; mem.nManut = 0; mem.vibBase = 0;
    EEPROM.put(0, mem);
  }
  odometroSalvo = mem.odometroMm;
}

// =====================================================================
//  ESTADO GERAL
// =====================================================================
Rastreio rastreio;
Estado estado = PARADO;
Falha falha = SEM_FALHA;
uint16_t velMmS = VEL_PADRAO_MM_S;
bool motoresLigados = false, palhetaReferenciada = false;
int8_t palhetaManual = -1;          // -1 = automática, 0 = fechada, 1 = aberta (só em teste)
bool alertaPreventiva = false, alertaPreditiva = false;
bool modoTesteSensores = false, modoGrafico = false;
bool modoVisao = VISAO_AO_LIGAR;     // true = quem classifica é a câmera do notebook
uint32_t tParou = 0, tTick = 0, tSegundo = 0, tPararApertado = 0;
uint8_t vibAcima = 0, vibCritico = 0, vibGravando = 0;
uint32_t vibSoma = 0;

const char *nomeEstado() {
  switch (estado) {
    case PARADO: return "PARADO";
    case RODANDO: return "RODANDO";
    case FALHA: return "FALHA";
    default: return "EMERGENCIA";
  }
}

void ajustarDistancias() {
  // a palheta precisa terminar de abrir antes de a peça chegar:
  // quanto mais rápida a correia, mais cedo vem o comando
  float antecipa = (float)velMmS * TEMPO_ABRIR_MS / 1000.0f;
  float abre = DIST_CONTATO_MM - MARGEM_ABRIR_MM - antecipa;
  if (abre < 20) abre = 20;
  rastreio.pAbre = mm2p(abre);
  rastreio.pFecha = mm2p(DIST_FECHA_MM);
  rastreio.pFim = mm2p(DIST_FIM_MM);
  rastreio.pCompMin = mm2p(COMP_MIN_PECA_MM);
  rastreio.pCompMax = mm2p(COMP_MAX_PECA_MM);
  rastreio.pEspacoMin = mm2p(ESPACO_BASE_MM + antecipa);
}

void motoresLigar(bool ligar) {
  digitalWrite(PIN_ENABLE, ligar ? LOW : HIGH);
  if (ligar && !motoresLigados) delay(5);
  if (!ligar) palhetaReferenciada = false;      // sem corrente a palheta pode sair do lugar
  motoresLigados = ligar;
}

// Espera a palheta terminar. Devolve false se a emergência for acionada.
bool palhetaEsperar(uint16_t limiteMs) {
  uint32_t t0 = millis();
  while (palhetaMovendo()) {
    btnEmerg.ler();
    if (emergenciaAtiva()) return false;
    if (millis() - t0 > limiteMs) { palhetaPararJa(); break; }
  }
  return true;
}

// Acha o zero: gira devagar contra o parafuso batente (o motor trava e pula passos, é esperado)
bool palhetaReferenciar() {
  Serial.println(F("Palheta: buscando o batente..."));
  palhetaMover(-PALHETA_HOME_PASSOS, true);
  if (!palhetaEsperar(4000)) return false;
  ATOMIC_BLOCK(ATOMIC_RESTORESTATE) { gPalPos = 0; }
  palhetaMover(PALHETA_FOLGA_PASSOS, false);
  if (!palhetaEsperar(1000)) return false;
  palhetaReferenciada = true;
  return true;
}

bool prepararMotores() {
  motoresLigar(true);
  if (!palhetaReferenciada) return palhetaReferenciar();
  return true;
}

void entrarEmergencia() {
  correiaPararJa();
  palhetaPararJa();
  motoresLigar(false);                           // corta a corrente dos motores
  estado = EMERGENCIA;
  memoriaSalvar();
  bipar(1, 700, 100);
  Serial.println(F("!!! EMERGENCIA: motores desligados. Solte o botao e aperte PARAR para rearmar."));
}

void entrarFalha(Falha f) {
  correiaPararJa();
  falha = f;
  estado = FALHA;
  memoriaSalvar();
  bipar(3, 150, 120);
  Serial.print(F("### FALHA F"));
  Serial.print((uint8_t)f);
  switch (f) {
    case F1_PECA_TRAVADA: Serial.println(F(": peca travada no sensor (ou duas pecas encostadas).")); break;
    case F2_FILA_CHEIA:   Serial.println(F(": pecas demais na esteira.")); break;
    case F3_VIBRACAO:     Serial.println(F(": vibracao muito acima da referencia.")); break;
    default: Serial.println();
  }
  Serial.println(F("    Manutencao corretiva: resolva a causa, retire as pecas e aperte PARAR."));
}

void iniciar() {
  if (estado != PARADO) return;
  palhetaManual = -1;
  modoTesteSensores = false;
  if (!prepararMotores()) { entrarEmergencia(); return; }
  ajustarDistancias();
  velAlvoSps = mm_s2sps(velMmS);
  estado = RODANDO;
  bipar(1, 80, 90);
  Serial.print(F(">> Correia ligada a "));
  Serial.print(velMmS);
  Serial.println(F(" mm/s"));
}

void parar() {
  velAlvoSps = 0;
  estado = PARADO;
  tParou = millis();
  memoriaSalvar();
  Serial.println(F(">> Correia parada"));
}

void manutencaoFeita() {
  memoriaSalvar();
  mem.manutMm = mem.odometroMm;
  mem.nManut++;
  EEPROM.put(0, mem);
  alertaPreventiva = false;
  bipar(2, 80, 90);
  Serial.print(F(">> Manutencao preventiva registrada (numero "));
  Serial.print(mem.nManut);
  Serial.println(F("). Contador de metros zerado."));
}

void relatorio() {
  uint32_t odo = odometroMm();
  uint32_t desde = odo - mem.manutMm;
  Serial.println(F("---------------- RELATORIO ----------------"));
  Serial.print(F("Estado: ")); Serial.println(nomeEstado());
  Serial.print(F("Velocidade ajustada: ")); Serial.print(velMmS); Serial.println(F(" mm/s"));
  Serial.println(modoVisao ? F("Classificacao: camera do notebook") : F("Classificacao: sensor de cima (altura)"));
  Serial.print(F("Pecas que seguiram reto: ")); Serial.println(rastreio.nBaixas);
  Serial.print(F("Pecas desviadas: ")); Serial.println(rastreio.nAltas);
  if (modoVisao) { Serial.print(F("Pecas sem resposta da camera: ")); Serial.println(rastreio.nSemResposta); }
  Serial.print(F("Pecas fora do espacamento: ")); Serial.println(rastreio.nEspacoCurto);
  Serial.print(F("Leituras descartadas como ruido: ")); Serial.println(rastreio.nRuido);
  Serial.print(F("Pecas na esteira agora: ")); Serial.println(rastreio.naFila());
  Serial.print(F("Total rodado: ")); Serial.print(odo / 1000.0f, 1); Serial.println(F(" m"));
  Serial.print(F("Tempo ligada: ")); Serial.print(mem.segundos / 60); Serial.println(F(" min"));
  Serial.print(F("Desde a ultima manutencao: ")); Serial.print(desde / 1000.0f, 1);
  Serial.print(F(" m de ")); Serial.print(INTERVALO_PREVENTIVA_M); Serial.println(F(" m"));
  Serial.print(F("Manutencoes registradas: ")); Serial.println(mem.nManut);
#if USAR_MPU6050
  Serial.print(F("Vibracao: ")); Serial.print(vib.presente ? vib.rms : 0);
  Serial.print(F(" mg, referencia ")); Serial.print(mem.vibBase); Serial.println(F(" mg"));
  if (!vib.presente) Serial.println(F("  (MPU6050 nao encontrado)"));
#endif
  Serial.println(F("-------------------------------------------"));
}

void ajuda() {
  Serial.println(F("Comandos:"));
  Serial.println(F("  i       iniciar a correia"));
  Serial.println(F("  p       parar / reconhecer falha / rearmar emergencia"));
  Serial.println(F("  v80     velocidade em mm/s (10 a 150)"));
  Serial.println(F("  r       relatorio"));
  Serial.println(F("  m       registrar manutencao preventiva feita"));
  Serial.println(F("  z       zerar contadores de pecas e limpar a fila"));
  Serial.println(F("  a / f   abrir / fechar a palheta (teste, com a correia parada)"));
  Serial.println(F("  h       referenciar a palheta no batente"));
  Serial.println(F("  t       teste dos sensores (mostra cada mudanca)"));
  Serial.println(F("  c       calibracao: anda 500 mm e para"));
  Serial.println(F("  x1 / x0 classificacao pela camera do notebook / pelo sensor de cima"));
  Serial.println(F("  d7 / s7 modo camera: desviar / seguir reto a peca numero 7"));
#if USAR_MPU6050
  Serial.println(F("  b       gravar a vibracao atual como referencia (correia ligada)"));
  Serial.println(F("  g       liga/desliga saida para o Plotter Serial"));
#endif
}

// Anda exatamente 500 mm para conferir o diâmetro efetivo do rolete
void calibrar() {
  if (estado != PARADO || velAtualSps != 0) { Serial.println(F("Pare a correia antes.")); return; }
  if (!prepararMotores()) { entrarEmergencia(); return; }
  Serial.println(F("Calibracao: marque a correia e meca quanto ela anda."));
  uint32_t alvo = correiaPos() + mm2p(500);
  uint32_t freia = alvo - mm2p(12);            // distância de frenagem a 40 mm/s
  velAlvoSps = mm_s2sps(40);
  uint32_t t = millis();
  while ((int32_t)(alvo - correiaPos()) > 0) {
    btnEmerg.ler(); btnParar.ler();
    if (emergenciaAtiva()) { entrarEmergencia(); return; }
    if (btnParar.desceu()) break;
    if ((int32_t)(freia - correiaPos()) <= 0) velAlvoSps = VEL_PISO_SPS;
    if (millis() - t >= 4) { t = millis(); correiaRampa(); }
  }
  correiaPararJa();
  tParou = millis();
  Serial.println(F("Andou 500 mm no calculo. Novo DIAMETRO_EFETIVO_MM = atual x (medido / 500)."));
}

// Troca quem classifica as peças. Linhas que começam com # são lidas pelo programa do notebook.
void definirModoVisao(bool ligar) {
  modoVisao = ligar;
  rastreio.usarSensorAlto = !ligar;
  Serial.println(ligar ? F("#X 1") : F("#X 0"));
  Serial.println(ligar ? F(">> Classificacao pela camera. Sem resposta a tempo, a peca segue reto.")
                       : F(">> Classificacao pelo sensor de cima."));
}

// =====================================================================
//  COMANDOS PELA SERIAL
// =====================================================================
char linha[10];
uint8_t linhaN = 0;
uint32_t linhaT = 0;

void executar(char *s) {
  char c = s[0];
  if (c >= 'A' && c <= 'Z') c += 32;
  switch (c) {
    case '?': ajuda(); break;
    case 'i': if (estado == PARADO) iniciar(); else Serial.println(F("So inicia a partir de PARADO.")); break;
    case 'p':
      if (estado == RODANDO) parar();
      else if (estado == FALHA) { falha = SEM_FALHA; rastreio.limpar(); estado = PARADO; tParou = millis(); Serial.println(F(">> Falha reconhecida.")); }
      else if (estado == EMERGENCIA && !emergenciaAtiva()) { rastreio.limpar(); estado = PARADO; tParou = millis(); Serial.println(F(">> Emergencia rearmada.")); }
      break;
    case 'v': {
      int v = atoi(s + 1);
      if (v < VEL_MIN_MM_S || v > VEL_MAX_MM_S) { Serial.println(F("Velocidade fora da faixa.")); break; }
      velMmS = v;
      ajustarDistancias();
      if (estado == RODANDO) velAlvoSps = mm_s2sps(velMmS);
      Serial.print(F(">> Velocidade: ")); Serial.print(velMmS); Serial.println(F(" mm/s"));
      break;
    }
    case 'r': relatorio(); break;
    case 'm': manutencaoFeita(); break;
    case 'z': rastreio.limpar(); rastreio.zerarContadores(); Serial.println(F(">> Contadores zerados.")); break;
    case 'a': case 'f':
      if (estado != PARADO) { Serial.println(F("Teste da palheta so com a correia parada.")); break; }
      if (!prepararMotores()) { entrarEmergencia(); break; }
      palhetaManual = (c == 'a') ? 1 : 0;
      tParou = millis();
      break;
    case 'h':
      if (estado != PARADO) break;
      motoresLigar(true);
      palhetaReferenciada = false;
      if (!palhetaReferenciar()) entrarEmergencia();
      tParou = millis();
      break;
    case 't':
      modoTesteSensores = !modoTesteSensores;
      Serial.println(modoTesteSensores ? F(">> Teste dos sensores ligado.") : F(">> Teste dos sensores desligado."));
      break;
    case 'c': calibrar(); break;
    case 'x':                                  // x1 = câmera, x0 = sensor, x = troca
      definirModoVisao(s[1] == '1' ? true : (s[1] == '0' ? false : !modoVisao));
      break;
    case 'd': case 's': {                      // resposta do notebook: d12 = desviar a peça 12
      if (!modoVisao) { Serial.println(F("Envie x1 para ligar o modo camera.")); break; }
      uint8_t id = (uint8_t)atoi(s + 1);
      int8_t r = rastreio.classificar(id, c == 'd', correiaPos());
      Serial.print(F("#R ")); Serial.print(id);
      Serial.println(r == CLASSIF_OK ? (c == 'd' ? F(" D") : F(" S")) : (r == CLASSIF_ATRASADA ? F(" ATRASADA") : F(" DESCONHECIDA")));
      break;
    }
#if USAR_MPU6050
    case 'b':
      if (estado != RODANDO) { Serial.println(F("Ligue a correia antes.")); break; }
      vibGravando = 10; vibSoma = 0;
      Serial.println(F(">> Medindo a vibracao por 5 s..."));
      break;
    case 'g': modoGrafico = !modoGrafico; break;
#endif
    default: break;
  }
}

void serialAtualizar() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      if (linhaN) { linha[linhaN] = 0; executar(linha); linhaN = 0; }
    } else if (linhaN < sizeof(linha) - 1) {
      linha[linhaN++] = c;
      linhaT = millis();
    }
  }
  // monitor serial configurado sem fim de linha: executa depois de 150 ms sem digitar
  if (linhaN && millis() - linhaT > 150) { linha[linhaN] = 0; executar(linha); linhaN = 0; }
}

// =====================================================================
//  RASTREAMENTO: liga os sensores à fila de peças e à palheta
// =====================================================================
void rastrear() {
  uint32_t pos = correiaPos();
  bool p = sensorVe(senPresenca), a = sensorVe(senAlta);
  uint16_t ev = rastreio.atualizar(pos, p, a);

  if (modoVisao) {
    // protocolo com o notebook: #P = peça nova, #M = medida, #T = ficou sem resposta
    if (ev & EV_NOVA_PECA) { Serial.print(F("#P ")); Serial.println(rastreio.idNova); }
    if (ev & EV_PECA_MEDIDA) {
      Serial.print(F("#M ")); Serial.print(rastreio.idMedida);
      Serial.print(' '); Serial.println(rastreio.ultimoComprimento / PASSOS_POR_MM, 0);
    }
    if (ev & EV_SEM_RESPOSTA) {
      Serial.print(F("#T ")); Serial.println(rastreio.idSemResposta);
      Serial.println(F("Aviso: a camera nao respondeu a tempo, a peca segue reto."));
    }
  } else if (ev & EV_PECA_MEDIDA) {
    Serial.print(rastreio.ultimaFoiAlta ? F("Peca ALTA de ") : F("Peca baixa de "));
    Serial.print(rastreio.ultimoComprimento / PASSOS_POR_MM, 0);
    Serial.println(rastreio.ultimaFoiAlta ? F(" mm: vai para a rampa") : F(" mm: segue reto"));
  }
  if (ev & EV_ESPACO_CURTO) {
    bipar(2, 40, 60);
    Serial.println(F("Aviso: peca perto demais da anterior, a separacao pode falhar."));
  }
  if (ev & (EV_SAIU_ALTA | EV_SAIU_BAIXA)) {
    Serial.print(F("  baixas=")); Serial.print(rastreio.nBaixas);
    Serial.print(F(" altas=")); Serial.println(rastreio.nAltas);
  }
  if (estado == RODANDO) {
    if (ev & EV_TRAVADA) entrarFalha(F1_PECA_TRAVADA);
    else if (ev & EV_FILA_CHEIA) entrarFalha(F2_FILA_CHEIA);
  }
}

void palhetaSeguir() {
  if (!motoresLigados || !palhetaReferenciada || palhetaMovendo()) return;
  bool aberta = (palhetaManual >= 0) ? (palhetaManual == 1) : rastreio.palhetaAberta(correiaPos());
  int16_t alvo = aberta ? POS_ABERTA : POS_FECHADA;
  int16_t pos = palhetaPos();
  if (pos != alvo) palhetaMover(alvo - pos, false);
}

#if USAR_MPU6050
void vibracaoAvaliar() {
  vib.atualizar();
  if (!vib.janelaNova) return;
  bool regime = (estado == RODANDO) && (velAtualSps == velAlvoSps);
  if (modoGrafico) {
    Serial.print(F("vib_mg:")); Serial.print(vib.rms);
    Serial.print(F(",alerta:")); Serial.print((uint32_t)mem.vibBase * VIB_FATOR_ALERTA_X10 / 10);
    Serial.print(F(",critico:")); Serial.println((uint32_t)mem.vibBase * VIB_FATOR_CRITICO_X10 / 10);
  }
  if (!regime) { vibAcima = vibCritico = 0; return; }
  if (vibGravando) {
    vibSoma += vib.rms;
    if (--vibGravando == 0) {
      mem.vibBase = (uint16_t)(vibSoma / 10);
      if (mem.vibBase == 0) mem.vibBase = 1;
      EEPROM.put(0, mem);
      alertaPreditiva = false;
      Serial.print(F(">> Referencia de vibracao gravada: ")); Serial.print(mem.vibBase); Serial.println(F(" mg"));
    }
    return;
  }
  if (mem.vibBase == 0) return;
  uint32_t x10 = (uint32_t)vib.rms * 10 / mem.vibBase;
  vibAcima = (x10 >= VIB_FATOR_ALERTA_X10) ? vibAcima + 1 : 0;
  vibCritico = (x10 >= VIB_FATOR_CRITICO_X10) ? vibCritico + 1 : 0;
  if (vibCritico >= VIB_JANELAS_SEGUIDAS) { vibCritico = 0; entrarFalha(F3_VIBRACAO); return; }
  if (vibAcima >= VIB_JANELAS_SEGUIDAS && !alertaPreditiva) {
    alertaPreditiva = true;
    bipar(2, 80, 90);
    Serial.print(F("Aviso (preditiva): vibracao em ")); Serial.print(vib.rms);
    Serial.print(F(" mg, referencia ")); Serial.print(mem.vibBase); Serial.println(F(" mg. Programe a inspecao."));
  }
  if (vibAcima == 0 && alertaPreditiva && x10 < 12) alertaPreditiva = false;   // voltou ao normal
}
#endif

void cadaSegundo() {
  uint32_t odo = odometroMm();
  if (estado == RODANDO) {
    mem.segundos++;
    if (odo - odometroSalvo >= 5000) memoriaSalvar();          // grava a cada 5 m
    if (!modoGrafico) {
      Serial.print(F("[RODANDO] ")); Serial.print((uint16_t)(velAtualSps / PASSOS_POR_MM + 0.5f));
      Serial.print(F(" mm/s | baixas ")); Serial.print(rastreio.nBaixas);
      Serial.print(F(" | altas ")); Serial.print(rastreio.nAltas);
      Serial.print(F(" | na esteira ")); Serial.print(rastreio.naFila());
      Serial.print(F(" | ")); Serial.print(odo / 1000.0f, 1); Serial.print(F(" m"));
#if USAR_MPU6050
      if (vib.presente) { Serial.print(F(" | vib ")); Serial.print(vib.rms); Serial.print(F(" mg")); }
#endif
      Serial.println();
    }
  }
  bool venceu = (odo - mem.manutMm) >= (uint32_t)INTERVALO_PREVENTIVA_M * 1000UL;
  if (venceu && !alertaPreventiva) {
    alertaPreventiva = true;
    bipar(2, 200, 150);
    Serial.print(F("Aviso (preventiva): ")); Serial.print(INTERVALO_PREVENTIVA_M);
    Serial.println(F(" m rodados. Limpar roletes, conferir a tensao da correia e os parafusos. Depois envie m."));
  }
}

void ledsAtualizar() {
  uint32_t t = millis();
  bool lento = (t / 500) & 1, rapido = (t / 125) & 1;
  digitalWrite(PIN_LED_VERDE, estado == RODANDO ? HIGH : (estado == PARADO ? lento : LOW));
  digitalWrite(PIN_LED_AMARELO, (alertaPreventiva || alertaPreditiva) ? lento : LOW);
  digitalWrite(PIN_LED_VERMELHO, estado == EMERGENCIA ? HIGH : (estado == FALHA ? rapido : LOW));
}

// =====================================================================
//  SETUP E LOOP
// =====================================================================
void setup() {
  pinMode(PIN_ENABLE, OUTPUT);
  digitalWrite(PIN_ENABLE, HIGH);              // motores desligados até alguém mandar iniciar
  pinMode(PIN_LED_VERDE, OUTPUT);
  pinMode(PIN_LED_AMARELO, OUTPUT);
  pinMode(PIN_LED_VERMELHO, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  btnIniciar.iniciar(PIN_BTN_INICIAR, DEBOUNCE_BOTAO_MS);
  btnParar.iniciar(PIN_BTN_PARAR, DEBOUNCE_BOTAO_MS);
  btnEmerg.iniciar(PIN_BTN_EMERGENCIA, 10);
  senPresenca.iniciar(PIN_SENSOR_PRESENCA, DEBOUNCE_SENSOR_MS);
  senAlta.iniciar(PIN_SENSOR_ALTA, DEBOUNCE_SENSOR_MS);
  correiaIniciar();
  palhetaIniciar();
  Serial.begin(SERIAL_BAUD);
  memoriaCarregar();
  ajustarDistancias();
  rastreio.usarSensorAlto = !modoVisao;
#if USAR_MPU6050
  vib.iniciar();
#endif
  Serial.println(F("\nEsteira didatica - Automacao em Movimento"));
  Serial.print(F("Passos por mm: ")); Serial.println(PASSOS_POR_MM, 2);
  Serial.println(F("Envie ? para ver os comandos. Aperte INICIAR para ligar."));
  tParou = millis();
  bipar(1, 60, 90);
}

void loop() {
  uint32_t agora = millis();

  // 1. entradas
  btnIniciar.ler(); btnParar.ler(); btnEmerg.ler(); senPresenca.ler(); senAlta.ler();
  if (emergenciaAtiva() && estado != EMERGENCIA) entrarEmergencia();
  serialAtualizar();

  if (modoTesteSensores && (senPresenca.mudou() || senAlta.mudou())) {
    Serial.print(F("Sensor de baixo: ")); Serial.print(sensorVe(senPresenca) ? F("VE") : F("livre"));
    Serial.print(F(" | sensor de cima: ")); Serial.println(sensorVe(senAlta) ? F("VE") : F("livre"));
  }

  // 2. máquina de estados
  switch (estado) {
    case PARADO:
      if (btnIniciar.desceu()) iniciar();
      // PARAR segurado por 3 s = manutenção preventiva feita (funciona sem computador)
      if (btnParar.desceu()) tPararApertado = agora;
      if (btnParar.baixo() && tPararApertado && agora - tPararApertado > 3000) { tPararApertado = 0; manutencaoFeita(); }
      if (!btnParar.baixo()) tPararApertado = 0;
      // parado há um tempo: desliga os drivers para os motores não esquentarem
      if (motoresLigados && velAtualSps == 0 && !palhetaMovendo() && agora - tParou > DESLIGA_MOTORES_MS) {
        motoresLigar(false);
        palhetaManual = -1;
      }
      break;
    case RODANDO:
      if (btnParar.desceu()) parar();
      break;
    case FALHA:
      if (btnParar.desceu()) { falha = SEM_FALHA; rastreio.limpar(); estado = PARADO; tParou = agora; Serial.println(F(">> Falha reconhecida.")); }
      break;
    case EMERGENCIA:
      if (!emergenciaAtiva() && btnParar.desceu()) { rastreio.limpar(); estado = PARADO; tParou = agora; Serial.println(F(">> Emergencia rearmada.")); }
      break;
  }

  // 3. peças e palheta (também durante a rampa de parada)
  if (estado == RODANDO || estado == PARADO) {
    rastrear();
    palhetaSeguir();
  }

  // 4. rampa da correia a cada 4 ms
  if (agora - tTick >= 4) {
    tTick = agora;
    if (estado == RODANDO || estado == PARADO) correiaRampa();
  }

  // 5. tarefas lentas
  if (agora - tSegundo >= 1000) { tSegundo = agora; cadaSegundo(); }
#if USAR_MPU6050
  vibracaoAvaliar();
#endif
  ledsAtualizar();
  buzzerAtualizar();
}

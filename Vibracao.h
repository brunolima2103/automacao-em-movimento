// =====================================================================
//  Vibração com o MPU6050 (opcional, USAR_MPU6050 = 1 no config.h)
//
//  Lê a aceleração 200 vezes por segundo, tira a parte constante
//  (gravidade) e calcula o valor eficaz (RMS) em janelas de 0,5 s.
//  Um rolamento ruim, um rolete desbalanceado ou a correia desalinhada
//  fazem esse número subir antes de a esteira parar: é a base da
//  manutenção preditiva.
//
//  Ligação: VCC em 5 V (módulo GY-521), GND, SDA em A4, SCL em A5.
//  Fixe o módulo na lateral, perto do rolete motriz.
// =====================================================================
#ifndef VIBRACAO_H
#define VIBRACAO_H

#include <Arduino.h>
#include <Wire.h>

class Vibracao {
 public:
  bool presente = false;
  uint16_t rms = 0;         // última janela, em milésimos de g
  bool janelaNova = false;  // fica true quando rms foi atualizado

  void iniciar() {
    Wire.begin();
    Wire.setClock(400000);
#if defined(WIRE_HAS_TIMEOUT)
    Wire.setWireTimeout(3000, true);   // não trava se o módulo for desconectado
#endif
    presente = _escrever(0x6B, 0x00)   // acorda
            && _escrever(0x1A, 0x01)   // filtro de 184 Hz
            && _escrever(0x1C, 0x00);  // faixa de 2 g: 16384 por g
    _prox = millis();
  }

  // Chame a cada volta do loop.
  void atualizar() {
    janelaNova = false;
    if (!presente) return;
    uint32_t agora = millis();
    if ((int32_t)(agora - _prox) < 0) return;
    _prox += 5;                                    // 200 amostras por segundo
    if ((int32_t)(agora - _prox) > 100) _prox = agora + 5;

    Wire.beginTransmission(0x68);
    Wire.write(0x3B);
    if (Wire.endTransmission(false) != 0) { _erros++; if (_erros > 50) presente = false; return; }
    if (Wire.requestFrom((uint8_t)0x68, (uint8_t)6) != 6) { _erros++; return; }
    _erros = 0;
    for (uint8_t i = 0; i < 3; i++) {
      int16_t v = (int16_t)((Wire.read() << 8) | Wire.read());
      _media[i] += ((int32_t)v * 64 - _media[i]) / 64;      // média lenta (64 = ponto fixo)
      int32_t d = v - _media[i] / 64;                        // parte que vibra
      if (d > 6000) d = 6000;
      if (d < -6000) d = -6000;
      _soma += (uint32_t)(d * d) / 3;
    }
    if (++_n >= 100) {                                       // janela de 0,5 s
      uint32_t m = _soma / _n;                               // média dos quadrados
      rms = (uint16_t)((_raiz(m) * 1000UL) / 16384UL);       // em mg
      _soma = 0;
      _n = 0;
      if (_descartar) _descartar--;                          // primeiras janelas: média ainda assentando
      else janelaNova = true;
    }
  }

  void reiniciarJanela() { _soma = 0; _n = 0; _descartar = 2; }

 private:
  int32_t _media[3] = {0, 0, 0};
  uint32_t _soma = 0, _prox = 0;
  uint8_t _n = 0, _erros = 0, _descartar = 4;

  bool _escrever(uint8_t reg, uint8_t val) {
    Wire.beginTransmission(0x68);
    Wire.write(reg);
    Wire.write(val);
    return Wire.endTransmission() == 0;
  }

  static uint32_t _raiz(uint32_t x) {          // raiz quadrada inteira
    uint32_t r = 0, b = 1UL << 30;
    while (b > x) b >>= 2;
    while (b) {
      if (x >= r + b) { x -= r + b; r = (r >> 1) + b; }
      else r >>= 1;
      b >>= 2;
    }
    return r;
  }
};

#endif

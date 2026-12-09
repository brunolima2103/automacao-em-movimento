// =====================================================================
//  Entrada digital com filtro de repique (botões e sensores)
//  Todas usam o resistor de pull-up interno: o pino lê HIGH solto e
//  LOW quando ligado ao GND.
// =====================================================================
#ifndef ENTRADAS_H
#define ENTRADAS_H

#include <Arduino.h>

struct Filtro {
  uint8_t pino;
  uint16_t ms;
  bool estado, bruto, anterior;
  uint32_t tMud;

  void iniciar(uint8_t p, uint16_t t) {
    pino = p;
    ms = t;
    pinMode(p, INPUT_PULLUP);
    estado = bruto = anterior = digitalRead(p);
    tMud = millis();
  }

  // Chame uma vez por volta do loop.
  void ler() {
    anterior = estado;
    bool b = digitalRead(pino);
    if (b != bruto) {                 // mudou: começa a contar o tempo
      bruto = b;
      tMud = millis();
    } else if (b != estado && (millis() - tMud) >= ms) {
      estado = b;                     // ficou estável: aceita
    }
  }

  bool baixo() const { return !estado; }                  // ligado ao GND
  bool desceu() const { return anterior && !estado; }     // acabou de ser apertado
  bool mudou() const { return anterior != estado; }
};

#endif

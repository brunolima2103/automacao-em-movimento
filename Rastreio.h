// =====================================================================
//  Rastreamento das peças na esteira
//
//  Não usa nada do Arduino: recebe a posição da correia (em passos do
//  motor) e a leitura dos dois sensores, e devolve o que aconteceu.
//  Por isso o mesmo arquivo é testado no computador (pasta "teste").
//
//  Ideia: cada peça que passa pelo sensor entra em uma fila com a posição
//  da correia naquele instante. Dali em diante, "quanto a peça andou" é a
//  posição atual menos a posição guardada. As decisões são tomadas por
//  distância, não por tempo.
//
//  Quem decide se a peça é desviada:
//    usarSensorAlto = true   o sensor de cima (peça alta = desviar)
//    usarSensorAlto = false  alguém de fora, pelo método classificar().
//                            É o modo câmera: o notebook vê a peça e avisa.
// =====================================================================
#ifndef RASTREIO_H
#define RASTREIO_H

#include <stdint.h>

#ifndef FILA_MAX
#define FILA_MAX 8
#endif

// o que aconteceu nesta chamada (bits, podem vir juntos)
enum : uint16_t {
  EV_NOVA_PECA     = 0x001,   // a frente de uma peça chegou ao sensor (número em idNova)
  EV_PECA_ALTA     = 0x002,   // o sensor de cima viu a peça: é alta
  EV_PECA_MEDIDA   = 0x004,   // a peça saiu do sensor: dados em idMedida e ultimoComprimento
  EV_SAIU_BAIXA    = 0x008,   // uma peça que seguiu reto chegou ao fim da esteira
  EV_SAIU_ALTA     = 0x010,   // uma peça foi desviada
  EV_ESPACO_CURTO  = 0x020,   // peça veio perto demais da anterior
  EV_TRAVADA       = 0x040,   // sensor tampado por tempo demais: peça travada
  EV_FILA_CHEIA    = 0x080,   // peças demais na esteira
  EV_SEM_RESPOSTA  = 0x100    // modo câmera: ninguém classificou a tempo (número em idSemResposta)
};

// resultado de classificar()
enum : int8_t { CLASSIF_OK = 1, CLASSIF_NAO_ACHOU = 0, CLASSIF_ATRASADA = -1 };

class Rastreio {
 public:
  // distâncias em passos da correia
  uint32_t pAbre = 0;      // frente da peça a desviar aqui: abre a palheta
  uint32_t pFecha = 0;     // frente da peça desviada aqui: fecha e conta
  uint32_t pFim = 0;       // frente da peça que segue reto aqui: conta
  uint32_t pCompMin = 0;   // menor que isso é ruído
  uint32_t pCompMax = 0;   // maior que isso é peça travada
  uint32_t pEspacoMin = 0; // espaçamento mínimo entre frentes

  bool usarSensorAlto = true;

  // contadores
  uint16_t nBaixas = 0, nAltas = 0, nEspacoCurto = 0, nRuido = 0, nSemResposta = 0;
  uint32_t ultimoComprimento = 0;   // passos, da última peça medida
  bool ultimaFoiAlta = false;
  uint8_t idNova = 0, idMedida = 0, idSemResposta = 0;

  void limpar() {
    _n = 0;
    _vendo = false;
    _temAnterior = false;
    _travadaAvisada = false;
    _ativa = -1;
  }

  void zerarContadores() { nBaixas = nAltas = nEspacoCurto = nRuido = nSemResposta = 0; }

  uint8_t naFila() const { return _n; }
  bool vendoPeca() const { return _vendo; }

  // Chame a cada volta do loop. pos = posição da correia em passos;
  // presenca / alta = true quando o sensor está vendo uma peça.
  uint16_t atualizar(uint32_t pos, bool presenca, bool alta) {
    uint16_t ev = 0;
    if (!usarSensorAlto) alta = false;  // modo câmera: o sensor de cima não decide
    if (alta) presenca = true;          // sensores desalinhados: o de cima também vale

    // 1. frente da peça chegou
    if (presenca && !_vendo) {
      _vendo = true;
      _travadaAvisada = false;
      _posVendo = pos;
      if (_n >= FILA_MAX) {
        ev |= EV_FILA_CHEIA;
        _ativa = -1;
      } else {
        // perto demais da anterior? O aviso só sai quando a peça for confirmada (item 2)
        _curtoNesta = _temAnterior && (uint32_t)(pos - _posAnterior) < pEspacoMin;
        if (++_proxId > 99) _proxId = 1;          // números de 1 a 99
        _fila[_n].pos0 = pos;
        _fila[_n].alta = false;
        _fila[_n].noSensor = true;
        _fila[_n].decidida = false;
        _fila[_n].id = _proxId;
        idNova = _proxId;
        _ativa = _n;
        _n++;
        ev |= EV_NOVA_PECA;
      }
    }

    // 2. enquanto a peça está no sensor
    if (_vendo) {
      uint32_t comp = pos - _posVendo;
      if (_ativa >= 0 && alta && !_fila[_ativa].alta) {
        _fila[_ativa].alta = true;
        ev |= EV_PECA_ALTA;
      }
      if (!presenca) {                  // a traseira passou
        _vendo = false;
        if (_ativa >= 0) {
          if (comp < pCompMin) {        // piscada do sensor: descarta
            _remover(_ativa);
            nRuido++;
          } else {
            if (_curtoNesta) { ev |= EV_ESPACO_CURTO; nEspacoCurto++; }
            _fila[_ativa].noSensor = false;
            if (usarSensorAlto) _fila[_ativa].decidida = true;
            ultimoComprimento = comp;
            ultimaFoiAlta = _fila[_ativa].alta;
            idMedida = _fila[_ativa].id;
            _posAnterior = _fila[_ativa].pos0;
            _temAnterior = true;
            ev |= EV_PECA_MEDIDA;
          }
          _ativa = -1;
        }
      } else if (comp > pCompMax && !_travadaAvisada) {
        _travadaAvisada = true;
        ev |= EV_TRAVADA;
      }
    }

    // 3. modo câmera: quem chegou ao ponto de abrir sem resposta segue reto
    if (!usarSensorAlto) {
      for (uint8_t i = 0; i < _n; i++) {
        if (!_fila[i].decidida && (uint32_t)(pos - _fila[i].pos0) >= pAbre) {
          _fila[i].decidida = true;
          nSemResposta++;
          idSemResposta = _fila[i].id;
          ev |= EV_SEM_RESPOSTA;
        }
      }
    }

    // 4. peças que já saíram da esteira
    for (int8_t i = 0; i < (int8_t)_n;) {
      uint32_t d = pos - _fila[i].pos0;
      uint32_t limite = _fila[i].alta ? pFecha : pFim;
      if (!_fila[i].noSensor && d >= limite) {
        if (_fila[i].alta) { nAltas++; ev |= EV_SAIU_ALTA; }
        else               { nBaixas++; ev |= EV_SAIU_BAIXA; }
        _remover(i);
      } else {
        i++;
      }
    }
    return ev;
  }

  // Modo câmera: marca a peça de número id como "desviar" ou "segue reto".
  // Só vale antes de a peça chegar ao ponto de abrir a palheta: uma resposta
  // atrasada é recusada, porque abrir a palheta em cima da peça seria pior.
  int8_t classificar(uint8_t id, bool desviar, uint32_t pos) {
    for (uint8_t i = 0; i < _n; i++) {
      if (_fila[i].id != id) continue;
      if (_fila[i].decidida || (uint32_t)(pos - _fila[i].pos0) >= pAbre) return CLASSIF_ATRASADA;
      _fila[i].alta = desviar;
      _fila[i].decidida = true;
      return CLASSIF_OK;
    }
    return CLASSIF_NAO_ACHOU;
  }

  // A palheta deve estar aberta agora?
  bool palhetaAberta(uint32_t pos) const {
    for (uint8_t i = 0; i < _n; i++) {
      if (!_fila[i].alta) continue;
      uint32_t d = pos - _fila[i].pos0;
      if (d >= pAbre && d < pFecha) return true;
    }
    return false;
  }

  // Distância já percorrida pela peça i da fila (0 = a mais antiga), em passos
  uint32_t distancia(uint8_t i, uint32_t pos) const { return pos - _fila[i].pos0; }
  bool ehAlta(uint8_t i) const { return _fila[i].alta; }

 private:
  struct Peca {
    uint32_t pos0;     // posição da correia quando a frente chegou ao sensor
    bool alta;         // vai ser desviada
    bool noSensor;     // ainda passando pelo sensor
    bool decidida;     // a classificação já está fechada
    uint8_t id;        // número da peça (1 a 99)
  };
  Peca _fila[FILA_MAX];
  uint8_t _n = 0;
  uint8_t _proxId = 0;
  int8_t _ativa = -1;          // índice da peça que está no sensor
  bool _vendo = false;
  bool _travadaAvisada = false;
  bool _temAnterior = false;
  bool _curtoNesta = false;
  uint32_t _posVendo = 0;
  uint32_t _posAnterior = 0;

  void _remover(int8_t i) {
    for (int8_t k = i; k < (int8_t)_n - 1; k++) _fila[k] = _fila[k + 1];
    _n--;
    if (_ativa > i) _ativa--;
    else if (_ativa == i) _ativa = -1;
  }
};

#endif

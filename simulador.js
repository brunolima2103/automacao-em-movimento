(function (root) {
  'use strict';
  const CONFIG = Object.freeze({ speed: 80, min: 10, max: 150, accel: 200, contact: 125, margin: 10, opening: .25, close: 270, end: 320, maxLength: 80, maxQueue: 8, preventive: 50 });
  class Esteira {
    constructor() {
      this.state = 'PARADO'; this.speed = CONFIG.speed; this.actualSpeed = 0;
      this.distance = 0; this.serviceAt = 0; this.services = 0;
      this.pieces = []; this.nextId = 0; this.straight = 0; this.diverted = 0; this.timeouts = 0;
      this.pallets = {azul:[],vermelha:[],verde:[]}; this.palletCounts = {azul:0,vermelha:0,verde:0}; this.palletRevision = 0;
      this.mode = 'sensores'; this.cameraAuto = true; this.divertColor = 'vermelha';
      this.mpu = false; this.vibration = 1; this.prediction = false;
      this.vibWindow = 0; this.vibHigh = 0; this.vibCritical = 0;
      this.emergencyLatched = false; this.fault = 0; this.blocked = false; this.blockedDistance = 0;
      this.gate = false; this.manualGate = null; this.demo = true; this.feedDistance = 1e9; this.feedIndex = 0;
      this.events = []; this.revision = 0; this.lastFunction = 'setup'; this.elapsed = 0;
      this.log('Esteira didática · simulação educacional. Envie ? para ver os comandos.', 'setup');
    }
    get openAt() { return Math.max(20, CONFIG.contact - CONFIG.margin - this.speed * CONFIG.opening); }
    get gap() { return 220 + this.speed * CONFIG.opening; }
    get preventive() { return this.distance - this.serviceAt >= CONFIG.preventive; }
    get sensorLow() { return this.blocked || this.pieces.some(p => p.x >= 0 && p.x < p.length); }
    get sensorHigh() { return this.pieces.some(p => p.x >= 0 && p.x < p.length && p.high); }
    get tracked() { return this.pieces.filter(p => p.detected).length; }
    log(text, fn) {
      this.events.push({ text, time: this.elapsed, fn: fn || this.lastFunction });
      if (this.events.length > 160) this.events.shift();
      if (fn) this.lastFunction = fn;
      this.revision++;
    }
    start() {
      if (this.state !== 'PARADO' || this.emergencyLatched) { this.log('Só inicia a partir de PARADO, com a emergência liberada.'); return false; }
      this.state = 'RODANDO'; this.manualGate = null;
      this.log('>> Correia ligada a ' + this.speed + ' mm/s', 'iniciar'); return true;
    }
    stop() {
      if (this.state === 'EMERGENCIA') {
        if (this.emergencyLatched) { this.log('Solte o botão de emergência antes de rearmar.', 'entrarEmergencia'); return; }
        this.clearPieces(); this.state = 'PARADO'; this.log('>> Emergência rearmada. Aperte INICIAR.', 'executar');
      } else if (this.state === 'FALHA') {
        this.clearPieces(); this.state = 'PARADO'; this.fault = 0;
        this.log('>> Falha reconhecida. Aperte INICIAR.', 'executar');
      } else if (this.state === 'RODANDO') {
        this.state = 'PARADO'; this.log('>> Correia parada com rampa.', 'parar');
      }
    }
    emergency() {
      if (this.emergencyLatched) {
        this.emergencyLatched = false;
        this.log('>> Botão liberado. Aperte PARAR para rearmar.', 'entrarEmergencia');
      } else {
        this.emergencyLatched = true; this.state = 'EMERGENCIA'; this.actualSpeed = 0;
        this.log('!!! EMERGÊNCIA: motores desligados. Solte o botão e aperte PARAR para rearmar.', 'entrarEmergencia');
      }
    }
    fail(n) {
      if (this.state !== 'RODANDO') return false;
      this.state = 'FALHA'; this.fault = n; this.actualSpeed = 0;
      const cause = {1:'peça travada no sensor',2:'peças demais na esteira',3:'vibração muito acima da referência'}[n];
      this.log('### FALHA F' + n + ': ' + cause + '. Retire as peças, corrija a causa e aperte PARAR.', 'entrarFalha'); return true;
    }
    inject(n) {
      if (this.state !== 'RODANDO') { this.log('Inicie a correia para provocar a falha.'); return; }
      if (n === 1) { this.blocked = true; this.blockedDistance = 0; this.log('Sensor de presença bloqueado. F1 ocorre após mais de 80 mm de avanço.', 'rastrear'); }
      if (n === 2) { this.log('Injeção didática: 9 leituras de peças na fila de capacidade 8.', 'rastrear'); this.fail(2); }
      if (n === 3) {
        if (!this.mpu) { this.log('Ative o MPU6050 simulado para testar F3. No firmware, USAR_MPU6050 = 1.'); return; }
        this.vibration = 3.2; this.log('Vibração simulada ajustada a 3,2×. Aguardando 3 janelas de 0,5 s em regime.', 'vibracaoAvaliar');
      }
    }
    clearPieces() { this.pieces = []; this.blocked = false; this.blockedDistance = 0; this.gate = false; this.manualGate = null; }
    collect(p) {
      const color = this.pallets[p.color] ? p.color : 'azul';
      this.pallets[color].push({id:p.id,high:p.high,color,divert:p.divert});
      if (this.pallets[color].length > 24) this.pallets[color].shift();
      this.palletCounts[color]++; this.palletRevision++;
    }
    emptyPallets() {
      this.pallets = {azul:[],vermelha:[],verde:[]}; this.palletCounts = {azul:0,vermelha:0,verde:0}; this.palletRevision++;
    }
    setSpeed(v) {
      if (!Number.isInteger(v) || v < CONFIG.min || v > CONFIG.max) { this.log('Velocidade fora da faixa: use 10 a 150 mm/s.'); return false; }
      this.speed = v; this.log('>> Velocidade: ' + v + ' mm/s. Abrir a ' + this.openAt.toFixed(1) + ' mm do sensor.', 'ajustarDistancias'); return true;
    }
    setMode(mode) {
      this.mode = mode === 'camera' ? 'camera' : 'sensores';
      this.log(this.mode === 'camera' ? '#X 1 · Classificação pela câmera. Sem resposta a tempo, a peça segue reto.' : '#X 0 · Classificação pelo sensor de cima.', 'definirModoVisao');
    }
    feedNext() {
      const seq = [[false,'azul'],[true,'vermelha'],[false,'verde'],[true,'azul'],[false,'vermelha'],[true,'verde']];
      const [h, c] = seq[this.feedIndex++ % seq.length]; return this.addPiece(h, c);
    }
    addPiece(high, color) {
      if (this.pieces.length >= 40) { this.log('Limite visual de 40 peças. Aguarde a saída ou retire as peças.'); return null; }
      const x = Math.min(-145, ...this.pieces.map(p => p.x - this.gap));
      const p = { id: 0, high: !!high, color: color || (high ? 'vermelha' : 'azul'), x, length: 35, detected:false, measured:false, decided:false, divert:false, timeout:false };
      this.pieces.push(p); return p;
    }
    classify(id, divert) {
      if (this.mode !== 'camera') { this.log('Envie x1 para ligar o modo câmera.'); return false; }
      const p = this.pieces.find(p => p.id === id && p.detected);
      if (!p) { this.log('#R ' + id + ' DESCONHECIDA', 'rastrear'); return false; }
      if (p.decided || p.x >= this.openAt) { this.log('#R ' + id + ' ATRASADA', 'rastrear'); return false; }
      p.decided = true; p.divert = divert; this.log('#R ' + id + (divert ? ' D' : ' S'), 'rastrear'); return true;
    }
    maintain() { this.serviceAt = this.distance; this.services++; this.log('>> Manutenção preventiva registrada (número ' + this.services + '). Contador de manutenção zerado.', 'manutencaoFeita'); }
    advanceMaintenance() { this.distance = Math.max(this.distance, this.serviceAt + 49.8); this.log('Atalho didático: odômetro avançado até 49,8 m desde a manutenção. O aviso aparece em 50 m.', 'cadaSegundo'); }
    tick(dt) {
      if (!Number.isFinite(dt) || dt <= 0) return;
      // Small substeps preserve sensor edges even when the visual frame takes longer.
      while (dt > .000001) { const step = Math.min(dt,.02); this._step(step); dt -= step; }
    }
    _step(dt) {
      this.elapsed += dt;
      const target = this.state === 'RODANDO' ? this.speed : 0;
      this.actualSpeed += Math.sign(target - this.actualSpeed) * Math.min(Math.abs(target - this.actualSpeed), CONFIG.accel * dt);
      const dx = this.actualSpeed * dt;
      const wasDue = this.preventive; this.distance += dx / 1000;
      if (!wasDue && this.preventive) this.log('Aviso (preventiva): 50 m rodados. Limpar roletes, conferir tensão da correia e parafusos. Depois envie m.', 'cadaSegundo');
      if (this.state === 'RODANDO' && this.demo) {
        this.feedDistance += dx;
        if (this.feedDistance >= this.gap) { this.feedDistance = 0; this.feedNext(); }
      }
      if (this.blocked && this.state === 'RODANDO') {
        this.blockedDistance += dx;
        if (this.blockedDistance > CONFIG.maxLength) { this.fail(1); return; }
      }
      if (this.state === 'RODANDO' || this.state === 'PARADO') {
        for (const p of this.pieces) {
          p.x += dx;
          if (p.x >= 0 && !p.detected) {
            if (this.tracked >= CONFIG.maxQueue) { this.fail(2); return; }
            p.id = this.nextId = this.nextId % 99 + 1; p.detected = true;
            this.log('#P ' + p.id + ' · Sensor de presença detectou uma peça.', 'rastrear');
            if (this.mode === 'sensores') p.divert = p.high;
          }
          if (p.detected && p.x >= p.length && !p.measured) {
            p.measured = true;
            this.log('#M ' + p.id + ' ' + p.length + ' mm', 'rastrear');
            if (this.mode === 'sensores') {
              p.decided = true;
              this.log(p.high ? 'Peça ALTA: vai para a rampa.' : 'Peça baixa: segue reto.', 'rastrear');
            } else if (this.cameraAuto && p.x < this.openAt) this.classify(p.id, p.color === this.divertColor);
          }
          if (this.mode === 'camera' && p.detected && !p.decided && p.x >= this.openAt) {
            p.decided = true; p.divert = false; p.timeout = true; this.timeouts++;
            this.log('#T ' + p.id + ' · Câmera sem resposta a tempo: a peça segue reto.', 'rastrear');
          }
        }
        this.pieces = this.pieces.filter(p => {
          if (p.measured && p.x >= (p.divert ? CONFIG.close : CONFIG.end)) {
            if (p.divert) this.diverted++; else this.straight++;
            this.collect(p);
            this.log('Peça ' + p.id + ' saiu: ' + (p.divert ? 'rampa lateral' : 'saída reta') + '.', 'rastrear'); return false;
          }
          return true;
        });
        this.gate = this.manualGate !== null ? this.manualGate : this.pieces.some(p => p.divert && p.detected && p.x >= this.openAt && p.x < CONFIG.close);
      }
      if (this.mpu && this.state === 'RODANDO' && Math.abs(this.actualSpeed - this.speed) < .01) {
        this.vibWindow += dt;
        if (this.vibWindow >= .5) {
          this.vibWindow -= .5;
          this.vibHigh = this.vibration >= 1.6 ? this.vibHigh + 1 : 0;
          this.vibCritical = this.vibration >= 3 ? this.vibCritical + 1 : 0;
          if (this.vibCritical >= 3) { this.vibCritical = 0; this.fail(3); }
          else if (this.vibHigh >= 3 && !this.prediction) { this.prediction = true; this.log('Aviso (preditiva): vibração acima de 1,6× da referência. Programe a inspeção.', 'vibracaoAvaliar'); }
          if (this.vibration < 1.2) this.prediction = false;
        }
      } else { this.vibWindow = 0; this.vibHigh = 0; this.vibCritical = 0; }
    }
    command(input) {
      const s = String(input).trim().toLowerCase();
      if (!s) return;
      this.log('> ' + s);
      if (s === 'i') return this.start();
      if (s === 'p') return this.stop();
      if (s === '?') return this.log('i iniciar | p parar/rearmar | v80 velocidade | r relatório | m manutenção | z zerar peças | a/f palheta | h referência | t sensores | c calibração | x1/x0 câmera | d12/s12 classificar | b referência de vibração | g gráfico');
      if (/^v\d+$/.test(s)) return this.setSpeed(Number(s.slice(1)));
      if (s === 'x' || s === 'x0' || s === 'x1') return this.setMode(s === 'x0' || (s === 'x' && this.mode === 'camera') ? 'sensores' : 'camera');
      if (/^[ds]\d{1,2}$/.test(s)) return this.classify(Number(s.slice(1)), s[0] === 'd');
      if (s === 'r') return this.log('Estado: ' + this.state + ' | ' + this.speed + ' mm/s | retas ' + this.straight + ' | desviadas ' + this.diverted + ' | fila ' + this.tracked + ' | ' + this.distance.toFixed(2) + ' m | sem resposta ' + this.timeouts, 'relatorio');
      if (s === 'm') return this.maintain();
      if (s === 'z') { this.clearPieces(); this.emptyPallets(); this.straight = this.diverted = this.timeouts = 0; return this.log('>> Contadores de peças e paletes zerados. Odômetro preservado.', 'executar'); }
      if (s === 'a' || s === 'f' || s === 'h') {
        if (this.state !== 'PARADO') return this.log('Teste da palheta só com a correia parada.');
        this.manualGate = s === 'a'; this.gate = this.manualGate; return this.log(s === 'h' ? '>> Referência da palheta simulada.' : '>> Palheta ' + (this.gate ? 'aberta.' : 'fechada.'), 'palhetaSeguir');
      }
      if (s === 't') return this.log('Sensor de baixo: ' + (this.sensorLow ? 'VÊ' : 'livre') + ' | sensor de cima: ' + (this.sensorHigh ? 'VÊ' : 'livre'), 'loop');
      if (s === 'c') return this.log('Calibração física: meça o avanço real na bancada e ajuste DIAMETRO_EFETIVO_MM em config.h. A simulação usa 26,5 mm.', 'calibrar');
      if (s === 'b' || s === 'g') {
        if (!this.mpu) return this.log('Ative o MPU6050 simulado. No firmware, configure USAR_MPU6050 = 1.');
        if (s === 'b') { if (this.state !== 'RODANDO') return this.log('Ligue a correia antes.'); return this.log('Referência normalizada: 1,0×. Nesta simulação, a referência é fixa.', 'vibracaoAvaliar'); }
        return this.log('Gráfico de vibração disponível no painel de manutenção.', 'vibracaoAvaliar');
      }
      this.log('Comando inválido. Envie ? para ver a ajuda.');
    }
  }
  const api = { Esteira, CONFIG };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EsteiraSim = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ESTEIRA DIDÁTICA - separação por visão computacional (roda no notebook)

A webcam olha a correia de cima, perto do sensor de presença. O Arduino avisa
quando uma peça chega ("#P 7"), este programa olha a imagem, decide e responde
("d7" = desviar para a rampa, "s7" = seguir reto). O tempo certo de abrir a
palheta continua sendo contado pelo Arduino, pela posição da correia.

Instalar (uma vez):   py -m pip install opencv-python pyserial
Rodar:                py visao_esteira.py --porta COM5
Só testar a câmera:   py visao_esteira.py --simular

Teclas na janela:
  F  grava o fundo (esteira vazia)           R  marca a área de interesse
  D  a peça que está na imagem é exemplo de DESVIAR
  S  a peça que está na imagem é exemplo de SEGUIR RETO
  Z  apaga os exemplos                       M  troca o modo (cor, tamanho, marcador)
  ESPAÇO  liga e desliga a correia           Q ou ESC  sai
"""
import argparse
import csv
import json
import math
import os
import queue
import sys
import threading
import time
from collections import Counter, deque

import cv2
import numpy as np

AQUI = os.path.dirname(os.path.abspath(__file__))
ARQ_CONFIG = os.path.join(AQUI, "visao_config.json")

PADRAO = {
    "camera": 0,             # número da webcam (0 = a primeira)
    "largura": 640,
    "altura": 480,
    "roi": None,             # [x, y, largura, altura] da área de interesse; None = imagem toda
    "modo": "cor",           # "cor", "tamanho" ou "marcador"
    "limiar_fundo": 32,      # diferença mínima para um ponto contar como peça (0 a 255)
    "area_minima": 500,      # menor mancha, em pontos, que conta como peça
    "atraso_ms": 60,         # espera depois do aviso do Arduino, para a peça entrar na imagem
    "votos": 5,              # quantas imagens votam em cada decisão
    "janela_ms": 450,        # prazo para juntar os votos
    "distancia_max": 70,     # modo cor: acima disso a cor é "desconhecida"
    "desconhecida_desvia": False,
    "exemplos": [],          # [{"decisao": "desviar"|"seguir", "hsv": [h, s, v], "area": 1234}]
    "marcadores_desviar": [],  # modo marcador: números dos marcadores ArUco que vão para a rampa
}
MODOS = ["cor", "tamanho", "marcador"]


def carregar_config(caminho=ARQ_CONFIG):
    cfg = dict(PADRAO)
    if os.path.exists(caminho):
        try:
            with open(caminho, encoding="utf-8") as fh:
                cfg.update(json.load(fh))
        except (OSError, ValueError) as e:
            print("Aviso: não consegui ler", caminho, "-", e)
    return cfg


def salvar_config(cfg, caminho=ARQ_CONFIG):
    with open(caminho, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2, ensure_ascii=False)


# =====================================================================
#  CLASSIFICADOR: acha a peça na imagem e diz se ela deve ser desviada
# =====================================================================
class Resultado:
    def __init__(self, tem_peca=False, classe="nada", desviar=False, confianca=0.0, area=0, caixa=None, contorno=None,
                 hsv=None, mascara=None):
        self.tem_peca, self.classe, self.desviar = tem_peca, classe, desviar
        self.confianca, self.area, self.caixa, self.contorno, self.hsv = confianca, area, caixa, contorno, hsv
        self.mascara = mascara               # tudo o que difere do fundo, no recorte


class Classificador:
    def __init__(self, cfg):
        self.cfg = cfg
        self.fundo = None            # imagem da esteira vazia, já recortada e suavizada
        self._trilhas = []           # manchas acompanhadas de uma imagem para a outra
        self._aruco = None
        if hasattr(cv2, "aruco") and hasattr(cv2.aruco, "ArucoDetector"):
            self._aruco = cv2.aruco.ArucoDetector(cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50))

    # ---------------------------------------------------------- recorte
    def recorte(self, img):
        r = self.cfg.get("roi")
        if not r:
            return img, (0, 0)
        x, y, w, h = [int(v) for v in r]
        x, y = max(0, x), max(0, y)
        return img[y:y + h, x:x + w], (x, y)

    def _suave(self, img):
        return cv2.GaussianBlur(img, (5, 5), 0)

    # ------------------------------------------------------------ fundo
    def definir_fundo(self, quadros):
        """Recebe algumas imagens da esteira vazia e guarda a mediana delas."""
        pilha = np.stack([self._suave(self.recorte(q)[0]) for q in quadros]).astype(np.uint8)
        self.fundo = np.median(pilha, axis=0).astype(np.uint8)

    def acompanhar_fundo(self, img, masc=None, taxa=0.03):
        """Acompanha devagar as mudanças de luz. Onde algo difere do fundo (máscara), ele não é tocado."""
        if self.fundo is None:
            return
        rec = self._suave(self.recorte(img)[0])
        if rec.shape != self.fundo.shape:
            return
        novo = cv2.addWeighted(self.fundo, 1 - taxa, rec, taxa, 0)
        if masc is not None and cv2.countNonZero(masc):
            perto = cv2.dilate(masc, np.ones((25, 25), np.uint8)) > 0
            novo[perto] = self.fundo[perto]
        self.fundo = novo

    # ------------------------------------------------------- segmentação
    def manchas(self, img):
        """Devolve (máscara de tudo o que difere do fundo, lista de (contorno, área)) no recorte."""
        rec, _ = self.recorte(img)
        if self.fundo is None or rec.shape != self.fundo.shape:
            return None, []
        suave = self._suave(rec)
        # a luz da sala muda: compara com o fundo já corrigido pelo ganho de brilho da imagem toda
        # (mediana, porque a peça ocupa só uma parte pequena da área)
        ganho = float(np.median((suave.sum(axis=2) + 3.0) / (self.fundo.sum(axis=2) + 3.0)))
        ganho = min(2.0, max(0.5, ganho))
        ref = cv2.convertScaleAbs(self.fundo, alpha=ganho)
        dif = cv2.absdiff(suave, ref).max(axis=2)
        _, masc = cv2.threshold(dif, int(self.cfg["limiar_fundo"]), 255, cv2.THRESH_BINARY)
        masc = cv2.morphologyEx(masc, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        masc = cv2.morphologyEx(masc, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
        conts, _ = cv2.findContours(masc, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        grandes = [(c, cv2.contourArea(c)) for c in conts]
        grandes = sorted([g for g in grandes if g[1] >= self.cfg["area_minima"]], key=lambda g: -g[1])[:4]
        return masc, grandes

    def _escolher(self, grandes, t):
        """Com mais de uma mancha na imagem, fica com a que apareceu por último: é a peça que acabou de chegar."""
        if not grandes:
            self._trilhas = [tr for tr in self._trilhas if t is None or t - tr["visto"] < 0.3]
            return None
        if t is None:
            return grandes[0]
        escolhida, nasc_escolhida = None, None
        for cont, area in grandes:
            m = cv2.moments(cont)
            cx, cy = m["m10"] / max(m["m00"], 1), m["m01"] / max(m["m00"], 1)
            perto = [tr for tr in self._trilhas if math.hypot(tr["x"] - cx, tr["y"] - cy) < 90]
            if perto:
                tr = min(perto, key=lambda q: math.hypot(q["x"] - cx, q["y"] - cy))
                tr.update(x=cx, y=cy, visto=t)
            else:
                tr = {"x": cx, "y": cy, "nasc": t, "visto": t}
                self._trilhas.append(tr)
            if nasc_escolhida is None or tr["nasc"] > nasc_escolhida:
                escolhida, nasc_escolhida = (cont, area), tr["nasc"]
        self._trilhas = [tr for tr in self._trilhas if t - tr["visto"] < 0.3]
        return escolhida

    def segmentar(self, img, t=None):
        """Devolve (máscara só da peça escolhida, contorno, área, máscara de tudo)."""
        masc, grandes = self.manchas(img)
        esc = self._escolher(grandes, t)
        if esc is None:
            return None, None, 0, masc
        so = np.zeros_like(masc)
        cv2.drawContours(so, [esc[0]], -1, 255, -1)
        return so, esc[0], esc[1], masc

    @staticmethod
    def cor_da_peca(rec, masc):
        """Cor típica da peça em HSV (matiz 0 a 179). Usa o miolo da mancha, longe das bordas e da sombra."""
        miolo = cv2.erode(masc, np.ones((7, 7), np.uint8))
        if cv2.countNonZero(miolo) < 50:
            miolo = masc
        hsv = cv2.cvtColor(rec, cv2.COLOR_BGR2HSV)[miolo > 0].astype(np.float32)
        if len(hsv) == 0:
            return None
        ang = hsv[:, 0] * (math.pi / 90.0)                    # matiz é um ângulo: média circular
        peso = hsv[:, 1] + 1.0
        h = math.atan2(float((np.sin(ang) * peso).sum()), float((np.cos(ang) * peso).sum())) * 90.0 / math.pi
        return [round(h % 180.0, 1), float(np.median(hsv[:, 1])), float(np.median(hsv[:, 2]))]

    @staticmethod
    def distancia_cor(a, b):
        """Quão diferentes são duas cores HSV. O matiz pesa menos em cores apagadas (branco, cinza, preto)."""
        dh = abs(a[0] - b[0])
        dh = min(dh, 180 - dh) * 2.0
        sat = min(a[1], b[1]) / 255.0
        return math.sqrt((dh * sat * 2.0) ** 2 + (0.6 * (a[1] - b[1])) ** 2 + (0.35 * (a[2] - b[2])) ** 2)

    # ----------------------------------------------------- classificação
    def classificar(self, img, t=None):
        modo = self.cfg["modo"]
        rec, (ox, oy) = self.recorte(img)
        masc, cont, area, tudo = self.segmentar(img, t)
        if modo == "marcador":
            r = self._por_marcador(rec, ox, oy)
            r.mascara = tudo
            return r
        if cont is None:
            return Resultado(mascara=tudo)
        x, y, w, h = cv2.boundingRect(cont)
        res = Resultado(True, area=area, caixa=(x + ox, y + oy, w, h), contorno=cont + np.array([[[ox, oy]]]),
                        mascara=tudo)
        res.hsv = self.cor_da_peca(rec, masc)
        exemplos = self.cfg["exemplos"]
        if modo == "tamanho":
            limite = self.limite_area()
            if limite is None:
                res.classe = "sem exemplos"
                return res
            res.desviar = area > limite
            res.classe = "grande" if res.desviar else "pequena"
            res.confianca = min(1.0, abs(area - limite) / max(1.0, limite) * 2)
            return res
        # modo cor: o exemplo mais parecido decide
        if not exemplos or res.hsv is None:
            res.classe = "sem exemplos"
            return res
        dists = sorted((self.distancia_cor(res.hsv, e["hsv"]), i) for i, e in enumerate(exemplos))
        d, i = dists[0]
        if d > self.cfg["distancia_max"]:
            res.classe = "desconhecida"
            res.desviar = bool(self.cfg["desconhecida_desvia"])
            return res
        res.desviar = exemplos[i]["decisao"] == "desviar"
        res.classe = nome_da_cor(res.hsv)
        outro = next((dd for dd, j in dists if exemplos[j]["decisao"] != exemplos[i]["decisao"]), None)
        res.confianca = 1.0 if outro is None else max(0.0, min(1.0, (outro - d) / max(1.0, outro)))
        return res

    def _por_marcador(self, rec, ox, oy):
        if self._aruco is None:
            return Resultado(classe="OpenCV sem ArUco")
        cantos, ids, _ = self._aruco.detectMarkers(cv2.cvtColor(rec, cv2.COLOR_BGR2GRAY))
        if ids is None or len(ids) == 0:
            return Resultado()
        k = int(np.argmax([cv2.contourArea(c) for c in cantos]))
        num = int(np.ravel(ids)[k])
        pts = cantos[k].reshape(-1, 2).astype(np.int32) + np.array([ox, oy])
        x, y, w, h = cv2.boundingRect(pts)
        return Resultado(True, "marcador %d" % num, num in self.cfg["marcadores_desviar"], 1.0,
                         cv2.contourArea(cantos[k]), (x, y, w, h), pts.reshape(-1, 1, 2))

    def limite_area(self):
        ex = self.cfg["exemplos"]
        gd = [e["area"] for e in ex if e["decisao"] == "desviar" and e.get("area")]
        gs = [e["area"] for e in ex if e["decisao"] == "seguir" and e.get("area")]
        if not gd or not gs:
            return None
        return (sum(gd) / len(gd) + sum(gs) / len(gs)) / 2.0

    # --------------------------------------------------------- exemplos
    def gravar_exemplo(self, img, decisao):
        """Guarda a peça que está na imagem como exemplo de 'desviar' ou 'seguir'. Devolve um texto."""
        if self.cfg["modo"] == "marcador":
            r = self._por_marcador(*self._rec_off(img))
            if not r.tem_peca:
                return "Nenhum marcador na imagem."
            num = int(r.classe.split()[1])
            lista = set(self.cfg["marcadores_desviar"])
            (lista.add if decisao == "desviar" else lista.discard)(num)
            self.cfg["marcadores_desviar"] = sorted(lista)
            return "Marcador %d: %s." % (num, "DESVIAR" if decisao == "desviar" else "SEGUIR RETO")
        rec, _ = self.recorte(img)
        masc, cont, area, _tudo = self.segmentar(img)
        if cont is None:
            return "Não vi nenhuma peça. Grave o fundo com F e ponha a peça na área marcada."
        hsv = self.cor_da_peca(rec, masc)
        self.cfg["exemplos"].append({"decisao": decisao, "hsv": hsv, "area": float(area)})
        return "Exemplo de %s gravado: %s, %d pontos." % ("DESVIAR" if decisao == "desviar" else "SEGUIR RETO",
                                                          nome_da_cor(hsv), area)

    def _rec_off(self, img):
        rec, (ox, oy) = self.recorte(img)
        return rec, ox, oy


def nome_da_cor(hsv):
    """Nome aproximado da cor, só para mostrar na tela e no registro."""
    h, s, v = hsv
    if v < 60:
        return "preta"
    if s < 45:
        return "branca" if v > 170 else "cinza"
    for limite, nome in ((9, "vermelha"), (22, "laranja"), (35, "amarela"), (85, "verde"), (100, "ciano"),
                         (130, "azul"), (160, "roxa"), (180, "vermelha")):
        if h < limite:
            return nome
    return "vermelha"


# =====================================================================
#  SISTEMA: junta os avisos do Arduino com as imagens e manda a decisão
#  (o tempo entra como parâmetro, para poder ser testado sem câmera)
# =====================================================================
class Sistema:
    def __init__(self, cfg, enviar):
        self.cfg = cfg
        self.clas = Classificador(cfg)
        self.enviar = enviar                 # função que manda um texto para o Arduino
        self.pendentes = {}                  # número da peça -> {"t0", "votos"}
        self.registro = []                   # uma linha por peça decidida
        self.ultimas = deque(maxlen=6)       # para mostrar na tela
        self.n_desviadas = self.n_retas = self.n_sem_resposta = 0
        self.modo_camera_ok = False
        self.ultimo_aviso = -10.0

    # ---------------------------------------------- linhas vindas do Arduino
    def linha(self, texto, t):
        texto = texto.strip()
        if not texto.startswith("#"):
            return
        p = texto.split()
        try:
            if p[0] == "#P":
                self.pendentes[int(p[1])] = {"t0": t, "votos": []}
                self.ultimo_aviso = t
            elif p[0] == "#R":
                for linha in reversed(self.registro):
                    if linha["peca"] == int(p[1]):
                        linha["arduino"] = {"D": "desviou", "S": "seguiu"}.get(p[2], p[2].lower())
                        break
            elif p[0] == "#T":
                self.n_sem_resposta += 1
                self.pendentes.pop(int(p[1]), None)
            elif p[0] == "#M":
                for linha in reversed(self.registro):
                    if linha["peca"] == int(p[1]):
                        linha["comprimento_mm"] = int(float(p[2]))
                        break
            elif p[0] == "#X":
                self.modo_camera_ok = p[1] == "1"
        except (IndexError, ValueError):
            pass

    # ------------------------------------------------------ cada imagem
    def quadro(self, img, t):
        res = self.clas.classificar(img, t)
        cfg = self.cfg
        for num in list(self.pendentes):
            job = self.pendentes[num]
            dt = (t - job["t0"]) * 1000.0
            if dt < cfg["atraso_ms"]:
                continue
            if res.tem_peca:
                job["votos"].append(res)
            if len(job["votos"]) >= cfg["votos"] or dt >= cfg["janela_ms"]:
                self._decidir(num, job, t)
        # o fundo acompanha a luz o tempo todo, menos onde há peça
        self.clas.acompanhar_fundo(img, res.mascara)
        return res

    def _decidir(self, num, job, t):
        votos = job["votos"]
        if votos:
            n_desv = sum(1 for v in votos if v.desviar)
            desviar = n_desv * 2 > len(votos)
            classe = Counter(v.classe for v in votos if v.desviar == desviar).most_common(1)[0][0]
            conf = sum(v.confianca for v in votos if v.desviar == desviar) / max(1, len(votos))
        else:
            desviar, classe, conf = False, "nada visto", 0.0
        self.enviar("%s%d\n" % ("d" if desviar else "s", num))
        if desviar:
            self.n_desviadas += 1
        else:
            self.n_retas += 1
        linha = {"hora": time.strftime("%H:%M:%S"), "peca": num, "classe": classe,
                 "decisao": "desviar" if desviar else "seguir", "confianca": round(conf, 2), "votos": len(votos),
                 "resposta_ms": int((t - job["t0"]) * 1000), "arduino": "", "comprimento_mm": "", "_t": t}
        self.registro.append(linha)
        self.ultimas.appendleft(linha)
        del self.pendentes[num]


# =====================================================================
#  ARDUINO pela porta serial (em uma linha de execução à parte)
# =====================================================================
class Arduino:
    def __init__(self, porta, baud=115200):
        import serial                          # pyserial
        self.ser = serial.Serial(porta, baud, timeout=0.05)
        self.fila = queue.Queue()
        self.vivo = True
        threading.Thread(target=self._ler, daemon=True).start()

    def _ler(self):
        resto = b""
        while self.vivo:
            try:
                dados = self.ser.read(256)
            except Exception:                  # cabo desconectado
                self.fila.put((time.monotonic(), "!! perdi a conexão com o Arduino"))
                break
            if not dados:
                continue
            resto += dados
            agora = time.monotonic()          # hora em que a linha chegou, não a hora em que foi tratada
            while b"\n" in resto:
                linha, resto = resto.split(b"\n", 1)
                self.fila.put((agora, linha.decode("utf-8", "replace").rstrip("\r")))

    def linhas(self):
        out = []
        while not self.fila.empty():
            out.append(self.fila.get())
        return out

    def enviar(self, texto):
        try:
            self.ser.write(texto.encode("ascii"))
        except Exception:
            pass

    def fechar(self):
        self.vivo = False
        try:
            self.ser.close()
        except Exception:
            pass


def listar_portas():
    try:
        from serial.tools import list_ports
        return [(p.device, p.description) for p in list_ports.comports()]
    except ImportError:
        return []


# =====================================================================
#  TELA
# =====================================================================
VERDE, VERMELHO, AMARELO, BRANCO, PRETO = (80, 200, 80), (60, 60, 230), (40, 200, 240), (255, 255, 255), (0, 0, 0)


def texto(img, s, x, y, cor=BRANCO, escala=0.55, grosso=1):
    cv2.putText(img, s, (x, y), cv2.FONT_HERSHEY_SIMPLEX, escala, PRETO, grosso + 2, cv2.LINE_AA)
    cv2.putText(img, s, (x, y), cv2.FONT_HERSHEY_SIMPLEX, escala, cor, grosso, cv2.LINE_AA)


def desenhar(img, sis, res, estado):
    tela = img.copy()
    cfg = sis.cfg
    r = cfg.get("roi")
    if r:
        cv2.rectangle(tela, (int(r[0]), int(r[1])), (int(r[0] + r[2]), int(r[1] + r[3])), AMARELO, 1)
    if res is not None and res.tem_peca:
        cor = VERMELHO if res.desviar else VERDE
        if res.contorno is not None:
            cv2.drawContours(tela, [res.contorno.astype(np.int32)], -1, cor, 2)
        x, y, w, h = res.caixa
        texto(tela, "%s: %s" % (res.classe, "RAMPA" if res.desviar else "RETO"), x, max(18, y - 8), cor, 0.6, 2)
    n_ex_d = sum(1 for e in cfg["exemplos"] if e["decisao"] == "desviar")
    n_ex_s = len(cfg["exemplos"]) - n_ex_d
    linhas = ["modo: %s   exemplos: %d desviar, %d seguir" % (cfg["modo"], n_ex_d, n_ex_s),
              "desviadas %d   retas %d   sem resposta %d" % (sis.n_desviadas, sis.n_retas, sis.n_sem_resposta), estado]
    if cfg["modo"] == "marcador":
        linhas[0] = "modo: marcador   desviar: %s" % (cfg["marcadores_desviar"] or "nenhum")
    for i, s in enumerate(linhas):
        texto(tela, s, 8, 20 + 20 * i)
    if sis.clas.fundo is None:
        texto(tela, "Esteira vazia? Aperte F para gravar o fundo", 8, tela.shape[0] - 34, AMARELO, 0.6, 2)
    for i, l in enumerate(sis.ultimas):
        cor = VERMELHO if l["decisao"] == "desviar" else VERDE
        texto(tela, "#%d %s: %s (%d ms)" % (l["peca"], l["classe"], "RAMPA" if l["decisao"] == "desviar" else "RETO",
                                            l["resposta_ms"]), tela.shape[1] - 250, 20 + 18 * i, cor, 0.45)
    texto(tela, "F fundo  R area  D desviar  S seguir  Z apaga  M modo  ESPACO correia  Q sai", 8, tela.shape[0] - 10,
          BRANCO, 0.42)
    return tela


# =====================================================================
#  PROGRAMA PRINCIPAL
# =====================================================================
def abrir_camera(cfg, video=None, automatico=False):
    if video:
        return cv2.VideoCapture(video)
    cap = cv2.VideoCapture(int(cfg["camera"]), cv2.CAP_DSHOW) if os.name == "nt" else cv2.VideoCapture(int(cfg["camera"]))
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, cfg["largura"])
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, cfg["altura"])
    if not automatico:
        # ajustes automáticos da webcam mudam a cor quando a peça entra: tenta travar (nem toda câmera aceita)
        for prop, val in ((cv2.CAP_PROP_AUTO_WB, 0), (cv2.CAP_PROP_AUTOFOCUS, 0)):
            try:
                cap.set(prop, val)
            except Exception:
                pass
    return cap


def gravar_csv(caminho, linha):
    campos = [k for k in linha if not k.startswith("_")]
    novo = not os.path.exists(caminho)
    with open(caminho, "a", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, fieldnames=campos, delimiter=";", extrasaction="ignore")
        if novo:
            w.writeheader()
        w.writerow(linha)


def gerar_marcadores(pasta):
    if not (hasattr(cv2, "aruco") and hasattr(cv2.aruco, "generateImageMarker")):
        print("Este OpenCV não tem o módulo ArUco. Instale com: py -m pip install opencv-contrib-python")
        return
    dic = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    folha = np.full((1100, 800), 255, np.uint8)
    for n in range(12):
        m = cv2.aruco.generateImageMarker(dic, n, 200)
        x, y = 50 + (n % 3) * 250, 50 + (n // 3) * 260
        folha[y:y + 200, x:x + 200] = m
        cv2.putText(folha, "marcador %d" % n, (x + 30, y + 228), cv2.FONT_HERSHEY_SIMPLEX, 0.7, 0, 2)
    alvo = os.path.join(pasta, "marcadores_aruco.png")
    cv2.imwrite(alvo, folha)
    print("Folha com 12 marcadores gravada em", alvo, "- imprima com cada marcador com cerca de 25 mm.")


def main():
    ap = argparse.ArgumentParser(description="Separação por visão para a esteira didática")
    ap.add_argument("--porta", help="porta serial do Arduino, por exemplo COM5")
    ap.add_argument("--camera", type=int, help="número da webcam (padrão: o do arquivo de configuração)")
    ap.add_argument("--modo", choices=MODOS, help="cor, tamanho ou marcador")
    ap.add_argument("--simular", action="store_true", help="sem Arduino: decide quando uma peça aparece na imagem")
    ap.add_argument("--video", help="usa um arquivo de vídeo no lugar da webcam")
    ap.add_argument("--automatico", action="store_true", help="deixa a webcam nos ajustes automáticos")
    ap.add_argument("--marcadores", action="store_true", help="gera a folha de marcadores ArUco e sai")
    ap.add_argument("--portas", action="store_true", help="lista as portas seriais e sai")
    ap.add_argument("--quadros", type=int, default=0, help="para depois de N imagens (usado nos testes)")
    a = ap.parse_args()

    if a.marcadores:
        gerar_marcadores(AQUI)
        return
    if a.portas or (not a.porta and not a.simular):
        print("Portas seriais encontradas:")
        for dev, desc in listar_portas():
            print("  %s  %s" % (dev, desc))
        if not a.portas:
            print("\nUse --porta COMx para ligar no Arduino, ou --simular para testar só a câmera.")
        return

    cfg = carregar_config()
    if a.camera is not None:
        cfg["camera"] = a.camera
    if a.modo:
        cfg["modo"] = a.modo

    cap = abrir_camera(cfg, a.video, a.automatico)
    if not cap.isOpened():
        print("Não consegui abrir a câmera %s. Tente --camera 1." % cfg["camera"])
        return

    ard = None
    if not a.simular:
        try:
            ard = Arduino(a.porta)
        except Exception as e:
            print("Não consegui abrir a porta %s: %s" % (a.porta, e))
            print("Feche o Monitor Serial da IDE do Arduino: só um programa usa a porta de cada vez.")
            return
        print("Arduino em %s. Esperando ele reiniciar..." % a.porta)
    t_porta = time.monotonic()                 # abrir a porta reinicia o UNO: o modo câmera é pedido depois
    modo_pedido = False
    sis = Sistema(cfg, ard.enviar if ard else (lambda s: None))

    nome_csv = os.path.join(AQUI, time.strftime("registro_%Y%m%d_%H%M%S.csv"))
    gravadas = 0
    correia_ligada = False
    mensagem, t_msg = "", 0.0
    recentes = deque(maxlen=20)                # últimas imagens, para gravar o fundo
    tinha_peca, num_sim, n_quadros = False, 0, 0
    cv2.namedWindow("Esteira - visao", cv2.WINDOW_NORMAL)
    print(__doc__)

    try:
        while True:
            ok, img = cap.read()
            if not ok:
                if a.video:                    # vídeo acabou: recomeça
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    continue
                print("A câmera parou de responder.")
                break
            t = time.monotonic()
            recentes.append(img)
            n_quadros += 1
            if a.quadros and n_quadros > a.quadros:
                break
            if sis.clas.fundo is None and len(recentes) == recentes.maxlen:
                sis.clas.definir_fundo(list(recentes)[-12:])       # começa supondo a esteira vazia
                mensagem, t_msg = "Fundo gravado. Se havia peca na imagem, aperte F com a esteira vazia.", t

            if ard and not modo_pedido and t - t_porta > 2.5 and sis.clas.fundo is not None:
                ard.enviar("x1\n")             # câmera e fundo prontos: assume a classificação
                modo_pedido = True
            if ard:
                for t_linha, linha in ard.linhas():
                    if linha.startswith("#"):
                        sis.linha(linha, t_linha)
                    else:
                        print("[arduino]", linha)
                        if "Correia ligada" in linha:
                            correia_ligada = True
                        if "Correia parada" in linha or "FALHA" in linha or "EMERGENCIA" in linha:
                            correia_ligada = False
            res = sis.quadro(img, t)
            if a.simular:                      # sem Arduino: a própria imagem dispara a decisão
                if res.tem_peca and not tinha_peca:
                    num_sim = num_sim % 99 + 1
                    sis.linha("#P %d" % num_sim, t)
                tinha_peca = res.tem_peca

            # registro em CSV, para usar na oficina (espera 2 s pela confirmação e pela medida do Arduino)
            while gravadas < len(sis.registro) and t - sis.registro[gravadas]["_t"] > 2.0:
                gravar_csv(nome_csv, sis.registro[gravadas])
                gravadas += 1

            estado = "SIMULACAO (sem Arduino)" if a.simular else ("camera no comando" if sis.modo_camera_ok
                                                                 else "esperando o Arduino aceitar o modo camera")
            if mensagem and t - t_msg < 4:
                estado = mensagem
            cv2.imshow("Esteira - visao", desenhar(img, sis, res, estado))
            k = cv2.waitKey(1) & 0xFF
            if k in (ord("q"), ord("Q"), 27):
                break
            elif k in (ord("f"), ord("F")):
                sis.clas.definir_fundo(list(recentes)[-12:])
                mensagem, t_msg = "Fundo gravado.", t
            elif k in (ord("r"), ord("R")):
                x, y, w, h = cv2.selectROI("Esteira - visao", img, showCrosshair=False)
                cfg["roi"] = [int(x), int(y), int(w), int(h)] if w > 20 and h > 20 else None
                sis.clas.fundo = None
                recentes.clear()
                salvar_config(cfg)
                mensagem, t_msg = "Area marcada. Gravando o fundo de novo...", t
            elif k in (ord("d"), ord("D"), ord("s"), ord("S")):
                mensagem = sis.clas.gravar_exemplo(img, "desviar" if k in (ord("d"), ord("D")) else "seguir")
                t_msg = t
                salvar_config(cfg)
            elif k in (ord("z"), ord("Z")):
                cfg["exemplos"] = []
                cfg["marcadores_desviar"] = []
                salvar_config(cfg)
                mensagem, t_msg = "Exemplos apagados.", t
            elif k in (ord("m"), ord("M")):
                cfg["modo"] = MODOS[(MODOS.index(cfg["modo"]) + 1) % len(MODOS)]
                salvar_config(cfg)
                mensagem, t_msg = "Modo: " + cfg["modo"], t
            elif k == 32 and ard:
                ard.enviar("p\n" if correia_ligada else "i\n")
    finally:
        if ard:
            ard.enviar("x0\n")                 # devolve o comando ao sensor de cima
            time.sleep(0.2)
            ard.fechar()
        cap.release()
        cv2.destroyAllWindows()
        salvar_config(cfg)
        while gravadas < len(sis.registro):
            gravar_csv(nome_csv, sis.registro[gravadas])
            gravadas += 1
        if gravadas:
            print("Registro das peças em", nome_csv)


if __name__ == "__main__":
    main()

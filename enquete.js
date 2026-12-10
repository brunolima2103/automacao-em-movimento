/* Enquete de avaliação do simulador.
   As respostas vão para um Google Forms e ficam na planilha ligada a ele
   (Google Sheets "Enquete do simulador - Automação em Movimento (Respostas)").
   Cada campo do site corresponde a uma pergunta do formulário (entry.N). */
const ENQUETE_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLScpokrfw2yEIovBmB4tCEroRf5BaglaxoB_KQoZrMEpCwwgIw/formResponse';
const ENQUETE_CAMPOS = {
  perfil: 'entry.2050795858',
  facilidade: 'entry.855487596',
  entendimento_sensores: 'entry.417063239',
  baloes: 'entry.2006657320',
  recomendacao: 'entry.254514323',
  recursos: 'entry.1724160834',
  interesse: 'entry.1944296422',
  sugestao: 'entry.1744338195',
  cidade_instituicao: 'entry.1477729393',
  planos: 'entry.1059443489',
  idade: 'entry.18802318'
};

(() => {
  const form = document.getElementById('survey-form');
  if (!form) return;
  const status = document.getElementById('survey-status');
  const KEY = 'enquete-enviada';

  // escalas de 1 a 5
  form.querySelectorAll('.scale').forEach(fs => {
    const row = fs.querySelector('.scale-row');
    const name = row.dataset.name;
    const low = document.createElement('span'); low.className = 'scale-end'; low.textContent = fs.dataset.low;
    row.append(low);
    for (let i = 1; i <= 5; i++) {
      const l = document.createElement('label');
      l.innerHTML = `<input type="radio" name="${name}" value="${i}" required><span>${i}</span>`;
      row.append(l);
    }
    const high = document.createElement('span'); high.className = 'scale-end'; high.textContent = fs.dataset.high;
    row.append(high);
  });

  const agradecer = () => {
    form.innerHTML = '<div class="survey-thanks"><span class="tag">RESPOSTA RECEBIDA</span><h3>Obrigado por participar!</h3><p>Sua opinião ajuda a melhorar o simulador e o material do projeto. Se quiser, volte ao <a href="#simulador">simulador</a> e provoque uma falha para ver o controlador reagir.</p></div>';
  };
  try { if (localStorage.getItem(KEY)) agradecer(); } catch (e) { /* sem armazenamento local */ }

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const fd = new FormData(form);
    if (fd.get('_honey')) return;
    const obrig = ['perfil', 'idade', 'facilidade', 'entendimento_sensores', 'baloes', 'interesse', 'planos', 'recomendacao'];
    const falta = obrig.filter(n => !fd.get(n));
    if (falta.length) {
      status.textContent = 'Responda as perguntas obrigatórias (1 a 5 e 7 a 9) antes de enviar.';
      status.classList.add('error');
      form.querySelector(`[name="${falta[0]}"]`).focus();
      return;
    }
    const corpo = new URLSearchParams();
    for (const [campo, entry] of Object.entries(ENQUETE_CAMPOS)) {
      for (const v of fd.getAll(campo)) { const t = String(v).trim(); if (t) corpo.append(entry, t); }
    }
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    status.classList.remove('error');
    status.textContent = 'Enviando...';
    try {
      if (location.protocol === 'file:') throw new Error('arquivo local');
      // O Google Forms não devolve resposta legível para outro site (modo no-cors);
      // se a requisição sair sem erro de rede, a resposta foi entregue.
      await fetch(ENQUETE_FORM, { method: 'POST', mode: 'no-cors', body: corpo });
      try { localStorage.setItem(KEY, '1'); } catch (e) { /* ignora */ }
      document.dispatchEvent(new Event('enquete-enviada'));
      agradecer();
    } catch (e) {
      btn.disabled = false;
      status.classList.add('error');
      status.textContent = location.protocol === 'file:' ? 'A enquete só envia pelo site publicado (brunolima2103.github.io), não pelo arquivo aberto no computador.' : 'Não foi possível enviar agora (' + e.message + '). Tente de novo.';
    }
  });
})();

/* Card lateral convidando para a enquete.
   Aparece depois que a pessoa usa o simulador (3 blocos nos paletes ou 40 s após INICIAR)
   ou quando ela rola a página para além do simulador. Some se for fechado ou respondido. */
(() => {
  const card = document.getElementById('survey-card');
  if (!card) return;
  const KEY_OK = 'enquete-enviada', KEY_FECHADO = 'enquete-card-fechado';
  const lido = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const gravar = k => { try { localStorage.setItem(k, '1'); } catch (e) { /* ignora */ } };
  let mostrado = false, iniciouEm = 0;
  const podeMostrar = () => !mostrado && !lido(KEY_OK) && !sessionStorageFechado();
  function sessionStorageFechado() { try { return sessionStorage.getItem(KEY_FECHADO); } catch (e) { return mostrado; } }
  function mostrar() {
    if (!podeMostrar()) return;
    const enquete = document.getElementById('enquete');
    if (enquete) { const r = enquete.getBoundingClientRect(); if (r.top < innerHeight && r.bottom > 0) return; }
    mostrado = true; card.hidden = false; requestAnimationFrame(() => card.classList.add('visible'));
  }
  function esconder() { card.classList.remove('visible'); setTimeout(() => { card.hidden = true; }, 250); }
  function fechar() { esconder(); try { sessionStorage.setItem(KEY_FECHADO, '1'); } catch (e) { /* ignora */ } }
  card.querySelector('.survey-card-close').addEventListener('click', fechar);
  card.querySelector('.survey-card-go').addEventListener('click', () => { esconder(); try { sessionStorage.setItem(KEY_FECHADO, '1'); } catch (e) { /* ignora */ } });
  document.addEventListener('enquete-enviada', () => { gravar(KEY_OK); esconder(); });
  const start = document.getElementById('start');
  if (start) start.addEventListener('click', () => { if (!iniciouEm) iniciouEm = Date.now(); });
  const total = () => ['blue', 'red'].reduce((s, c) => s + (parseInt((document.getElementById('pallet-' + c + '-count') || {}).textContent, 10) || 0), 0);
  setInterval(() => {
    if (!podeMostrar()) return;
    if (total() >= 3 || (iniciouEm && Date.now() - iniciouEm > 40000)) mostrar();
  }, 1500);
  const sim = document.getElementById('simulador');
  addEventListener('scroll', () => {
    if (!podeMostrar() || !iniciouEm || !sim) return;
    if (sim.getBoundingClientRect().bottom < 0) mostrar();
  }, { passive: true });
})();

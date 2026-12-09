/* Enquete de avaliação do simulador.
   As respostas são enviadas pelo serviço gratuito FormSubmit (formsubmit.co)
   para o e-mail abaixo. Na primeira resposta, o FormSubmit manda um e-mail de
   ativação: é preciso clicar em "Activate Form" uma única vez.
   Depois da ativação, o FormSubmit informa um endereço alternativo (uma
   sequência de letras e números); troque o e-mail abaixo por ele para não
   deixar o e-mail visível no código do site. */
const ENQUETE_DESTINO = 'eng.brunoalima@gmail.com';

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
    const obrig = ['perfil', 'facilidade', 'entendimento_sensores', 'entendimento_manutencao', 'interesse', 'recomendacao'];
    const falta = obrig.filter(n => !fd.get(n));
    if (falta.length) {
      status.textContent = 'Responda as perguntas obrigatórias (1, 2, 3, 4, 6 e 7) antes de enviar.';
      status.classList.add('error');
      form.querySelector(`[name="${falta[0]}"]`).focus();
      return;
    }
    const dados = {
      _subject: 'Enquete do simulador · Automação em Movimento',
      _template: 'table',
      _captcha: 'false',
      perfil: fd.get('perfil'),
      facilidade: fd.get('facilidade'),
      entendimento_sensores: fd.get('entendimento_sensores'),
      entendimento_manutencao: fd.get('entendimento_manutencao'),
      recursos: fd.getAll('recursos').join('; ') || '(nenhum marcado)',
      interesse: fd.get('interesse'),
      recomendacao: fd.get('recomendacao'),
      sugestao: (fd.get('sugestao') || '').trim() || '-',
      cidade_instituicao: (fd.get('cidade_instituicao') || '').trim() || '-',
      enviado_em: new Date().toLocaleString('pt-BR', { timeZone: 'America/Manaus' })
    };
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    status.classList.remove('error');
    status.textContent = 'Enviando...';
    try {
      const r = await fetch('https://formsubmit.co/ajax/' + ENQUETE_DESTINO, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(dados)
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      try { localStorage.setItem(KEY, '1'); } catch (e) { /* ignora */ }
      agradecer();
    } catch (e) {
      btn.disabled = false;
      status.classList.add('error');
      status.textContent = 'Não foi possível enviar agora. Verifique a conexão e tente de novo.';
    }
  });
})();

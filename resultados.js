/* Resultados da enquete: calcula as métricas e desenha os gráficos.
   Fonte ao vivo: a planilha de respostas publicada na web como CSV (RESULTADOS_CSV).
   Enquanto ela não estiver publicada, ou se falhar, usa o retrato abaixo. */
const RESULTADOS_CSV = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRtGU2wRgla4JWSfrp9wjdC0hi0ywC-0Eh3ViWbRmRI7kLAIV1XbuaNgA3xWwTYWvqitgsIi_gDXIaS/pub?output=csv';
const RESULTADOS_RETRATO = {
  atualizado: '09/12/2026 12:38',
  linhas: [
    ['Estudante de curso técnico ou superior',5,5,5,5,'Simulador; Código do Arduino; Vídeo 3D; Arquivos de corte e impressão 3D; Passo a passo de montagem; Cartilha, palestra ou exercícios','Sim'],
    ['Estudante do ensino médio',5,5,5,5,'Simulador; Código do Arduino; Vídeo 3D; Passo a passo de montagem; Cartilha, palestra ou exercícios','Sim'],
    ['Estudante do ensino médio',5,5,5,5,'Simulador','Sim'],
    ['Estudante de curso técnico ou superior',5,5,5,5,'Simulador','Sim'],
    ['Estudante de curso técnico ou superior',5,5,5,5,'Simulador; Passo a passo de montagem','Sim'],
    ['Estudante de curso técnico ou superior',1,1,1,1,'Simulador; Código do Arduino; Vídeo 3D; Arquivos de corte e impressão 3D; Passo a passo de montagem; Cartilha, palestra ou exercícios','Sim'],
    ['Estudante de curso técnico ou superior',5,5,5,4,'Simulador','Sim'],
    ['Outro',5,5,5,5,'Simulador; Código do Arduino; Vídeo 3D; Arquivos de corte e impressão 3D; Passo a passo de montagem; Cartilha, palestra ou exercícios','Sim']
  ]
};

(() => {
  const box = document.getElementById('resultados-app');
  if (!box) return;
  const RECURSOS = ['Simulador','Código do Arduino','Vídeo 3D','Arquivos de corte e impressão 3D','Passo a passo de montagem','Cartilha, palestra ou exercícios'];
  const NOTAS = [
    ['Facilidade de uso','O simulador foi fácil de usar?'],
    ['Entende sensores e controlador','Depois de usar, entende como os sensores e o controlador separam as peças'],
    ['Balões explicativos ajudaram','Os balões ajudaram a entender o que cada sensor e atuador faz'],
    ['Recomendaria o site','Recomendaria o site a um colega ou professor']
  ];
  const fmt = (x, d = 1) => x.toFixed(d).replace('.', ',');

  function parseCSV(t) {
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"' && t[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  // Colunas do formulário: data, perfil, facilidade, sensores, balões, recomendação, recursos, interesse, sugestão, local, planos, idade
  function deCSV(t) {
    const rows = parseCSV(t).slice(1).filter(r => r.length > 7 && r[0]);
    // Envios de teste da equipe: anteriores a 09/12/2026 09:00 ou marcados como TESTE na sugestão.
    const validas = rows.filter(r => r[0] >= '2026/12/09 09:00' && !/teste/i.test(r[8] || '') && r[2] !== '');
    const ultima = rows.length ? rows[rows.length - 1][0] : '';
    return {
      atualizado: ultima.replace(/^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}:\d{2}).*$/, '$3/$2/$1 $4'),
      linhas: validas.map(r => [r[1], +r[2], +r[3], +r[4], +r[5], (r[6] || '').replace(/, (?=[A-ZÁÉÍÓÚÂÊÔÃÕ])/g, '; '), r[7], r[10] || '', r[11] || ''])
    };
  }

  function render(d, aoVivo) {
    const L = d.linhas, n = L.length;
    if (!n) { box.innerHTML = '<p class="muted">Ainda não há respostas válidas.</p>'; return; }
    const medias = NOTAS.map((_, i) => L.reduce((s, r) => s + r[i + 1], 0) / n);
    const altas = NOTAS.map((_, i) => L.filter(r => r[i + 1] >= 4).length);
    const sim = L.filter(r => r[6] === 'Sim').length, pouco = L.filter(r => r[6] === 'Um pouco').length, nao = L.filter(r => r[6] === 'Não').length;
    const perfis = {}; L.forEach(r => { perfis[r[0]] = (perfis[r[0]] || 0) + 1; });
    const rec = RECURSOS.map(k => [k, L.filter(r => (r[5] || '').includes(k)).length]);
    const P = L.filter(r => r[7]); const np = P.length;
    const planos = ['Já faço', 'Sim, pretendo', 'Talvez', 'Não'].map(k => [k, P.filter(r => r[7] === k).length]);
    const I = L.filter(r => r[8]); const ni = I.length;
    const idades = ['Menos de 15 anos', '15 a 17 anos', '18 a 24 anos', '25 anos ou mais'].map(k => [k, I.filter(r => r[8] === k).length]);
    const mediaGeral = medias.reduce((a, b) => a + b, 0) / medias.length;
    const bar = (label, val, max, txt, cls = '') => `<div class="rbar ${cls}"><span class="rbar-label">${label}</span><span class="rbar-track"><i style="width:${Math.max(2, val / max * 100)}%"></i></span><b>${txt}</b></div>`;
    box.innerHTML = `
      <div class="r-kpis">
        <div><strong>${n}</strong><span>respostas válidas</span></div>
        <div><strong>${fmt(mediaGeral)}</strong><span>nota média geral (1 a 5)</span></div>
        <div><strong>${Math.round(sim / n * 100)}%</strong><span>tiveram mais interesse pela área</span></div>
        <div><strong>${rec[0][1]}/${n}</strong><span>usaram o simulador</span></div>
      </div>
      <div class="r-grid">
        <div class="r-card"><h3>Avaliação do simulador</h3><p class="r-sub">Média de 1 (pior) a 5 (melhor) e quantas pessoas deram 4 ou 5</p>
          ${NOTAS.map((q, i) => bar(q[0], medias[i], 5, `${fmt(medias[i])} <small>${altas[i]}/${n}</small>`)).join('')}</div>
        <div class="r-card"><h3>Interesse por engenharia e automação</h3><p class="r-sub">"O projeto aumentou seu interesse por automação, engenharia ou cursos técnicos?"</p>
          ${bar('Sim', sim, n, sim, 'green')}${bar('Um pouco', pouco, n, pouco, 'amber')}${bar('Não', nao, n, nao, 'red')}
          <h3 class="r-h3b">Planos de seguir na área</h3><p class="r-sub">"Você pensa em fazer um curso de engenharia ou técnico na área?"${np ? ` · ${np} resposta${np > 1 ? 's' : ''}` : ''}</p>
          ${np ? planos.map(([k, v], i) => bar(k, v, np, v, ['green', 'green', 'amber', 'red'][i])).join('') : '<p class="r-sub">Pergunta nova, incluída em 10/12/2026: ainda sem respostas.</p>'}
          <h3 class="r-h3b">Perfil de quem respondeu</h3>
          ${Object.entries(perfis).sort((a, b) => b[1] - a[1]).map(([k, v]) => bar(k.replace('Estudante de curso técnico ou superior', 'Técnico ou superior').replace('Estudante do ensino médio', 'Ensino médio').replace('Profissional da indústria', 'Indústria'), v, n, v, 'blue')).join('')}</div>
        <div class="r-card"><h3>Recursos usados no site</h3><p class="r-sub">Quantas pessoas usaram cada parte (mais de uma por pessoa)</p>
          ${rec.map(([k, v]) => bar(k, v, n, v, 'blue')).join('')}
          <h3 class="r-h3b">Faixa de idade</h3><p class="r-sub">${ni ? `${ni} resposta${ni > 1 ? 's' : ''}` : 'Pergunta incluída em 10/12/2026: ainda sem respostas.'}</p>
          ${ni ? idades.map(([k, v]) => bar(k, v, ni, v, 'blue')).join('') : ''}</div>
      </div>
      <p class="r-foot">${aoVivo ? 'Dados lidos agora da planilha da enquete' : 'Retrato das respostas'} · última resposta: ${d.atualizado}. Envios de teste da equipe não entram na conta. A enquete continua aberta: cada nova resposta muda estes números.</p>`;
  }

  render(RESULTADOS_RETRATO, false);
  if (RESULTADOS_CSV) fetch(RESULTADOS_CSV, { cache: 'no-store' }).then(r => r.ok ? r.text() : Promise.reject()).then(t => render(deCSV(t), true)).catch(() => {});
})();

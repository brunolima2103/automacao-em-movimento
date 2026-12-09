(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const sim = new EsteiraSim.Esteira();
  const fmt = (n,d=1) => Number(n).toLocaleString('pt-BR',{minimumFractionDigits:d,maximumFractionDigits:d});
  const escape = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let toastTimer, lastRevision=-1, lastPalletRevision=-1, view='top', lastTime=0, lastPanel=0, gateVisual=0, audioContext;
  const htmlCache=new WeakMap();
  function textValue(id,value){const node=$(id);value=String(value);if(node.textContent!==value){if(node.childNodes.length===1&&node.firstChild.nodeType===3)node.firstChild.nodeValue=value;else node.textContent=value;}}
  function htmlValue(id,value){const node=$(id);if(htmlCache.get(node)!==value){node.innerHTML=value;htmlCache.set(node,value);}}
  function toast(text) { $('toast').textContent=text; $('toast').classList.add('visible'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('toast').classList.remove('visible'),3200); }
  function beep(freq=720,duration=.08) {
    if (!$('sound').checked) return;
    try { audioContext ||= new (window.AudioContext||window.webkitAudioContext)(); audioContext.resume(); const o=audioContext.createOscillator(),g=audioContext.createGain();o.connect(g);g.connect(audioContext.destination);o.frequency.value=freq;g.gain.setValueAtTime(.025,audioContext.currentTime);g.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+duration);o.start();o.stop(audioContext.currentTime+duration); } catch {}
  }
  $('start').addEventListener('click',()=>{if(sim.start())beep();});
  $('stop').addEventListener('click',()=>{sim.stop();beep(450);});
  $('emergency').addEventListener('click',()=>{sim.emergency();beep(240,.25);});
  $('speed').addEventListener('input',e=>{sim.setSpeed(Number(e.target.value));$('speed-value').textContent=e.target.value+' mm/s';});
  $('classification').addEventListener('change',e=>{sim.setMode(e.target.value);updateMode();});
  $('camera-auto').addEventListener('change',e=>{sim.cameraAuto=e.target.checked;sim.log(e.target.checked?'Resposta automática da câmera simulada ativada.':'Câmera automática desligada. Envie d<n> ou s<n> pela serial antes do ponto de abertura.');});
  $('piece-low').addEventListener('click',()=>{sim.addPiece(false,'azul');beep(600,.03);});
  $('piece-high').addEventListener('click',()=>{sim.addPiece(true,'vermelha');beep(850,.03);});
  $('piece-low-red').addEventListener('click',()=>sim.addPiece(false,'vermelha'));
  $('piece-high-blue').addEventListener('click',()=>sim.addPiece(true,'azul'));
  $('piece-low-green').addEventListener('click',()=>{sim.addPiece(false,'verde');beep(720,.03);});
  $('piece-high-green').addEventListener('click',()=>sim.addPiece(true,'verde'));
  $('demo').addEventListener('change',e=>{sim.demo=e.target.checked;if(sim.demo){sim.feedDistance=sim.gap;toast('Alimentação automática ativada. Inicie a esteira.');}});
  $('clear-pieces').addEventListener('click',()=>{sim.clearPieces();sim.log('Peças e bloqueio do sensor retirados.');toast('Peças retiradas.');});
  $('empty-pallets').addEventListener('click',()=>{sim.emptyPallets();sim.log('Paletes esvaziados. Contadores de saídas e peças na esteira preservados.');toast('Os três paletes foram esvaziados.');});
  document.querySelectorAll('[data-fault]').forEach(b=>b.addEventListener('click',()=>{sim.inject(Number(b.dataset.fault));$('vibration').value=sim.vibration;$('vibration-value').value=fmt(sim.vibration)+'×';}));
  $('mpu').addEventListener('change',e=>{sim.mpu=e.target.checked;$('vibration').disabled=!sim.mpu;$('fault3').disabled=!sim.mpu;if(!sim.mpu){sim.prediction=false;sim.vibration=1;$('vibration').value=1;$('vibration-value').value='1,0×';}sim.log(sim.mpu?'MPU6050 virtual habilitado. Referência normalizada: 1,0×.':'MPU6050 virtual desligado.');});
  $('vibration').addEventListener('input',e=>{sim.vibration=Number(e.target.value);$('vibration-value').value=fmt(sim.vibration)+'×';});
  $('advance-maintenance').addEventListener('click',()=>sim.advanceMaintenance());
  $('maintenance-done').addEventListener('click',()=>{sim.maintain();beep();toast('Manutenção virtual registrada.');});
  function syncControls() {$('speed').value=sim.speed;$('speed-value').value=sim.speed+' mm/s';$('classification').value=sim.mode;updateMode();}
  function send(command) {sim.command(command);syncControls();}
  $('serial-form').addEventListener('submit',e=>{e.preventDefault();send($('serial-input').value);$('serial-input').value='';$('serial-input').focus();});
  document.querySelectorAll('[data-command]').forEach(b=>b.addEventListener('click',()=>send(b.dataset.command)));
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{view=b.dataset.view;document.querySelectorAll('[data-view]').forEach(t=>{t.classList.toggle('selected',t===b);t.setAttribute('aria-pressed',t===b?'true':'false');});}));
  function updateMode() {$('camera-option').hidden=sim.mode!=='camera';$('mode-note').textContent=sim.mode==='camera'?'Webcam representada virtualmente. Vermelho desvia, azul segue reto, independentemente da altura.':'O sensor inferior detecta todas as peças. O superior identifica as altas.';}
  function setLed(id,on){$(id).classList.toggle('on',!!on);}
  function snippet(name) {
    const lines=MATERIAIS.fontes['esteira_didatica.ino'].split('\n');
    let start=lines.findIndex(l=>new RegExp('^void '+name+'\\(').test(l));
    if(start<0)start=lines.findIndex(l=>/^void loop\(/.test(l));
    let depth=0,end=start;
    for(let i=start;i<lines.length;i++){for(const c of lines[i]){if(c==='{')depth++;if(c==='}')depth--;}end=i;if(depth===0&&i>start)break;}
    const block=lines.slice(start,Math.min(end+1,start+24));if(end-start>=24)block.push('  // ... continue no arquivo completo');
    $('live-code').textContent=block.join('\n');$('live-function').textContent=name+'()';
  }
  function updatePanel() {
    const blink=Math.floor(sim.elapsed*2)%2===0,fast=Math.floor(sim.elapsed*8)%2===0;
    setLed('sensor-low',sim.sensorLow);setLed('sensor-high',sim.sensorHigh);setLed('gate-led',sim.gate);
    setLed('led-green',sim.state==='RODANDO'||(sim.state==='PARADO'&&blink));
    setLed('led-yellow',(sim.preventive||sim.prediction)&&blink);setLed('led-red',sim.state==='EMERGENCIA'||(sim.state==='FALHA'&&fast));
    textValue('gate-label','Palheta '+(sim.gate?'aberta':'fechada'));
    const state=$('machine-state'),stateText='● '+sim.state+(sim.fault?' F'+sim.fault:'');if(state.textContent!==stateText)state.textContent=stateText;const stateClass='state-badge '+({RODANDO:'running',FALHA:'fault',EMERGENCIA:'emergency'}[sim.state]||'');if(state.className!==stateClass)state.className=stateClass;
    textValue('metric-straight',sim.straight);textValue('metric-diverted',sim.diverted);
    htmlValue('metric-queue',sim.tracked+'<span>/8</span>');const distanceText=fmt(sim.distance,2)+' ';if($('metric-distance').firstChild.nodeValue!==distanceText)$('metric-distance').firstChild.nodeValue=distanceText;
    textValue('maintenance-distance',sim.preventive?'INSPEÇÃO PENDENTE':fmt(Math.max(0,50-(sim.distance-sim.serviceAt)))+' m');
    const progress=Math.min(50,Math.round((sim.distance-sim.serviceAt)*100)/100);if($('maintenance-progress').value!==progress)$('maintenance-progress').value=progress;
    $('emergency').classList.toggle('latched',sim.emergencyLatched);
    htmlValue('emergency-text',sim.emergencyLatched?'LIBERAR EMERGÊNCIA<small>Depois aperte PARAR para rearmar</small>':'EMERGÊNCIA<small>A0 · botão com trava</small>');
    if($('start').disabled!==(sim.state!=='PARADO'))$('start').disabled=sim.state!=='PARADO';
    const msg=$('sim-message');msg.classList.toggle('danger',sim.state==='FALHA'||sim.state==='EMERGENCIA');
    const message=sim.state==='EMERGENCIA'?(sim.emergencyLatched?'Emergência acionada. Clique em LIBERAR EMERGÊNCIA e depois em PARAR.':'Botão liberado. Aperte PARAR para rearmar; depois INICIAR.'):sim.state==='FALHA'?({1:'F1: retire o bloqueio e as peças, depois aperte PARAR para reconhecer.',2:'F2: fila de rastreamento cheia. Retire as peças e aperte PARAR.',3:'F3: normalize a vibração, retire as peças e aperte PARAR.'}[sim.fault]):sim.preventive?'Preventiva pendente: inspecione a esteira e registre a manutenção.':sim.prediction?'Preditiva: vibração elevada. A máquina continua rodando; programe uma inspeção.':sim.state==='RODANDO'?'Esteira em movimento. Adicione peças e acompanhe os sensores e a palheta.':'Pronta para começar. Aperte INICIAR: as peças entram sozinhas, ou escolha uma cor.';if(msg.textContent!==message)msg.textContent=message;
    if(lastRevision!==sim.revision){
      const output=$('serial-output');const nearEnd=output.scrollHeight-output.scrollTop-output.clientHeight<70;
      output.textContent=sim.events.map(e=>'['+String(Math.floor(e.time/60)).padStart(2,'0')+':'+String(Math.floor(e.time%60)).padStart(2,'0')+'] '+e.text).join('\n');
      if(nearEnd||lastRevision<0)output.scrollTop=output.scrollHeight;
      snippet(sim.lastFunction);lastRevision=sim.revision;
    }
    if(lastPalletRevision!==sim.palletRevision){
      renderPallet('blue','azul');renderPallet('red','vermelha');renderPallet('green','verde');lastPalletRevision=sim.palletRevision;
    }
  }
  function renderPallet(id,color){
    const target=$('pallet-'+id),context=target.getContext('2d'),pieces=sim.pallets[color],count=sim.palletCounts[color],isRed=color==='vermelha',isGreen=color==='verde',plural=isRed?'vermelhos':isGreen?'verdes':'azuis';
    textValue('pallet-'+id+'-count',count);
    textValue('pallet-'+id+'-note',count===0?'Aguardando os blocos '+plural+'.':count>24?'Últimos 24 blocos visíveis. Total coletado: '+count+'.':count===1?'1 bloco coletado.':count+' blocos coletados.');
    target.setAttribute('aria-label','Palete de madeira com '+count+' blocos '+plural+'.');
    context.setTransform(1,0,0,1,0,0);context.clearRect(0,0,500,270);
    function face(points,fill,stroke){context.beginPath();context.moveTo(...points[0]);for(const p of points.slice(1))context.lineTo(...p);context.closePath();context.fillStyle=fill;context.fill();if(stroke){context.strokeStyle=stroke;context.lineWidth=1;context.stroke();}}
    const iso=(u,v,z=0)=>[250+u*51-v*39,161+u*15+v*17-z];
    context.fillStyle='#233a2910';context.beginPath();context.ellipse(250,225,177,19,0,0,Math.PI*2);context.fill();
    // Pallet deck: five separate wooden slats, three support blocks, and two lower rails.
    face([[57,184],[251,240],[442,182],[442,195],[251,254],[57,197]],'#bc925b','#aa804d');
    for(const [x,y]of [[73,190],[242,239],[412,188]]){
      face([[x,y],[x+21,y+6],[x+21,y+21],[x,y+15]],'#a67b47','#946c3e');
      face([[x+21,y+6],[x+32,y+2],[x+32,y+17],[x+21,y+21]],'#89633a');
    }
    const base=[iso(-2,-1.5,-13),iso(2,-1.5,-13),iso(2,1.5,-13),iso(-2,1.5,-13)];
    face(base,'#cda872','#b08d58');
    for(let r=0;r<5;r++){
      const v=-1.5+r*.6;
      face([iso(-2,v,-13),iso(2,v,-13),iso(2,v+.49,-13),iso(-2,v+.49,-13)],r%2?'#d8b984':'#e4c99b','#bd9a63');
      for(const u of [-1.8,1.8]){const [x,y]=iso(u,v+.24,-13);context.fillStyle='#9d8056';context.fillRect(x,y,2,2);}
    }
    const cells=Array.from({length:12},()=>[]);pieces.forEach((p,i)=>cells[i%12].push(p));
    const order=Array.from({length:12},(_,i)=>({i,c:i%4,r:Math.floor(i/4)})).sort((a,b)=>(a.c*15+a.r*17)-(b.c*15+b.r*17));
    for(const cell of order){
      let height=0;
      for(const p of cells[cell.i]){
        const h=p.high?39:24,[x,y]=iso(cell.c-1.5,cell.r-1,height),w=21,d=12;
        const P=isRed?['#c96c55','#aa503d','#edab8c','#a65542','#96432f','#c47a5f']:isGreen?['#5fa86a','#43874f','#a6dcac','#4c8f57','#367343','#7dbb86']:['#6098b1','#467a96','#a4d5e4','#4e829a','#396b86','#7caabd'];
        face([[x-w,y-h],[x,y+d-h],[x,y+d],[x-w,y]],P[0],P[3]);
        face([[x,y+d-h],[x+w,y-h],[x+w,y],[x,y+d]],P[1],P[4]);
        face([[x-w,y-h],[x,y-d-h],[x+w,y-h],[x,y+d-h]],P[2],P[5]);
        height+=h;
      }
    }
    if(!count){context.fillStyle=isRed?'#c29483':isGreen?'#86ad8b':'#89a8b4';context.font='14px "Segoe UI",Arial';context.textAlign='center';context.fillText('PALETE VAZIO',250,98);}
  }
  // Functional schematic. Distances are logical, and this drawing is explicitly not a fabrication plan.
  const canvas=$('esteira'),ctx=canvas.getContext('2d');
  function rounded(x,y,w,h,r,fill,stroke){ctx.beginPath();ctx.roundRect(x,y,w,h,r);if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.stroke();}}
  function line(x1,y1,x2,y2,color,width=1){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();ctx.lineWidth=1;}
  function label(text,x,y,color='#778b74',size=13,align='left'){ctx.font=size+'px "Segoe UI",Arial';ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(text,x,y);ctx.textAlign='left';}
  function draw(){
    const rect=canvas.getBoundingClientRect(),ratio=Math.min(window.devicePixelRatio||1,2),w=Math.round(rect.width*ratio),h=Math.round(rect.height*ratio);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    ctx.setTransform(w/1000,0,0,h/390,0,0);ctx.clearRect(0,0,1000,390);
    for(let x=20;x<1000;x+=25)for(let y=15;y<390;y+=25){ctx.fillStyle='#dde6d5';ctx.fillRect(x,y,1.2,1.2);}
    const small=rect.width<550?19:14;
    if(view==='top'){
      // Side outlet behind the belt.
      ctx.beginPath();ctx.moveTo(565,237);ctx.lineTo(700,340);ctx.lineTo(805,340);ctx.lineTo(650,237);ctx.closePath();ctx.fillStyle='#ded0ac';ctx.fill();ctx.strokeStyle='#c2b08a';ctx.stroke();
      line(587,245,713,330,'#f7efd9',3);line(646,245,775,330,'#b9a47c',2);
      rounded(105,140,780,117,9,'#c4cfb8','#99ac87');rounded(120,150,750,97,6,'#314d47','#1b3933');
      ctx.save();ctx.beginPath();ctx.rect(123,152,745,93);ctx.clip();
      const offset=(sim.distance*1350)%28;for(let x=105+offset;x<900;x+=28)line(x,154,x,243,'#49665c',1);
      ctx.restore();rounded(120,145,750,8,2,'#e3dbc1','#bbad88');rounded(120,245,750,8,2,'#e3dbc1','#bbad88');
      for(const x of [126,856]){rounded(x,155,12,88,4,'#92a897','#5d7963');for(let y=165;y<240;y+=13)line(x+3,y,x+9,y,'#baceba');}
      rounded(77,171,40,55,5,'#6b8f85','#3b6758');rounded(65,181,13,35,2,'#90aca2','#5c8374');label('M1',97,206,'#e9f2e5',15,'center');
      line(360,120,360,267,sim.sensorLow?'#de8268':'#8aa87e',2);ctx.setLineDash([5,5]);line(360,151,360,245,sim.sensorLow?'#ec9a7f':'#9dc38d',2);ctx.setLineDash([]);
      rounded(346,122,28,22,3,sim.sensorLow?'#bc795f':'#829b72','#627b52');rounded(346,255,28,19,3,'#829b72','#627b52');
      label('SENSORES IR',360,105,'#5b7f50',small,'center');
      ctx.setLineDash([3,5]);line(447,120,405,168,'#afbea2');line(477,120,517,168,'#afbea2');ctx.setLineDash([]);
      rounded(428,67,71,52,7,sim.mode==='camera'?'#b6cba6':'#d9e1ce','#a3b494');rounded(442,80,37,22,3,'#466255');ctx.beginPath();ctx.arc(460,91,7,0,Math.PI*2);ctx.fillStyle='#a6c2ac';ctx.fill();
      label('CÂMERA',463,52,sim.mode==='camera'?'#4e7841':'#a0ad93',small,'center');
      gateVisual+=(Number(sim.gate)-gateVisual)*.13;
      ctx.save();ctx.translate(529,151);ctx.rotate(gateVisual*.64);rounded(0,0,11,93,3,'#d29564','#ad7448');ctx.restore();
      ctx.beginPath();ctx.arc(534,148,11,0,Math.PI*2);ctx.fillStyle='#e2bc8b';ctx.fill();ctx.strokeStyle='#9d794e';ctx.stroke();
      label('PALHETA',589,120,'#a58051',small,'center');
      for(const p of sim.pieces){if(p.x< -167||p.x>330)continue;let x=360+p.x*1.35,y=198;if(p.divert&&p.x>125)y+=Math.min(1,(p.x-125)/145)*125;drawPiece(p,x,y,false);}
      if(sim.blocked){rounded(338,181,47,35,3,'#c27b56','#a65b3c');label('×',362,207,'#fff0df',28,'center');}
      label('ENTRADA',137,297,'#7e9471',small);label('SAÍDA RETA',827,297,'#5f8476',small,'center');label('RAMPA LATERAL',757,365,'#9c875e',small,'center');
      label('→',195,203,'#8eab99',25);label('→',803,203,'#8eab99',25);
      for(const [x,t]of [[360,'0 mm'],[529,'125 mm'],[792,'320 mm']]){line(x,275,x,281,'#a5b697');label(t,x,300,'#91a184',small-2,'center');}
    }else{
      rounded(120,250,745,14,4,'#d6ccb0','#b5a67d');rounded(130,239,726,11,4,'#3a5650');
      for(const x of [145,835]){ctx.beginPath();ctx.arc(x,249,22,0,Math.PI*2);ctx.fillStyle='#8ea58f';ctx.fill();ctx.strokeStyle='#5b785d';ctx.stroke();ctx.beginPath();ctx.arc(x,249,6,0,Math.PI*2);ctx.fillStyle='#385b42';ctx.fill();}
      rounded(178,260,14,51,2,'#c2b48b');rounded(795,260,14,51,2,'#c2b48b');
      rounded(505,120,15,119,2,'#d6c398','#b09c70');rounded(505,112,95,12,2,'#d6c398','#b09c70');
      rounded(530,82,54,29,4,'#91aa80','#6c865a');rounded(547,110,20,10,2,'#4c6954');label('CÂMERA',555,64,'#7c9870',small,'center');
      line(360,188,430,188,sim.sensorHigh?'#db8069':'#8aa876',2);line(360,224,430,224,sim.sensorLow?'#db8069':'#8aa876',2);
      rounded(346,180,25,17,3,sim.sensorHigh?'#c37a60':'#829d71');rounded(346,216,25,17,3,sim.sensorLow?'#c37a60':'#829d71');
      label('ALTURA · D10',327,176,'#79956b',small,'right');label('PRESENÇA · D9',327,219,'#79956b',small,'right');
      for(const p of sim.pieces){if(p.x< -167||p.x>330)continue;drawPiece(p,360+p.x*1.35,237,true);}
      if(sim.blocked){rounded(341,202,45,35,3,'#b97350');label('×',363,228,'white',26,'center');}
      label('ESTRUTURA MDF',450,324,'#8f9c80',small,'center');label('→',700,216,'#86a27e',28);
      if(sim.gate)label('PALHETA ABERTA',742,150,'#bd8b59',small,'center');
    }
    drawBalloonLinks();
    const moving=sim.actualSpeed>.1;label((moving?fmt(sim.actualSpeed,0):'0')+' mm/s',945,35,'#729264',small,'right');
    if(sim.state==='EMERGENCIA'||sim.state==='FALHA'){rounded(690,18,270,41,5,sim.state==='EMERGENCIA'?'#fae1d8':'#f5e8cf');label(sim.state==='EMERGENCIA'?'EMERGÊNCIA ACIONADA':'FALHA F'+sim.fault+' · CORREIA PARADA',825,45,'#b2694a',small,'center');}
  }
  function drawPiece(p,x,y,side){
    const red=p.color==='vermelha',green=p.color==='verde',fill=red?'#cf846d':green?'#6fae78':'#6f9da8',light=red?'#e8b196':green?'#a9dcaf':'#a1c7cf',edge=red?'#ad6753':green?'#4c8a56':'#4f7f8c';
    const width=44,height=side?(p.high?66:27):(p.high?34:25),top=side?y-height:y-height/2;
    rounded(x-width/2,top,width,height,3,fill,edge);ctx.beginPath();ctx.moveTo(x-width/2,top);ctx.lineTo(x-width/2+7,top-6);ctx.lineTo(x+width/2+7,top-6);ctx.lineTo(x+width/2,top);ctx.closePath();ctx.fillStyle=light;ctx.fill();
    if(p.id)label(String(p.id),x,top+height/2+5,red?'#fff1e2':green?'#f0fbef':'#e6f5ed',14,'center');
  }

  // ---- Balões explicativos: o que cada sensor e atuador está fazendo ----
  const balloonBox=$('balloons'),wrap=canvas.parentElement;
  let balloonsOn=true,balloonsOverlay=true;
  const BALLOONS=[
    {id:'motor',title:'Motor da correia · M1',top:{b:[110,58],a:[97,171]},side:{b:[115,95],a:[145,227]}},
    {id:'ir',title:'Sensores IR · D9 e D10',top:{b:[360,335],a:[360,274]},side:{b:[250,330],a:[358,225]}},
    {id:'cam',title:'Câmera · visão',top:{b:[300,40],a:[428,92]},side:{b:[720,55],a:[584,96]}},
    {id:'gate',title:'Palheta · motor Y',top:{b:[735,95],a:[545,150]},side:{b:[735,160],a:[690,232]}}
  ];
  balloonBox.innerHTML=BALLOONS.map(b=>`<div class="balloon" data-b="${b.id}"><strong>${b.title}</strong><span></span></div>`).join('');
  const nomeCor=c=>c==='vermelha'?'vermelha':c==='verde'?'verde':'azul';
  function balloonTexts(){
    const run=sim.state==='RODANDO',spd=Math.round(sim.actualSpeed);
    const t={};
    // Motor
    if(sim.state==='EMERGENCIA')t.motor=['Desligado: a emergência cortou o movimento.',false];
    else if(sim.state==='FALHA')t.motor=['Parado por segurança (falha F'+sim.fault+').',false];
    else if(run)t.motor=['Girando a '+(spd||sim.speed)+' mm/s e puxando a correia.',true];
    else t.motor=['Parado. Espera o comando INICIAR.',false];
    // Sensores
    if(sim.blocked)t.ir=['Bloqueado há tempo demais: peça travada (F1).',true];
    else if(sim.sensorLow&&sim.sensorHigh)t.ir=[sim.mode==='camera'?'Os dois veem a peça: ela é alta. No modo câmera, quem decide é a câmera.':'Os dois veem a peça: ela é ALTA e vai para a rampa.',true];
    else if(sim.sensorLow)t.ir=[sim.mode==='camera'?'Presença vê a peça: começo a rastrear. A câmera decide.':'Só o de baixo vê a peça: ela é BAIXA e segue reto.',true];
    else t.ir=[run?'Esperando a próxima peça passar.':'Nenhuma peça na frente.',false];
    // Câmera
    if(sim.mode!=='camera')t.cam=['Desligada: o modo atual separa pelos sensores.',false];
    else{
      const seen=sim.pieces.filter(p=>p.detected&&p.x<330).sort((a,b)=>b.x-a.x);
      const p=seen.find(q=>!q.decided)||seen.find(q=>q.decided);
      if(p&&!p.decided)t.cam=['Analisando a cor da peça '+p.id+'...',true];
      else if(p)t.cam=[p.timeout?'Não respondi a tempo: a peça '+p.id+' segue reto.':'Vi a peça '+p.id+' '+nomeCor(p.color)+': '+(p.divert?'mandei desviar.':'deixei seguir reto.'),true];
      else t.cam=['Observando a correia.',false];
    }
    // Palheta
    if(sim.manualGate!==null)t.gate=[sim.manualGate?'Aberta por comando manual (serial).':'Fechada por comando manual (serial).',true];
    else if(sim.gate)t.gate=['Aberta: empurrando a peça para a rampa.',true];
    else t.gate=[run?'Fechada: as peças passam para a saída reta.':'Fechada e parada.',false];
    return t;
  }
  function placeBalloons(){
    balloonsOverlay=wrap.clientWidth>=640;
    wrap.classList.toggle('balloons-list',!balloonsOverlay);
    for(const b of BALLOONS){const el=balloonBox.querySelector(`[data-b="${b.id}"]`),pos=b[view==='side'?'side':'top'];
      el.style.left=balloonsOverlay?pos.b[0]/10+'%':'';el.style.top=balloonsOverlay?pos.b[1]/3.9+'%':'';}
  }
  function updateBalloons(){
    balloonBox.hidden=!balloonsOn;
    if(!balloonsOn)return;
    placeBalloons();
    const t=balloonTexts();
    for(const b of BALLOONS){const el=balloonBox.querySelector(`[data-b="${b.id}"]`),[txt,active]=t[b.id];
      const span=el.querySelector('span');if(span.textContent!==txt)span.textContent=txt;el.classList.toggle('active',active);}
  }
  function drawBalloonLinks(){
    if(!balloonsOn||!balloonsOverlay)return;
    ctx.save();ctx.setLineDash([4,4]);ctx.lineWidth=1.5;
    for(const b of BALLOONS){const pos=b[view==='side'?'side':'top'],el=balloonBox.querySelector(`[data-b="${b.id}"]`),act=el.classList.contains('active');
      ctx.strokeStyle=act?'#4f9a5e':'#a9b8a0';ctx.beginPath();ctx.moveTo(pos.b[0],pos.b[1]);ctx.lineTo(pos.a[0],pos.a[1]);ctx.stroke();
      ctx.setLineDash([]);ctx.beginPath();ctx.arc(pos.a[0],pos.a[1],4,0,Math.PI*2);ctx.fillStyle=act?'#4f9a5e':'#a9b8a0';ctx.fill();ctx.setLineDash([4,4]);}
    ctx.restore();
  }
  $('show-balloons').addEventListener('change',e=>{balloonsOn=e.target.checked;updateBalloons();});
  setInterval(updateBalloons,150);addEventListener('resize',placeBalloons);
  function frame(t){const dt=lastTime?Math.min(.1,(t-lastTime)/1000):0;lastTime=t;if(!document.hidden)sim.tick(dt);draw();if(t-lastPanel>=100||lastRevision!==sim.revision){updatePanel();lastPanel=t;}requestAnimationFrame(frame);}
  document.addEventListener('visibilitychange',()=>{lastTime=0;});
  requestAnimationFrame(frame);

  // Read actual source files without inserting source text as executable HTML.
  let selectedFile='esteira_didatica.ino',codeReady=false;
  function syntax(line,python){
    const re=python?/(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:def|class|import|from|as|if|else|elif|return|while|for|in|try|except|with|True|False|None|and|or|not)\b|\b\d+(?:\.\d+)?\b)/g:/(\/\/.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:void|bool|int|float|const|uint8_t|uint16_t|uint32_t|int16_t|if|else|return|while|for|switch|case|break|true|false|class|enum|static|volatile|public|private|HIGH|LOW|OUTPUT|INPUT_PULLUP)\b|#\w+|\b\d+(?:\.\d+)?\b)/g;
    let last=0,out='';for(const m of line.matchAll(re)){out+=escape(line.slice(last,m.index));const token=m[0],kind=token.startsWith('//')||(python&&token.startsWith('#'))?'comment':/^["']/.test(token)?'string':/^\d/.test(token)?'number':'keyword';out+='<span class="syntax-'+kind+'">'+escape(token)+'</span>';last=m.index+token.length;}return out+escape(line.slice(last));
  }
  function showCode(file){selectedFile=file;const source=MATERIAIS.fontes[file],lines=source.split('\n'),visibleLines=codeReady?lines:lines.slice(0,30);document.querySelectorAll('[data-code]').forEach(b=>{b.setAttribute('aria-selected',b.dataset.code===file?'true':'false');b.tabIndex=b.dataset.code===file?0:-1;});$('code-file-name').textContent=file;$('download-code').href=file;$('source-code').innerHTML='<code>'+visibleLines.map((line,i)=>'<span class="source-line"><span class="line-number" aria-hidden="true">'+(i+1)+'</span>'+syntax(line,file.endsWith('.py'))+'</span>').join('')+'</code>';$('code-line-count').textContent=lines.length+' linhas';$('source-code').scrollTop=0;$('code-panel').setAttribute('aria-labelledby','tab-'+file.replace(/\W/g,'-'));}
  const codeFiles=['esteira_didatica.ino','config.h','Rastreio.h','Entradas.h','Vibracao.h','visao_esteira.py','requisitos.txt'];
  $('code-tabs').innerHTML=codeFiles.map(f=>'<button role="tab" id="tab-'+f.replace(/\W/g,'-')+'" data-code="'+f+'" aria-controls="code-panel" aria-selected="false">'+f+'</button>').join('');
  document.querySelectorAll('[data-code]').forEach((b,i)=>{b.addEventListener('click',()=>showCode(b.dataset.code));b.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();const index=e.key==='Home'?0:e.key==='End'?codeFiles.length-1:(i+(e.key==='ArrowRight'?1:-1)+codeFiles.length)%codeFiles.length;const next=document.querySelectorAll('[data-code]')[index];showCode(codeFiles[index]);next.focus();next.scrollIntoView({block:'nearest',inline:'nearest'});});});
  showCode(selectedFile);
  const codeObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){codeReady=true;showCode(selectedFile);codeObserver.disconnect();}},{rootMargin:'180px'});codeObserver.observe($('codigo'));
  $('copy-code').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(MATERIAIS.fontes[selectedFile]);toast('Código copiado.');}catch{toast('Use o botão Baixar para salvar o arquivo.');}});
  $('wrap-code').addEventListener('click',()=>{const on=$('source-code').classList.toggle('wrap-code');$('wrap-code').setAttribute('aria-pressed',on?'true':'false');});
  document.querySelectorAll('[data-video-time]').forEach(b=>b.addEventListener('click',()=>{const video=$('project-video');video.currentTime=Number(b.dataset.videoTime);video.play().catch(()=>toast('Use o botão de reprodução do vídeo.'));}));

  const cuts=MATERIAIS.arquivos.filter(a=>a.categoria==='corte');
  $('cut-files').innerHTML=cuts.map(a=>'<article class="cut-card"><button class="cut-preview" data-preview="'+a.nome+'" aria-label="Ampliar '+escape(a.titulo)+'"><img src="'+a.nome+'" alt="'+escape(a.titulo)+'" loading="lazy" width="280" height="280"></button><div class="cut-card-bottom"><h4>'+escape(a.titulo)+'</h4><div class="file-meta"><span>SVG · '+Math.round(a.bytes/1024)+' KB</span><a href="'+a.nome+'" download>Baixar ↓</a></div></div></article>').join('');
  document.querySelectorAll('[data-preview]').forEach(b=>b.addEventListener('click',()=>{const a=cuts.find(a=>a.nome===b.dataset.preview);$('preview-image').src=a.nome;$('preview-title').textContent=a.titulo;$('preview-download').href=a.nome;$('preview-dialog').showModal();}));
  $('close-preview').addEventListener('click',()=>$('preview-dialog').close());$('preview-dialog').addEventListener('click',e=>{if(e.target===$('preview-dialog')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
  const steps=[
    ['Laterais do lado A','Una os dois módulos da lateral A. Cole as camadas para obter a espessura de 6 mm e confira o alinhamento dos rasgos antes de apertar as fixações.','Comece pelo SVG de teste de encaixe. Use MDF 3 mm e verifique as folgas no seu material.'],
    ['Travessas em C','Instale as travessas nos encaixes da lateral A. Mantenha a estrutura apoiada em uma superfície plana e confira o esquadro.',''],
    ['Mesa de apoio e guia de entrada','Posicione a mesa de apoio sobre as travessas e monte a guia que recebe as peças. Confira a passagem livre da correia.',''],
    ['Rolete motriz e motor da correia','Instale o primeiro NEMA 17, no eixo X do shield, e monte o rolete motriz. Confira alinhamento e fixação do eixo.','Rev. 5.4: use ABS_01 e ABS_03. As notas da revisão descrevem porcas M3, parafusos radiais e o pino-eixo.'],
    ['Rolete livre e esticador, lado A','Instale as corrediças do esticador e prepare o eixo do rolete livre. Deixe curso suficiente para ajustar a tensão depois.','Rev. 5.4: use ABS_02 e a barra M8. Consulte o desenho do rolete; as notas especificam o empilhamento de porcas e arruelas.'],
    ['Correia','Passe a correia pelos roletes e pela mesa de apoio. Antes de tensionar, verifique se ela está centralizada e sem torção.',''],
    ['Lateral B','Feche o lado B alinhando travessas, eixo motriz e rolete livre. Aperte as fixações gradualmente, sem esmagar o MDF.','A montagem do pino-eixo e das porcas M8 deve seguir a revisão 5.4.'],
    ['Talas de emenda e aperto geral','Fixe as talas que unem os dois módulos. Ajuste os tensores por igual e confirme que a correia anda livre, sem roçar nas laterais.',''],
    ['Pórtico do desviador','Encaixe e fixe as pernas e o tampo do pórtico. Confira o esquadro e a posição do conjunto em relação à correia.',''],
    ['Motor e palheta do desviador','Instale o segundo NEMA 17, eixo Y. Posicione braço e palheta deixando passagem livre sobre a correia e verifique o batente de referência.','Rev. 5.4: use o braço com furo redondo e ABS_05, cubo da palheta.'],
    ['Rampa lateral e calha de descarga','Monte a saída lateral das peças desviadas e a calha para as peças que seguem reto. Confira a folga de passagem.','Rev. 5.4: as travas TA e TB da chapa 08 atualizam a fixação da calha em MDF.'],
    ['Suportes e sensores infravermelhos','Instale os dois sensores na mesma linha: o inferior para qualquer peça e o superior para as altas. Ajuste o alcance com amostras reais.','Entradas D9 e D10. O firmware usa SENSOR_ATIVO_BAIXO = 1; confirme a resposta do módulo instalado.'],
    ['Arduino UNO, CNC Shield V3 e drivers','Com o sistema desligado, encaixe o shield, configure os DRV8825 e conecte os motores X e Y. Confira orientação, alimentação e limite de corrente.','Rev. 5.4: o Arduino fica no alto do suporte da webcam, sobre quatro torres de 12 mm. Não use a antiga base lateral do guia.'],
    ['Pórtico da câmera e primeira partida','Monte o pórtico e a webcam voltada para a correia. Organize os cabos e teste sensores, emergência e palheta antes de alimentar peças.','Rev. 5.4: use a plataforma PA, paredes WP e anéis EA da chapa 08. Confira webcam-arduino.png e as notas de montagem.']
  ];
  $('assembly-steps').innerHTML=steps.map((s,i)=>'<details class="assembly-step"'+(i===0?' open':'')+'><summary><span class="step-number">'+String(i+1).padStart(2,'0')+'</span>'+s[0]+'</summary><div class="step-content"><p>'+s[1]+'</p>'+(s[2]?'<p class="revision">'+s[2]+'</p>':'')+'<a href="guia-montagem.pdf#page='+(i+5)+'" target="_blank" rel="noopener">Consultar página '+(i+5)+' do guia ↗</a><img src="guia-'+String(i+5).padStart(2,'0')+'.jpg" alt="Página '+(i+5)+' do guia ilustrando '+s[0].toLowerCase()+'" loading="lazy" width="678" height="960"></div></details>').join('');
  $('menu').addEventListener('click',()=>{const open=$('navegacao').classList.toggle('open');$('menu').setAttribute('aria-expanded',open?'true':'false');});
  document.querySelectorAll('#navegacao a').forEach(a=>a.addEventListener('click',()=>{$('navegacao').classList.remove('open');$('menu').setAttribute('aria-expanded','false');}));
  const observer=new IntersectionObserver(entries=>{for(const e of entries)if(e.isIntersecting)document.querySelectorAll('#navegacao a').forEach(a=>a.classList.toggle('active',a.hash==='#'+e.target.id));},{rootMargin:'-12% 0px -55% 0px'});document.querySelectorAll('section[id]').forEach(s=>observer.observe(s));
  try { window.iniciarVisualizador(); } catch(e) {$('model-error').hidden=false;$('model-error').textContent='A prévia 3D não está disponível neste navegador. Baixe os STL pelo pacote da revisão 5.4.';}
})();

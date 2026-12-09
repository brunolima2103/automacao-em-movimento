(() => {
  'use strict';
  // Small self-contained WebGL STL viewer. Vertices come from the project's original binary STL files.
  window.iniciarVisualizador=function(){
    const canvas=document.getElementById('model-canvas'),select=document.getElementById('model-select');
    const parts=MATERIAIS.arquivos.filter(a=>a.categoria==='3d');
    select.innerHTML=parts.map(p=>'<option value="'+p.nome+'">'+p.titulo+'</option>').join('');
    const gl=canvas.getContext('webgl',{antialias:true,alpha:true});
    if(!gl)throw new Error('WebGL indisponível');
    const vertex='attribute vec3 p; attribute vec3 n; uniform mat4 rotation; uniform float aspect; uniform float zoom; varying vec3 normal; varying vec3 pos; void main(){vec4 q=rotation*vec4(p,1.0);normal=(rotation*vec4(n,0.0)).xyz;pos=q.xyz;gl_Position=vec4(q.x*zoom/aspect,q.y*zoom,q.z*0.3,1.0);}';
    const fragment='precision mediump float; varying vec3 normal; varying vec3 pos; void main(){vec3 n=normalize(normal);float l=0.42+0.58*abs(dot(n,normalize(vec3(-0.6,0.8,1.1))));vec3 base=vec3(0.36,0.58,0.47);vec3 c=base*l+vec3(0.12)*pow(max(0.0,dot(n,normalize(vec3(0.4,0.7,1.0)))),24.0);gl_FragColor=vec4(c,1.0);}';
    function shader(type,code){const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;}
    const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vertex));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fragment));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('Shader inválido');gl.useProgram(program);
    const posBuffer=gl.createBuffer(),normalBuffer=gl.createBuffer();
    const pLoc=gl.getAttribLocation(program,'p'),nLoc=gl.getAttribLocation(program,'n'),rLoc=gl.getUniformLocation(program,'rotation'),aLoc=gl.getUniformLocation(program,'aspect'),zLoc=gl.getUniformLocation(program,'zoom');
    let count=0,yaw=.55,pitch=-.6,zoom=.8,drag=null,dirty=true;
    gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);
    function load(name){
      const encoded=window.MODELOS[name];if(!encoded)throw new Error('STL ausente');
      const raw=atob(encoded),bytes=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
      const dv=new DataView(bytes.buffer),triangles=dv.getUint32(80,true);
      if(84+triangles*50>bytes.length)throw new Error('STL inválido');
      const positions=new Float32Array(triangles*9),normals=new Float32Array(triangles*9),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
      for(let t=0;t<triangles;t++){
        const off=84+t*50;
        for(let v=0;v<3;v++)for(let k=0;k<3;k++){
          const index=t*9+v*3+k,value=dv.getFloat32(off+12+v*12+k*4,true);
          if(!Number.isFinite(value))throw new Error('Coordenada STL inválida');
          positions[index]=value;normals[index]=dv.getFloat32(off+k*4,true);min[k]=Math.min(min[k],value);max[k]=Math.max(max[k],value);
        }
      }
      const center=min.map((v,k)=>(v+max[k])/2),size=min.map((v,k)=>max[k]-v),radius=Math.hypot(...size)/2;
      if(radius<=0)throw new Error('Geometria vazia');
      // Swap Z and Y so print height is vertical in the viewer.
      for(let i=0;i<positions.length;i+=3){
        const x=(positions[i]-center[0])/radius,y=(positions[i+1]-center[1])/radius,z=(positions[i+2]-center[2])/radius;
        positions[i]=x;positions[i+1]=z;positions[i+2]=-y;
        const ny=normals[i+1];normals[i+1]=normals[i+2];normals[i+2]=-ny;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER,posBuffer);gl.bufferData(gl.ARRAY_BUFFER,positions,gl.STATIC_DRAW);gl.enableVertexAttribArray(pLoc);gl.vertexAttribPointer(pLoc,3,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ARRAY_BUFFER,normalBuffer);gl.bufferData(gl.ARRAY_BUFFER,normals,gl.STATIC_DRAW);gl.enableVertexAttribArray(nLoc);gl.vertexAttribPointer(nLoc,3,gl.FLOAT,false,0,0);
      count=triangles*3;document.getElementById('model-size').textContent=size.map(v=>v.toLocaleString('pt-BR',{maximumFractionDigits:1})).join(' × ')+' mm';
      document.getElementById('model-download').href=name;canvas.setAttribute('aria-label','Modelo 3D: '+parts.find(p=>p.nome===name).titulo+'. '+triangles+' triângulos. Arraste para girar.');dirty=true;
    }
    function draw(){
      if(!dirty)return;dirty=false;
      const r=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2),w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);if(!w||!h)return;
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const cy=Math.cos(yaw),sy=Math.sin(yaw),cx=Math.cos(pitch),sx=Math.sin(pitch);
      gl.uniformMatrix4fv(rLoc,false,new Float32Array([cy,sy*sx,-sy*cx,0,0,cx,sx,0,sy,-cy*sx,cy*cx,0,0,0,0,1]));
      gl.uniform1f(aLoc,w/h);gl.uniform1f(zLoc,zoom);gl.drawArrays(gl.TRIANGLES,0,count);
    }
    canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);});
    canvas.addEventListener('pointermove',e=>{if(!drag)return;yaw+=(e.clientX-drag.x)*.009;pitch=Math.max(-1.5,Math.min(1.5,pitch+(e.clientY-drag.y)*.009));drag={x:e.clientX,y:e.clientY};dirty=true;draw();});
    canvas.addEventListener('pointerup',()=>{drag=null;});canvas.addEventListener('pointercancel',()=>{drag=null;});
    canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.35,Math.min(2.5,zoom*Math.exp(-e.deltaY*.001)));dirty=true;draw();},{passive:false});
    canvas.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-'].includes(e.key))return;e.preventDefault();if(e.key==='ArrowLeft')yaw-=.2;if(e.key==='ArrowRight')yaw+=.2;if(e.key==='ArrowUp')pitch-=.2;if(e.key==='ArrowDown')pitch+=.2;if(e.key==='+')zoom=Math.min(2.5,zoom+.1);if(e.key==='-')zoom=Math.max(.35,zoom-.1);dirty=true;draw();});
    select.addEventListener('change',()=>{load(select.value);draw();});
    document.getElementById('model-left').addEventListener('click',()=>{yaw-=.4;dirty=true;draw();});
    document.getElementById('model-right').addEventListener('click',()=>{yaw+=.4;dirty=true;draw();});
    document.getElementById('model-reset').addEventListener('click',()=>{yaw=.55;pitch=-.6;zoom=.8;dirty=true;draw();});
    const resize=new ResizeObserver(()=>{dirty=true;draw();});resize.observe(canvas);load(parts[0].nome);draw();
  };
})();

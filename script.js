'use strict';

/*
 * Modify these values for the actual prototype.
 * No camera APIs, uploads, analytics, or skin analysis are used.
 */
const CONFIG = {
  customerName: '000',
  capturedDuration: 3000,
  analysisDuration: 3000,
  contentFade: 390,
  backgroundMorph: 1800
};
const app = document.querySelector('#app');
const screens = Object.fromEntries([...app.querySelectorAll('.screen')].map(node => [node.id, node]));
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
let screen = 'welcome';
let busy = false;
let timer = null;
let flowTransitionTimer = null;

// A single continuous canvas. It stays in place between brand screens.
// Its color fields come from the supplied design and its contour curves
// interpolate smoothly between the three compositions.
const flow = document.querySelector('#flow');
const ctx = flow.getContext('2d');
const W = 921, H = 2048;
const images = [1,2,5].map(n => {
  const image = new Image();
  image.src = 'assets/gradient-' + n + '.webp';
  return image;
});
let weights = [1,0,0], weightsFrom = [1,0,0], weightsTo = [1,0,0], morphStart = 0;

const ease = t => t * t * (3 - 2 * t);
const lerp = (a,b,t) => a + (b-a)*t;
function backgroundTo(index) {
  weightsFrom = weights.slice();
  weightsTo = [0,0,0];
  weightsTo[index] = 1;
  morphStart = performance.now();
}
function resize() {
  const bounds = app.getBoundingClientRect();
  const dpr = Math.min(devicePixelRatio || 1, 2);
  flow.width = Math.max(1,Math.round(bounds.width*dpr));
  flow.height = Math.max(1,Math.round(bounds.height*dpr));
}
new ResizeObserver(resize).observe(app);
resize();

// Each line consists of two connected cubic Bézier curves. All control
// points morph continuously between layouts; the same time-dependent
// deformation is applied to the entire sheet to keep neighboring lines flowing.
function layoutOne(u) {
  return [
    [400+200*u, 500+200*u],
    [470+30*u, 830],
    [430+140*u, 1050],
    [320+620*u, 1280],
    [100+1050*u, 1600],
    [-100+1500*u, 1980],
    [-150+1650*u, 2250]
  ];
}
function layoutTwo(u) {
  return [
    [-260+405*u, -250],
    [-240+385*u, 510],
    [-400+600*u, 1090],
    [90+440*u, 1250+180*u],
    [320+630*u, 1440+80*u],
    [250+1350*u, 1730-200*u],
    [-350+1800*u, 2300]
  ];
}
function layoutFive(u) {
  return [
    [-240,-340+900*u],
    [300+550*(1-u),-100+620*u],
    [850-310*u,60+520*u],
    [880-400*u,410+280*u],
    [970-480*u,850+140*u],
    [1110-660*u,1320+150*u],
    [1320-730*u,2100]
  ];
}
const layouts=[layoutOne,layoutTwo,layoutFive];

// An advancing, layered wave field keeps the entire contour sheet curving
// in place even after the background composition has finished morphing.
// The absolute animation clock is never reset by a screen transition.
function flowWarp(x,y,time,motion=true) {
  if(!motion) return [x,y];
  const nx=x/W, ny=y/H;
  return [
    x + 88*Math.sin(ny*4.5-time*.72+nx*.55)
      + 34*Math.sin(ny*8.2-time*.49+nx*.80),
    y + 73*Math.sin(nx*3.25+ny*1.8-time*.59)
      + 28*Math.cos(ny*5.1-time*.81+nx*2.1)
  ];
}
function cubic(a,b,c,d,t) {
  const v=1-t;
  return [
    v*v*v*a[0]+3*v*v*t*b[0]+3*v*t*t*c[0]+t*t*t*d[0],
    v*v*v*a[1]+3*v*v*t*b[1]+3*v*t*t*c[1]+t*t*t*d[1]
  ];
}
function smoothJoin(points) {
  // Align the two handles on either side of the join for a C1-like,
  // tangent-continuous curve rather than a sharp corner in the middle.
  const center=points[3], incoming=points[2], outgoing=points[4];
  const vx=outgoing[0]-incoming[0], vy=outgoing[1]-incoming[1];
  const length=Math.hypot(vx,vy)||1, ux=vx/length, uy=vy/length;
  const before=Math.hypot(center[0]-incoming[0],center[1]-incoming[1]);
  const after=Math.hypot(outgoing[0]-center[0],outgoing[1]-center[1]);
  points[2]=[center[0]-ux*before,center[1]-uy*before];
  points[4]=[center[0]+ux*after,center[1]+uy*after];
  return points;
}
function drawFlowLine(points,time,motion) {
  const samples=[];
  smoothJoin(points);
  // Sample each cubic and warp its entire length, not only its endpoints.
  for(let segment=0;segment<2;segment++){
    const a=segment*3;
    for(let j=segment?1:0;j<=24;j++){
      const point=cubic(points[a],points[a+1],points[a+2],points[a+3],j/24);
      samples.push(flowWarp(point[0],point[1],time,motion));
    }
  }
  ctx.beginPath();
  ctx.moveTo(...samples[0]);
  // Quadratic interpolation prevents angular-looking sample connections.
  for(let i=1;i<samples.length-1;i++){
    const p=samples[i], n=samples[i+1];
    ctx.quadraticCurveTo(p[0],p[1],(p[0]+n[0])/2,(p[1]+n[1])/2);
  }
  ctx.lineTo(...samples.at(-1));
  ctx.stroke();
}
function render(now) {
  const motion = !reducedMotion.matches;
  const p = motion ? ease(Math.max(0,Math.min(1,(now-morphStart)/CONFIG.backgroundMorph))) : 1;
  weights = weightsFrom.map((v,i)=>lerp(v,weightsTo[i],p));
  const time = motion ? now/1000 : 0;
  ctx.setTransform(flow.width/W,0,0,flow.height/H,0,0);
  ctx.fillStyle='#e5e5e5';
  ctx.fillRect(0,0,W,H);

  // The gradient is a moving color field rather than a still background.
  // Overscan prevents blank corners while the field drifts, bends and breathes.
  let accumulated=0;
  for (let i=0;i<3;i++) {
    const im=images[i], w=weights[i];
    if(!im.complete||!im.naturalWidth||w<.0001) continue;
    ctx.save();
    ctx.globalAlpha=w/(accumulated+w);
    accumulated+=w;
    const dx=motion?Math.sin(time*.31+i*1.25)*83+Math.sin(time*.17+i)*24:0;
    const dy=motion?Math.cos(time*.23+i*.85)*103+Math.sin(time*.37+i)*29:0;
    const angle=motion?Math.sin(time*.19+i*.63)*.038:0;
    const zoom=motion?1.015+.03*Math.sin(time*.27+i):1;
    ctx.translate(W/2+dx,H/2+dy);
    ctx.rotate(angle);
    ctx.scale(zoom,zoom);
    ctx.drawImage(im,-W/2-185,-H/2-195,W+370,H+390);
    ctx.restore();
  }
  ctx.globalAlpha=1;

  // Two slow, overlapping color pools travel with different phases.
  // The restrained opacity preserves the source's lavender-white palette.
  if(motion){
    const gx=W*(.50+.26*Math.sin(time*.28)), gy=H*(.53+.22*Math.cos(time*.23));
    const glow=ctx.createRadialGradient(gx,gy,0,gx,gy,H*.43);
    glow.addColorStop(0,'rgba(244,246,255,.21)');
    glow.addColorStop(.45,'rgba(246,247,255,.10)');
    glow.addColorStop(1,'rgba(246,247,255,0)');
    ctx.fillStyle=glow;ctx.fillRect(0,0,W,H);
    const bx=W*(.55+.32*Math.cos(time*.24+1.6)), by=H*(.54+.26*Math.sin(time*.19+1.1));
    const tint=ctx.createRadialGradient(bx,by,0,bx,by,H*.37);
    tint.addColorStop(0,'rgba(110,117,205,.09)');
    tint.addColorStop(1,'rgba(110,117,205,0)');
    ctx.fillStyle=tint;ctx.fillRect(0,0,W,H);
  }
  // Fade lines into the pale portions of the gradient field.
  const lineGradient=ctx.createLinearGradient(0,0,0,H);
  const stops=[0,.18,.38,.52,.69,.83,1];
  const profiles=[
    [0,0,0,.09,.25,.35,.36],
    [0,.13,.26,.48,.65,.47,.43],
    [.48,.55,.58,.45,.24,.04,0]
  ];
  stops.forEach((s,i)=>{
    let a=weights.reduce((sum,w,j)=>sum+w*profiles[j][i],0);
    lineGradient.addColorStop(s,'rgba(242,246,255,'+a+')');
  });
  ctx.strokeStyle=lineGradient;
  ctx.lineWidth=2.55;
  ctx.lineCap='round';
  ctx.lineJoin='round';
  for(let j=0;j<35;j++){
    const u=j/34;
    const sets=layouts.map(fn=>fn(u));
    const points=sets[0].map((_,k)=>{
      let x=0,y=0;
      for(let i=0;i<3;i++){x+=sets[i][k][0]*weights[i];y+=sets[i][k][1]*weights[i];}
      return [x,y];
    });
    drawFlowLine(points,time,motion);
  }
  requestAnimationFrame(render);
}
requestAnimationFrame(render);

const labels={
  welcome:'시작 화면',consent:'촬영 동의 화면',camera:'샘플 촬영 화면',
  captured:'피부 정보 수집 중',analysis:'피부 지형 분석 중',
  ready:'결과 확인 준비 완료',result:'피부 지형 결과'
};
document.querySelector('#customer-name').textContent=CONFIG.customerName+'님의';
const dotColors=['#fff','#eff5fc','#d3e5f6','#b3c9e9','#8fadd7','#668bbf','#3e65aa','#2b4b98','#173381','#101c6b','#142977','#28529c','#6c9aca','#c0d7ed'];
dotColors.forEach((color,i)=>{
  const dot=document.createElement('i');
  dot.style.setProperty('--angle',i*360/dotColors.length+'deg');
  dot.style.setProperty('--dot-color',color);
  dot.setAttribute('aria-hidden','true');
  document.querySelector('.spinner').append(dot);
});

function clearTimer(){
  clearTimeout(timer);
  timer=null;
}
function armTimer(){
  clearTimer();
  if(screen==='captured'){
    timer=setTimeout(()=>{ if(screen==='captured') go('analysis'); },CONFIG.capturedDuration);
  }
  if(screen==='analysis'){
    timer=setTimeout(()=>{ if(screen==='analysis') go('ready'); },CONFIG.analysisDuration);
  }
}

// Navigation commands are locked during a transition, preventing duplicate
// captures, and all timers are cancelled when the user navigates backward.
function beginFlowTransition(){
  clearTimeout(flowTransitionTimer);
  if(reducedMotion.matches) return;
  // Blur the still-running Canvas, not a frozen snapshot.
  app.classList.add('is-flow-transition');
  flowTransitionTimer=setTimeout(()=>{
    app.classList.remove('is-flow-transition');
    flowTransitionTimer=null;
  }, CONFIG.contentFade*2+210);
}
async function go(next,options={}){
  if(busy||next===screen||!screens[next]) return;
  busy=true;
  clearTimer();
  const prev=screen, old=screens[prev], incoming=screens[next];
  const duration=reducedMotion.matches?0:CONFIG.contentFade;
  old.inert=true;
  if(next==='consent') backgroundTo(1);
  if(next==='welcome') backgroundTo(0);
  if(next==='analysis') backgroundTo(2);
  const enteringPhoto=next==='camera'&&prev==='consent';
  const leavingPhoto=prev==='captured'&&next==='analysis';
  const capture=prev==='camera'&&next==='captured';
  if(!capture) beginFlowTransition();
  if(enteringPhoto||leavingPhoto){
    old.classList.add('fade-blur');
    if(enteringPhoto) app.classList.add('is-blurring');
  }
  if(capture&&!reducedMotion.matches){
    const flash=old.querySelector('.flash');
    flash.classList.add('is-flashing');
    await sleep(180);
    flash.classList.remove('is-flashing');
  }
  old.classList.remove('is-active');
  if(next==='analysis'||next==='ready') app.classList.add('show-lockup');
  else app.classList.remove('show-lockup');

  // The welcome text/buttons alone fade; its background keeps flowing.
  // Same dark-blue logo stays visible when analysis changes to ready.
  await sleep(capture?70:duration);
  old.hidden=true;
  old.classList.remove('fade-blur');
  screen=next;
  app.dataset.screen=screen;
  app.classList.remove('is-blurring');
  incoming.hidden=false;
  incoming.inert=false;
  if(next==='result') incoming.scrollTop=0;
  await nextFrame();
  incoming.classList.add('is-active');
  document.querySelector('#announcement').textContent=labels[next];
  busy=false;
  armTimer();
}

async function press(button, action){
  if(busy) return;
  // A short pressed effect is also visible for mouse and keyboard clicks.
  button.classList.add('is-pressed');
  if(!reducedMotion.matches) await sleep(115);
  button.classList.remove('is-pressed');
  if(busy) return;
  switch(action){
    case 'start':go('consent');break;
    case 'consent':go('camera');break;
    case 'back-consent':go('consent');break;
    case 'back-camera':go('camera');break;
    case 'capture':go('captured');break;
    case 'result':go('result');break;
    case 'restart':go('welcome');break;
    case 'privacy':document.querySelector('#privacy-dialog').showModal();break;
    case 'album':document.querySelector('#album-dialog').showModal();break;
    case 'close-dialog':button.closest('dialog').close();break;
  }
}
app.addEventListener('click',event=>{
  const button=event.target.closest('button[data-action]');
  if(!button||button.disabled) return;
  press(button,button.dataset.action);
});
// Native dialogs support Escape and keyboard focus containment.
for(const dialog of document.querySelectorAll('dialog')){
  dialog.addEventListener('click',event=>{if(event.target===dialog) dialog.close();});
}

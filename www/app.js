/* =========================================================
   BEAST MODE — Study Tracker — app logic
   Vanilla JS, localStorage persistence, Chart.js visuals,
   Web Audio ambient tones, best-effort native notifications.
   ========================================================= */

const STORAGE_KEY = 'beast_mode_v1';
const PALETTE = ['#2FB6A3','#F2B705','#FF5A36','#5B7FA6','#8C6BB5','#4A9E94'];
const HEATMAP_COLORS = ['#252A35','#1D6E63','#219E8A','#2FB6A3','#6BE0CF'];

const QUOTES = [
  "Your parents didn't struggle for years so you could scroll for one more minute.",
  "Somewhere right now, someone with your exact schedule is studying instead of quitting.",
  "The version of you that gets the offer letter doesn't stop at 45 minutes.",
  "Your friends aren't smarter. They just didn't stop today.",
  "This feeling passes in ten seconds. Regret doesn't.",
  "Nobody remembers the day you almost quit. They remember the day you didn't.",
  "You already paid the hard part — starting. Don't refund it now.",
  "Every topic you skip today is a question you'll freeze on later.",
  "You said you wanted a comeback. This is what the comeback feels like — uncomfortable.",
  "The gap between you and the topper isn't talent. It's this exact moment.",
  "Future you is watching. Don't make future you carry this too.",
  "Comfortable now, or capable later. Pick one.",
  "You've done harder things than 15 more minutes. Prove it.",
  "This is the boring middle part nobody posts about. Push through it anyway.",
  "Your CGPA isn't the goal. Becoming someone who doesn't quit is.",
  "One more paragraph. One more problem. That's the whole game.",
  "You're not tired of studying. You're tired of being average at it.",
  "The exam doesn't care how you feel right now. So don't let feelings decide.",
  "Discipline is just doing it anyway, especially when it's this exact moment.",
  "Quitting at 45 feels the same as quitting at 5. Don't let it feel normal.",
  "Nobody is coming to save your semester except the person reading this.",
  "You're one focused hour away from actually believing in yourself again."
];

const DEFAULT_DATA = {
  settings: {
    dailyGoalHours: 6,
    beastThresholdHours: 3,
    defaultWorkMin: 50,
    defaultBreakMin: 10,
    categories: [
      { id:'coursework', name:'Coursework', color:'#2FB6A3' },
      { id:'research',   name:'Research',   color:'#F2B705' },
      { id:'capstone',   name:'Capstone',   color:'#FF5A36' }
    ]
  },
  sessions: [], // {id,date,catId,topic,minutes,distractions,cutShort,block,ts}
  exams: []     // {id,name,date,notifyDays,notifId}
};

let DATA = loadData();
let timerState = null;
let tickHandle = null;
let weekOffset = 0;
let charts = { bar:null, pie:null };
let audioCtx=null, oscLeft=null, oscRight=null, noiseSource=null, gainNode=null;

/* ---------------- persistence ---------------- */
function loadData(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if(!raw) return structuredClone(DEFAULT_DATA);
    const parsed = JSON.parse(raw);
    if(!parsed.settings || !parsed.sessions || !parsed.exams) return structuredClone(DEFAULT_DATA);
    return parsed;
  }catch(e){ return structuredClone(DEFAULT_DATA); }
}
function saveData(){ localStorage.setItem(STORAGE_KEY, JSON.stringify(DATA)); }

/* ---------------- helpers ---------------- */
function fmtISO(d){
  const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,'0'), day=String(d.getDate()).padStart(2,'0');
  return `${y}-${m}-${day}`;
}
function todayISO(){ return fmtISO(new Date()); }
function catById(id){ return DATA.settings.categories.find(c=>c.id===id) || {id, name:id, color:'#8A8F98'}; }
function escapeHTML(s){ const d=document.createElement('div'); d.textContent=s; return d.innerHTML; }
function capitalize(s){ return s.charAt(0).toUpperCase()+s.slice(1); }
function vibrate(pattern){ if(navigator.vibrate) navigator.vibrate(pattern); }
function formatDuration(min){
  min = Math.round(min);
  const h = Math.floor(min/60), m = min%60;
  return h<=0 ? `${m}m` : `${h}h ${m}m`;
}
function formatHM(min){
  min = Math.round(min);
  return `${Math.floor(min/60)}h ${min%60}m`;
}
function classifyBlock(d){
  const h = d.getHours();
  if(h>=4 && h<12) return 'morning';
  if(h>=12 && h<18) return 'noon';
  return 'night';
}
function mondayOf(d){
  const day = d.getDay();
  const diff = (day===0 ? -6 : 1-day);
  const m = new Date(d);
  m.setDate(d.getDate()+diff);
  m.setHours(0,0,0,0);
  return m;
}
function currentWeekStart(){
  const base = mondayOf(new Date());
  base.setDate(base.getDate() + weekOffset*7);
  return base;
}
function hashCode(str){
  let h=0;
  for(let i=0;i<str.length;i++){ h=(h<<5)-h+str.charCodeAt(i); h|=0; }
  return h;
}

/* ---------------- streak ---------------- */
function computeStreak(){
  const goalMin = DATA.settings.dailyGoalHours*60;
  const totals = {};
  DATA.sessions.forEach(s=>{ totals[s.date]=(totals[s.date]||0)+s.minutes; });
  let streak=0;
  const cursor = new Date();
  const todayStr = todayISO();
  while(true){
    const iso = fmtISO(cursor);
    const t = totals[iso]||0;
    if(t>=goalMin) streak++;
    else if(iso!==todayStr) break;
    cursor.setDate(cursor.getDate()-1);
  }
  return streak;
}

/* ---------------- TAB SWITCHING ---------------- */
document.querySelectorAll('.tab').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v=>v.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('view-'+btn.dataset.view).classList.add('active');
    if(btn.dataset.view==='stats') renderStats();
    if(btn.dataset.view==='exams') renderExams();
  });
});

/* ---------------- TODAY VIEW ---------------- */
function setRing(id, r, pct){
  const circ = 2*Math.PI*r;
  const el = document.getElementById(id);
  el.style.strokeDasharray = circ;
  el.style.strokeDashoffset = circ*(1-Math.max(0,Math.min(pct,1)));
}

function renderToday(){
  document.getElementById('todayDateLabel').textContent =
    new Date().toLocaleDateString('en-US',{weekday:'long', day:'numeric', month:'long'});

  const iso = todayISO();
  const todaySessions = DATA.sessions.filter(s=>s.date===iso);
  const totalMin = todaySessions.reduce((s,x)=>s+x.minutes,0);
  const beastMin = todaySessions.filter(s=>s.distractions===0).reduce((s,x)=>s+x.minutes,0);
  const goalMin = DATA.settings.dailyGoalHours*60;
  const beastGoalMin = DATA.settings.beastThresholdHours*60;

  document.getElementById('totalStudiedLabel').textContent = formatHM(totalMin);
  document.getElementById('goalProgressLabel').textContent = `${formatHM(totalMin)} / ${DATA.settings.dailyGoalHours}h`;
  document.getElementById('beastProgressLabel').textContent = `${formatHM(beastMin)} / ${DATA.settings.beastThresholdHours}h clean`;

  setRing('goalRing', 96, totalMin/goalMin);
  setRing('beastRing', 72, beastMin/beastGoalMin);

  document.getElementById('app').classList.toggle('beast-mode-on', beastMin >= beastGoalMin && beastGoalMin>0);
  document.getElementById('streakNum').textContent = computeStreak();

  ['morning','noon','night'].forEach(block=>{
    const list = todaySessions.filter(s=>s.block===block).sort((a,b)=>b.ts-a.ts);
    const total = list.reduce((s,x)=>s+x.minutes,0);
    document.getElementById('total'+capitalize(block)).textContent = formatDuration(total);
    const container = document.getElementById('list'+capitalize(block));
    container.innerHTML = list.length ? list.map(sessionRowHTML).join('') : '<div class="empty-mini">Nothing logged yet</div>';
  });
}

function sessionRowHTML(s){
  const cat = catById(s.catId);
  const time = new Date(s.ts).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'});
  return `<div class="session-row">
    <span class="sr-cat-dot" style="background:${cat.color}"></span>
    <div class="sr-body">
      <div class="sr-topic">${escapeHTML(s.topic || cat.name)}</div>
      <div class="sr-meta">${cat.name} • ${time}${s.distractions ? ' • '+s.distractions+' distraction'+(s.distractions>1?'s':'') : ''}</div>
    </div>
    <div class="sr-duration">${formatDuration(s.minutes)}${s.cutShort ? '<span class="sr-cut">cut</span>' : ''}</div>
  </div>`;
}

/* ---------------- SESSION SETUP SHEET ---------------- */
const setupOverlay = document.getElementById('setupOverlay');
function renderCatChips(){
  const row = document.getElementById('catChipRow');
  row.innerHTML = '';
  DATA.settings.categories.forEach((cat,i)=>{
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (i===0 ? ' active' : '');
    chip.textContent = cat.name;
    chip.dataset.catId = cat.id;
    chip.addEventListener('click', ()=>{
      row.querySelectorAll('.chip').forEach(c=>c.classList.remove('active'));
      chip.classList.add('active');
    });
    row.appendChild(chip);
  });
}
document.getElementById('startFocusBtn').addEventListener('click', ()=>{
  document.getElementById('topicInput').value = '';
  document.getElementById('workMinInput').value = DATA.settings.defaultWorkMin;
  document.getElementById('breakMinInput').value = DATA.settings.defaultBreakMin;
  renderCatChips();
  setupOverlay.classList.add('open');
});
document.getElementById('cancelSetupBtn').addEventListener('click', ()=> setupOverlay.classList.remove('open'));
setupOverlay.addEventListener('click', e=>{ if(e.target===setupOverlay) setupOverlay.classList.remove('open'); });
document.getElementById('beginSessionBtn').addEventListener('click', ()=>{
  const activeChip = document.querySelector('#catChipRow .chip.active');
  const catId = activeChip ? activeChip.dataset.catId : DATA.settings.categories[0].id;
  const topic = document.getElementById('topicInput').value.trim();
  const workMin = Math.max(1, parseInt(document.getElementById('workMinInput').value) || DATA.settings.defaultWorkMin);
  const breakMin = Math.max(1, parseInt(document.getElementById('breakMinInput').value) || DATA.settings.defaultBreakMin);
  setupOverlay.classList.remove('open');
  startFocusSession({ catId, topic, workMin, breakMin });
});

/* ---------------- POMODORO ENGINE ---------------- */
const focusOverlay = document.getElementById('focusOverlay');
const motivateOverlay = document.getElementById('motivateOverlay');
const completeOverlay = document.getElementById('completeOverlay');

function startFocusSession(opts){
  timerState = {
    catId: opts.catId,
    topic: opts.topic || catById(opts.catId).name,
    workMin: opts.workMin,
    breakMin: opts.breakMin,
    phase: 'work',
    remainingSec: opts.workMin*60,
    totalSec: opts.workMin*60,
    distractions: 0,
    paused: false,
    wasPausedByVisibility: false,
    block: classifyBlock(new Date())
  };
  document.getElementById('focusTopicLabel').textContent = timerState.topic;
  document.getElementById('focusCatLabel').textContent = catById(timerState.catId).name;
  document.getElementById('distractCount').textContent = '0';
  document.getElementById('distractBtn').style.display = 'flex';
  document.getElementById('focusRingProgress').style.stroke = '#FF5A36';
  document.getElementById('pauseResumeBtn').textContent = 'Pause';
  updateFocusRing();
  updateFocusTimeLabel();
  focusOverlay.classList.add('open');
  clearInterval(tickHandle);
  tickHandle = setInterval(tickTimer, 1000);
}

function tickTimer(){
  if(!timerState || timerState.paused) return;
  timerState.remainingSec--;
  if(timerState.remainingSec<=0){
    if(timerState.phase==='work') completeWorkPhase(false);
    else completeBreakPhase();
    return;
  }
  updateFocusRing();
  updateFocusTimeLabel();
}
function updateFocusRing(){
  const r=112, circ=2*Math.PI*r;
  const elapsed = timerState.totalSec - timerState.remainingSec;
  const pct = timerState.totalSec>0 ? elapsed/timerState.totalSec : 0;
  const el = document.getElementById('focusRingProgress');
  el.style.strokeDasharray = circ;
  el.style.strokeDashoffset = circ*pct;
}
function updateFocusTimeLabel(){
  const m = Math.floor(timerState.remainingSec/60);
  const s = timerState.remainingSec%60;
  document.getElementById('focusTimeLabel').textContent = `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

function completeWorkPhase(cutShort){
  clearInterval(tickHandle);
  const elapsedSec = timerState.totalSec - timerState.remainingSec;
  const minutes = cutShort ? Math.max(1, Math.round(elapsedSec/60)) : timerState.workMin;
  const session = {
    id: 's'+Date.now()+Math.random().toString(36).slice(2,7),
    date: todayISO(),
    catId: timerState.catId,
    topic: timerState.topic,
    minutes,
    distractions: timerState.distractions,
    cutShort,
    block: timerState.block,
    ts: Date.now()
  };
  DATA.sessions.push(session);
  saveData();
  stopAmbientSound();
  focusOverlay.classList.remove('open');
  renderToday();
  showCompleteOverlay(session);
}
function showCompleteOverlay(session){
  const cat = catById(session.catId);
  document.getElementById('completeSummary').textContent = `${formatDuration(session.minutes)} · ${cat.name}${session.cutShort ? ' · cut short' : ''}`;
  completeOverlay.classList.add('open');
}
document.getElementById('doneForNowBtn').addEventListener('click', ()=>{
  completeOverlay.classList.remove('open');
  timerState = null;
});
document.getElementById('startBreakBtn').addEventListener('click', ()=>{
  completeOverlay.classList.remove('open');
  startBreakPhase();
});

function startBreakPhase(){
  timerState.phase = 'break';
  timerState.remainingSec = timerState.breakMin*60;
  timerState.totalSec = timerState.remainingSec;
  timerState.paused = false;
  document.getElementById('focusTopicLabel').textContent = 'Break';
  document.getElementById('focusCatLabel').textContent = 'Relax for a bit';
  document.getElementById('distractBtn').style.display = 'none';
  document.getElementById('focusRingProgress').style.stroke = '#2FB6A3';
  document.getElementById('pauseResumeBtn').textContent = 'Pause';
  updateFocusRing();
  updateFocusTimeLabel();
  focusOverlay.classList.add('open');
  clearInterval(tickHandle);
  tickHandle = setInterval(tickTimer, 1000);
}
function completeBreakPhase(){
  clearInterval(tickHandle);
  vibrate([200,100,200]);
  focusOverlay.classList.remove('open');
  timerState = null;
}

/* stop button: work phase asks for confirmation with a motivational nudge;
   break phase just ends quietly. */
document.getElementById('stopSessionBtn').addEventListener('click', ()=>{
  if(!timerState) return;
  if(timerState.phase==='break'){ completeBreakPhase(); return; }
  timerState.paused = true;
  vibrate([80,40,80,40,160]);
  showMotivateOverlay();
});
function showMotivateOverlay(){
  document.getElementById('motivateText').textContent = QUOTES[Math.floor(Math.random()*QUOTES.length)];
  motivateOverlay.classList.add('open');
}
document.getElementById('keepGoingBtn').addEventListener('click', ()=>{
  motivateOverlay.classList.remove('open');
  if(timerState) timerState.paused = false;
});
document.getElementById('endAnywayBtn').addEventListener('click', ()=>{
  motivateOverlay.classList.remove('open');
  completeWorkPhase(true);
});

/* manual pause/resume */
document.getElementById('pauseResumeBtn').addEventListener('click', ()=>{
  if(!timerState) return;
  timerState.paused = !timerState.paused;
  document.getElementById('pauseResumeBtn').textContent = timerState.paused ? 'Resume' : 'Pause';
});

/* distraction tap */
document.getElementById('distractBtn').addEventListener('click', ()=>{
  if(!timerState || timerState.phase!=='work') return;
  timerState.distractions++;
  document.getElementById('distractCount').textContent = timerState.distractions;
  vibrate(50);
});

/* auto-pause + auto-count when the user leaves the app mid work-session */
document.addEventListener('visibilitychange', ()=>{
  if(!timerState || timerState.phase!=='work') return;
  if(document.hidden){
    if(!timerState.paused){
      timerState.paused = true;
      timerState.wasPausedByVisibility = true;
      timerState.distractions++;
      document.getElementById('distractCount').textContent = timerState.distractions;
    }
  }
});

/* ---------------- AMBIENT SOUND ---------------- */
function ensureAudioCtx(){
  if(!audioCtx) audioCtx = new (window.AudioContext||window.webkitAudioContext)();
  if(audioCtx.state==='suspended') audioCtx.resume();
}
function stopAmbientSound(){
  if(oscLeft){ try{oscLeft.stop();}catch(e){} oscLeft=null; }
  if(oscRight){ try{oscRight.stop();}catch(e){} oscRight=null; }
  if(noiseSource){ try{noiseSource.stop();}catch(e){} noiseSource=null; }
  document.querySelectorAll('.sound-opt').forEach(b=>b.classList.remove('active'));
  const offBtn = document.querySelector('.sound-opt[data-tone="off"]');
  if(offBtn) offBtn.classList.add('active');
}
function playBinauralBeat(baseFreq, beatFreq, volume){
  ensureAudioCtx();
  stopAmbientSound();
  const merger = audioCtx.createChannelMerger(2);
  gainNode = audioCtx.createGain();
  gainNode.gain.value = volume/100;
  oscLeft = audioCtx.createOscillator();
  oscRight = audioCtx.createOscillator();
  oscLeft.frequency.value = baseFreq;
  oscRight.frequency.value = baseFreq + beatFreq;
  oscLeft.connect(merger,0,0);
  oscRight.connect(merger,0,1);
  merger.connect(gainNode);
  gainNode.connect(audioCtx.destination);
  oscLeft.start(); oscRight.start();
}
function playBrownNoise(volume){
  ensureAudioCtx();
  stopAmbientSound();
  const bufferSize = 2*audioCtx.sampleRate;
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  let lastOut = 0;
  for(let i=0;i<bufferSize;i++){
    const white = Math.random()*2-1;
    data[i] = (lastOut + 0.02*white)/1.02;
    lastOut = data[i];
    data[i] *= 3.5;
  }
  noiseSource = audioCtx.createBufferSource();
  noiseSource.buffer = buffer;
  noiseSource.loop = true;
  gainNode = audioCtx.createGain();
  gainNode.gain.value = volume/100;
  noiseSource.connect(gainNode);
  gainNode.connect(audioCtx.destination);
  noiseSource.start();
}
document.querySelectorAll('.sound-opt').forEach(btn=>{
  btn.addEventListener('click', ()=>{
    document.querySelectorAll('.sound-opt').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    const vol = parseInt(document.getElementById('soundVolume').value);
    const tone = btn.dataset.tone;
    if(tone==='off') stopAmbientSound();
    else if(tone==='40') playBinauralBeat(200, 40, vol);
    else if(tone==='brown') playBrownNoise(vol);
  });
});
document.getElementById('soundVolume').addEventListener('input', ()=>{
  if(gainNode) gainNode.gain.value = document.getElementById('soundVolume').value/100;
});
document.getElementById('soundToggleBtn').addEventListener('click', ()=>{
  document.getElementById('soundPanel').classList.toggle('open');
});

/* ---------------- STATS VIEW ---------------- */
function renderStats(){
  document.getElementById('streakBig').textContent = computeStreak() + ' days';
  const monday = currentWeekStart();
  document.getElementById('weekLabel').textContent =
    weekOffset===0 ? 'This week' : weekOffset===-1 ? 'Last week' : monday.toLocaleDateString('en-US',{day:'numeric',month:'short'}) + ' – ' + new Date(monday.getTime()+6*86400000).toLocaleDateString('en-US',{day:'numeric',month:'short'});
  renderWeekBar(monday);
  renderPie(monday);
  renderHeatmap();
}
document.getElementById('prevWeekBtn').addEventListener('click', ()=>{ weekOffset--; renderStats(); });
document.getElementById('nextWeekBtn').addEventListener('click', ()=>{ weekOffset = Math.min(0, weekOffset+1); renderStats(); });

function renderWeekBar(monday){
  const days = [];
  for(let i=0;i<7;i++){ const d=new Date(monday); d.setDate(monday.getDate()+i); days.push(d); }
  const hours = days.map(d=>{
    const iso = fmtISO(d);
    return DATA.sessions.filter(s=>s.date===iso).reduce((s,x)=>s+x.minutes,0)/60;
  });
  const goalH = DATA.settings.dailyGoalHours;
  const labels = days.map(d=>d.toLocaleDateString('en-US',{weekday:'short'}));
  const colors = hours.map(h => h>=goalH ? '#2FB6A3' : '#FF5A36');

  const ctx = document.getElementById('weekBarChart').getContext('2d');
  if(charts.bar) charts.bar.destroy();
  charts.bar = new Chart(ctx, {
    type:'bar',
    data:{ labels, datasets:[
      { data:hours, backgroundColor:colors, borderRadius:4, barPercentage:0.6 },
      { type:'line', data:labels.map(()=>goalH), borderColor:'#F2B705', borderDash:[5,4], borderWidth:1.5, pointRadius:0 }
    ]},
    options:{
      responsive:true, maintainAspectRatio:false,
      plugins:{ legend:{display:false} },
      scales:{
        x:{ ticks:{ color:'#8A8F98', font:{size:10} }, grid:{display:false} },
        y:{ ticks:{ color:'#8A8F98', font:{size:10} }, grid:{color:'rgba(138,143,152,0.12)'} }
      }
    }
  });
}

function renderPie(monday){
  const sunday = new Date(monday.getTime()+6*86400000);
  const weekSessions = DATA.sessions.filter(s=>{
    const d = new Date(s.date+'T00:00:00');
    return d>=monday && d<=sunday;
  });
  const totals = {};
  weekSessions.forEach(s=>{ totals[s.catId] = (totals[s.catId]||0) + s.minutes; });
  const catIds = Object.keys(totals);
  const labels = catIds.map(id=>catById(id).name);
  const values = catIds.map(id=>totals[id]/60);
  const colors = catIds.map(id=>catById(id).color);

  const ctx = document.getElementById('catPieChart').getContext('2d');
  if(charts.pie) charts.pie.destroy();
  const legend = document.getElementById('pieLegend');
  legend.innerHTML = values.length
    ? labels.map((l,i)=>`<span class="legend-item"><span class="legend-dot" style="background:${colors[i]}"></span>${l} — ${values[i].toFixed(1)}h</span>`).join('')
    : '<span class="legend-item">No sessions logged this week.</span>';

  charts.pie = new Chart(ctx, {
    type:'doughnut',
    data:{ labels, datasets:[{ data: values.length?values:[1], backgroundColor: values.length?colors:['#252A35'], borderWidth:0 }] },
    options:{ responsive:true, maintainAspectRatio:false, cutout:'62%', plugins:{ legend:{display:false}, tooltip:{enabled:values.length>0} } }
  });
}

function renderHeatmap(){
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.getElementById('heatmapSvg');
  svg.innerHTML = '';
  const totals = {};
  DATA.sessions.forEach(s=>{ totals[s.date]=(totals[s.date]||0)+s.minutes; });
  const goalMin = DATA.settings.dailyGoalHours*60;
  const weeksCount = 18, cell=11, gap=3, leftPad=4, topPad=14;
  const thisMonday = mondayOf(new Date());
  const today = new Date();
  const width = leftPad*2 + weeksCount*(cell+gap);
  const height = topPad + 7*(cell+gap);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('width', width);
  svg.setAttribute('height', height);

  let lastMonth = -1;
  for(let col=0; col<weeksCount; col++){
    const colMonday = new Date(thisMonday);
    colMonday.setDate(thisMonday.getDate() - (weeksCount-1-col)*7);
    if(colMonday.getMonth() !== lastMonth){
      lastMonth = colMonday.getMonth();
      const label = document.createElementNS(svgNS,'text');
      label.setAttribute('x', leftPad + col*(cell+gap));
      label.setAttribute('y', 10);
      label.setAttribute('fill', '#585E68');
      label.setAttribute('font-size', '8');
      label.textContent = colMonday.toLocaleDateString('en-US',{month:'short'});
      svg.appendChild(label);
    }
    for(let row=0; row<7; row++){
      const d = new Date(colMonday);
      d.setDate(colMonday.getDate()+row);
      if(d > today) continue;
      const iso = fmtISO(d);
      const t = totals[iso]||0;
      let level = 0;
      if(t>=goalMin) level=4;
      else if(t>=goalMin*0.5) level=3;
      else if(t>=goalMin*0.25) level=2;
      else if(t>0) level=1;
      const rect = document.createElementNS(svgNS,'rect');
      rect.setAttribute('x', leftPad + col*(cell+gap));
      rect.setAttribute('y', topPad + row*(cell+gap));
      rect.setAttribute('width', cell);
      rect.setAttribute('height', cell);
      rect.setAttribute('rx', 2);
      rect.setAttribute('fill', HEATMAP_COLORS[level]);
      const titleEl = document.createElementNS(svgNS,'title');
      titleEl.textContent = `${iso}: ${(t/60).toFixed(1)}h`;
      rect.appendChild(titleEl);
      svg.appendChild(rect);
    }
  }
}

/* ---------------- EXAMS VIEW ---------------- */
const examOverlay = document.getElementById('examOverlay');
document.getElementById('addExamBtn').addEventListener('click', ()=>{
  document.getElementById('examNameInput').value = '';
  document.getElementById('examDateInput').value = todayISO();
  document.querySelectorAll('#notifyChipRow .chip').forEach(c=>c.classList.remove('active'));
  document.querySelector('#notifyChipRow .chip[data-days="0"]').classList.add('active');
  examOverlay.classList.add('open');
});
document.getElementById('cancelExamBtn').addEventListener('click', ()=> examOverlay.classList.remove('open'));
examOverlay.addEventListener('click', e=>{ if(e.target===examOverlay) examOverlay.classList.remove('open'); });
document.querySelectorAll('#notifyChipRow .chip').forEach(chip=>{
  chip.addEventListener('click', ()=>{
    document.querySelectorAll('#notifyChipRow .chip').forEach(c=>c.classList.remove('active'));
    chip.classList.add('active');
  });
});
document.getElementById('saveExamBtn').addEventListener('click', async ()=>{
  const name = document.getElementById('examNameInput').value.trim();
  const date = document.getElementById('examDateInput').value;
  if(!name || !date) return;
  const activeChip = document.querySelector('#notifyChipRow .chip.active');
  const notifyDays = activeChip ? parseInt(activeChip.dataset.days) : 0;
  const exam = { id:'e'+Date.now()+Math.random().toString(36).slice(2,7), name, date, notifyDays, notifId:null };
  DATA.exams.push(exam);
  saveData();
  examOverlay.classList.remove('open');
  renderExams();
  await scheduleExamNotification(exam);
  saveData();
});

function renderExams(){
  const list = document.getElementById('examsList');
  const sorted = DATA.exams.slice().sort((a,b)=>a.date.localeCompare(b.date));
  if(sorted.length===0){
    list.innerHTML = '<div class="empty-mini">No exams or deadlines added yet.</div>';
    return;
  }
  const today = new Date(); today.setHours(0,0,0,0);
  list.innerHTML = sorted.map(exam=>{
    const d = new Date(exam.date+'T00:00:00');
    const diffDays = Math.round((d-today)/86400000);
    let cls='far', label;
    if(diffDays<0){ cls='far'; label='passed'; }
    else if(diffDays===0){ cls='urgent'; label='today!'; }
    else if(diffDays<=3){ cls='urgent'; label=diffDays+'d left'; }
    else if(diffDays<=7){ cls='soon'; label=diffDays+'d left'; }
    else { cls='far'; label=diffDays+'d left'; }
    const dateLabel = d.toLocaleDateString('en-US',{weekday:'short', day:'numeric', month:'short', year:'numeric'});
    return `<div class="exam-row">
      <div class="exam-body">
        <div class="exam-name">${escapeHTML(exam.name)}</div>
        <div class="exam-date">${dateLabel}</div>
      </div>
      <div class="exam-countdown ${cls}">${label}</div>
      <button class="exam-del" data-id="${exam.id}">×</button>
    </div>`;
  }).join('');
  list.querySelectorAll('.exam-del').forEach(b=>{
    b.addEventListener('click', async ()=>{
      const exam = DATA.exams.find(e=>e.id===b.dataset.id);
      DATA.exams = DATA.exams.filter(e=>e.id!==b.dataset.id);
      saveData();
      renderExams();
      if(exam) await cancelExamNotification(exam);
    });
  });
}

/* best-effort native reminder — silently does nothing if unavailable
   (browser preview, permission denied, or plugin not synced yet) */
async function scheduleExamNotification(exam){
  if(!exam.notifyDays || exam.notifyDays<=0) return;
  try{
    if(!window.capacitorLocalNotifications) return;
    const LN = window.capacitorLocalNotifications.LocalNotifications;
    const perm = await LN.requestPermissions();
    if(perm.display !== 'granted') return;
    const fireDate = new Date(exam.date+'T09:00:00');
    fireDate.setDate(fireDate.getDate() - exam.notifyDays);
    if(fireDate <= new Date()) return;
    const notifId = Math.abs(hashCode(exam.id)) % 1000000000;
    await LN.schedule({ notifications:[{
      id: notifId,
      title: '📚 ' + exam.name,
      body: `${exam.notifyDays} day${exam.notifyDays>1?'s':''} left — get after it.`,
      schedule: { at: fireDate }
    }]});
    exam.notifId = notifId;
  }catch(e){ /* native plugin unavailable — safe to ignore, in-app countdown still works */ }
}
async function cancelExamNotification(exam){
  try{
    if(!exam.notifId || !window.capacitorLocalNotifications) return;
    await window.capacitorLocalNotifications.LocalNotifications.cancel({ notifications:[{ id: exam.notifId }] });
  }catch(e){}
}

/* ---------------- SETTINGS ---------------- */
const settingsOverlay = document.getElementById('settingsOverlay');
document.getElementById('settingsBtn').addEventListener('click', ()=>{
  document.getElementById('goalHoursInput').value = DATA.settings.dailyGoalHours;
  document.getElementById('beastHoursInput').value = DATA.settings.beastThresholdHours;
  document.getElementById('defWorkInput').value = DATA.settings.defaultWorkMin;
  document.getElementById('defBreakInput').value = DATA.settings.defaultBreakMin;
  renderCatEditor();
  settingsOverlay.classList.add('open');
});
settingsOverlay.addEventListener('click', e=>{ if(e.target===settingsOverlay) settingsOverlay.classList.remove('open'); });

function renderCatEditor(){
  const wrap = document.getElementById('catEditor');
  wrap.innerHTML = '';
  DATA.settings.categories.forEach(cat=>{
    const row = document.createElement('div');
    row.className = 'cat-edit-row';
    row.innerHTML = `<input type="text" value="${escapeHTML(cat.name)}" data-id="${cat.id}"><button data-del="${cat.id}">×</button>`;
    wrap.appendChild(row);
  });
  wrap.querySelectorAll('button[data-del]').forEach(b=>{
    b.addEventListener('click', ()=>{
      DATA.settings.categories = DATA.settings.categories.filter(c=>c.id!==b.dataset.del);
      renderCatEditor();
    });
  });
}
document.getElementById('addCatBtn').addEventListener('click', ()=>{
  const id = 'cat'+Date.now();
  const color = PALETTE[DATA.settings.categories.length % PALETTE.length];
  DATA.settings.categories.push({ id, name:'New', color });
  renderCatEditor();
});
document.getElementById('saveSettingsBtn').addEventListener('click', ()=>{
  DATA.settings.dailyGoalHours = parseFloat(document.getElementById('goalHoursInput').value) || DATA.settings.dailyGoalHours;
  DATA.settings.beastThresholdHours = parseFloat(document.getElementById('beastHoursInput').value) || DATA.settings.beastThresholdHours;
  DATA.settings.defaultWorkMin = parseInt(document.getElementById('defWorkInput').value) || DATA.settings.defaultWorkMin;
  DATA.settings.defaultBreakMin = parseInt(document.getElementById('defBreakInput').value) || DATA.settings.defaultBreakMin;
  document.querySelectorAll('#catEditor input[type=text]').forEach(inp=>{
    const cat = DATA.settings.categories.find(c=>c.id===inp.dataset.id);
    if(cat) cat.name = inp.value.trim() || cat.name;
  });
  saveData();
  settingsOverlay.classList.remove('open');
  renderToday();
});
document.getElementById('resetDataBtn').addEventListener('click', ()=>{
  if(confirm('This will erase every session, exam, and setting. Continue?')){
    DATA = structuredClone(DEFAULT_DATA);
    saveData();
    settingsOverlay.classList.remove('open');
    renderToday();
  }
});

/* ---------------- INIT ---------------- */
renderToday();

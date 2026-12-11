// Puntaje de pronunciacion: coincidencia entre lo reconocido y la frase esperada (0-100)
const EXP={"i'm":"i am","let's":"let us","don't":"do not","it's":"it is","you're":"you are","we're":"we are","i'll":"i will","we'll":"we will","can't":"can not","cannot":"can not","what's":"what is","that's":"that is","there's":"there is","i'd":"i would","isn't":"is not","doesn't":"does not","where's":"where is","who's":"who is","how's":"how is","o'clock":"oclock"};
export function norm(s){
  let t=String(s||'').toLowerCase().replace(/[’‘`]/g,"'").replace(/[^a-z0-9' ]/g,' ').replace(/\s+/g,' ').trim();
  return t.split(' ').map(w=>EXP[w]||w).join(' ').replace(/'/g,'').replace(/\s+/g,' ').trim();
}
export function lev(a,b){
  const m=a.length,n=b.length;let prev=Array.from({length:n+1},(_,j)=>j);
  for(let i=1;i<=m;i++){const cur=[i];for(let j=1;j<=n;j++){cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));}prev=cur;}
  return prev[n];
}
export function pronScore(target,heard){
  const t=norm(target),h=norm(heard);if(!t||!h)return 0;
  const tw=t.split(' '),hw=h.split(' ');
  const ws=1-lev(tw,hw)/Math.max(tw.length,hw.length);
  const cs=1-lev(t,h)/Math.max(t.length,h.length);
  return Math.max(0,Math.min(100,Math.round((ws*0.5+cs*0.5)*100)));
}
export function pronLevel(p){
  if(p>=90)return['🟢 ¡Excelente!','s-ex'];
  if(p>=70)return['🟢 Muy bien','s-ok'];
  if(p>=50)return['🟡 Sigue practicando','s-mid'];
  return['🔴 Necesitas mejorar, escucha y repite','s-low'];
}

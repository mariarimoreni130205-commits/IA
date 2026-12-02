import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=(await readFile(new URL('../airport-data.js',import.meta.url),'utf8'))+'\n'+await readFile(new URL('../engine.js',import.meta.url),'utf8');
function run(code,extra={}){
  const ctx=vm.createContext({Date,Math,console,URL,URLSearchParams,AbortSignal,setTimeout,location:{protocol:'file:'},...extra});
  vm.runInContext(source,ctx);return vm.runInContext(code,ctx);
}
test('extracts budget, destination, dates and origin from a natural request',()=>{
  const p=run(`perfilDesde(leer('Quiero viajar a Europa en febrero, hasta US$ 1.200, desde Rosario, entre 10 y 15 días, sin escalas.'))`);
  assert.equal(p.presupuesto,1200);assert.equal(p.regiones[0],'europa');assert.equal(p.meses[0],1);assert.equal(p.origenes[0],'ROS');assert.equal(p.maxEsc,0);assert.equal(p.diasMin,10);assert.equal(p.diasMax,15);
});
test('explicit direct flights and departure city are respected as hard constraints',()=>{
  const results=run(`buscarVuelos(perfilDesde(leer('Europa en febrero, desde Buenos Aires, hasta 2000 dólares, 14 días, sin escalas')),VUELOS_SIM)`);
  assert.ok(results.length>0);assert.ok(results.every(x=>x.f.esc===0&&x.f.origen==='EZE'));
});
test('negated destinations and airlines never return in results',()=>{
  const results=run(`buscarVuelos(perfilDesde(leer('Europa en febrero, hasta 2000 dólares, no quiero ir a Madrid, sin LATAM')),VUELOS_SIM)`);
  assert.ok(results.length>0);assert.ok(results.every(x=>x.f.dest.c!=='Madrid'&&x.f.aero!=='LATAM'));
});
test('conversation adjusts budget without losing destination and dates',()=>{
  const r=run(`ajustar(perfilDesde(leer('Europa en febrero, desde Buenos Aires, hasta US$ 1200, 14 días')), 'puedo gastar hasta 900 dólares', null)`);
  assert.equal(r.n.presupuesto,900);assert.equal(r.n.regiones[0],'europa');assert.equal(r.n.meses[0],1);assert.equal(r.n.origenes[0],'EZE');
});
test('scores stay within bounds and result ordering is meaningful',()=>{
  const r=run(`buscarVuelos(perfilDesde(leer('Europa en febrero hasta 1200 dólares, 14 días')),VUELOS_SIM)`);
  assert.ok(r.length>0);assert.ok(r.every(x=>x.score>=0&&x.score<=100));assert.ok(r.every((x,i)=>!i||r[i-1].score>=x.score));
});
test('file mode returns explicitly simulated flights',async()=>{
  const result=await run(`obtenerVuelos(perfilDesde(leer('Lisboa en febrero, desde Buenos Aires, hasta 1200 dólares')))`,{fetch:()=>{throw Error('must not fetch in file mode');}});
  assert.equal(result.fuente,'sim');assert.ok(result.vuelos.every(f=>f.fuente==='sim'));assert.match(result.motivo,/simulados/);
});
test('failed provider requests have a labelled fallback',async()=>{
  const result=await run(`obtenerVuelos(perfilDesde(leer('Lisboa en febrero hasta 1200 dólares')))`,{location:{protocol:'http:'},fetch:async()=>({ok:false,json:async()=>({error:'sin_token'})})});
  assert.equal(result.fuente,'sim');assert.match(result.motivo,/no está configurada/);
});
test('real response is retained as real without mixing in demo flights',async()=>{
  const year=new Date().getFullYear()+1;
  const flight={id:'provider-1',destino:'LIS',origen:'EZE',fecha:`${year}-02-10`,precio:810,esc:1,horas:15,dias:14,aero:'TAP',link:'https://www.aviasales.com/example'};
  const result=await run(`obtenerVuelos(perfilDesde(leer('Lisboa en febrero hasta 1200 dólares')))`,{location:{protocol:'http:'},fetch:async()=>({ok:true,json:async()=>({vuelos:[flight]})})});
  assert.equal(result.fuente,'real');assert.equal(result.vuelos.length,1);assert.equal(result.vuelos[0].precio,810);assert.equal(result.vuelos[0].fuente,'real');
});
test('provider links with an unrelated origin are discarded',()=>{
  const year=new Date().getFullYear()+1;
  const result=run(`desdeApi({id:'x',destino:'MAD',origen:'EZE',fecha:'${year}-02-10',precio:900,link:'https://other.example/booking'})`);
  assert.equal(result.link,null);
});
test('every globe city is searchable without silently widening the destination',()=>{
  const codes=run('Object.keys(RADAR_AIRPORTS)');
  for(const code of codes){
    const result=run(`(()=>{const a=RADAR_AIRPORTS[${JSON.stringify(code)}];const q=leer('Quiero viajar a '+a.city+' desde '+(${JSON.stringify(code)}==='EZE'?'Rosario':'Buenos Aires'));const p=perfilDesde(q);const result=buscarVuelos(p,VUELOS_SIM);return {q,result};})()`);
    assert.equal(result.q.ciudades.length,1,code);
    assert.ok(result.result.length>0,code);
    assert.ok(result.result.every(x=>x.f.dest.k===code),code);
  }
});
test('Buenos Aires can be a destination from Rosario, with no self flights',()=>{
  const r=run(`(()=>{const q=leer('Quiero viajar a Buenos Aires desde Rosario');return {q,r:buscarVuelos(perfilDesde(q),VUELOS_SIM),invalid:VUELOS_SIM.some(f=>f.origen===f.dest.k)};})()`);
  assert.deepEqual(Array.from(r.q.origenes),['ROS']);assert.equal(r.q.ciudades[0],'Buenos Aires');assert.equal(r.invalid,false);assert.ok(r.r.length>0);
});
test('real responses carry simulated flights separately so both can be shown apart',async()=>{
  const year=new Date().getFullYear()+1;
  const flight={id:'provider-1',destino:'LIS',origen:'EZE',fecha:`${year}-02-10`,precio:810,esc:1,horas:15,dias:14,aero:'TAP'};
  const result=await run(`obtenerVuelos(perfilDesde(leer('Lisboa en febrero hasta 1200 dólares')))`,{location:{protocol:'http:'},fetch:async()=>({ok:true,json:async()=>({vuelos:[flight]})})});
  assert.ok(result.vuelos.every(f=>f.fuente==='real'));
  assert.ok(result.simulados.length>0&&result.simulados.every(f=>f.fuente==='sim'));
});
test('flights carry valid departure times, and malformed provider times are dropped',()=>{
  assert.ok(run('VUELOS_SIM.every(f=>horaValida(f.hora)&&horaValida(f.vuelta.hora))'));
  const r=run(`desdeApi({id:'x',destino:'MAD',origen:'EZE',fecha:'2027-02-10',precio:900,hora:'10:35',horaVuelta:'<b>'})`);
  assert.equal(r.hora,'10:35');assert.equal(r.vuelta.hora,null);
});
test('departure time slots are read for each leg without confusing dates or stays',()=>{
  const h=s=>JSON.parse(run('(()=>{const q=leer('+JSON.stringify(s)+');return JSON.stringify([q.horarioIda,q.horarioVuelta,q.horarioAbierto]);})()'));
  assert.deepEqual(h('Madrid, quiero salir de noche'),[['noche'],[],false]);
  assert.deepEqual(h('Madrid, salir a la mañana y volver a la noche'),[['manana'],['noche'],false]);
  assert.deepEqual(h('Madrid saliendo a la mañana o a la tarde'),[['manana','tarde'],[],false]);
  assert.deepEqual(h('Madrid ida y vuelta, vuelo nocturno'),[['noche'],[],false]);
  assert.deepEqual(h('Madrid, no quiero salir de madrugada'),[['manana','tarde','noche'],[],false]);
  assert.deepEqual(h('quiero volver por la tarde'),[[],['tarde'],false]);
  assert.deepEqual(h('cualquier horario me sirve'),[[],[],true]);
  assert.deepEqual(h('no me importa salir de madrugada'),[[],[],false]);
  for(const s of ['viajar mañana a Madrid','a partir de mañana','7 noches en Madrid','más tarde en el año'])assert.deepEqual(h(s),[[],[],false],s);
});
test('the time filter only keeps matching flights and drops those with no known time',()=>{
  const r=run(`(()=>{const p=perfilDesde(leer('Europa, salir de noche y volver a la mañana, cualquier destino, sin limite, 2 escalas'));
    const sin={...VUELOS_SIM[0],id:'sin-hora',hora:null};
    const r=buscarVuelos(p,[...VUELOS_SIM,sin]);return {n:r.length,ok:r.every(x=>+x.f.hora.slice(0,2)>=19&&+x.f.vuelta.hora.slice(0,2)>=6&&+x.f.vuelta.hora.slice(0,2)<12),resumen:p.resumen};})()`);
  assert.ok(r.n>0);assert.ok(r.ok);assert.match(r.resumen,/salida a la noche, con vuelta a la mañana/);
});
test('the chat rules change and clear the time filter, and old saved searches still work',()=>{
  const r=run(`(()=>{const p=perfilDesde(leer('Madrid en febrero'));const a=ajustar(p,'quiero salir de noche',null);const b=ajustar(a.n,'cualquier horario',null);
    delete p.horarioIda;delete p.horarioVuelta;return {a:[...a.n.horarioIda],b:b.n.horarioIda.length,viejo:buscarVuelos(p,VUELOS_SIM).length};})()`);
  assert.equal(r.a[0],'noche');assert.equal(r.b,0);assert.ok(r.viejo>0);
});
test('"salir de noche" is a flight time, unless the text is clearly about nightlife',()=>{
  const h=s=>JSON.parse(run('(()=>{const q=leer('+JSON.stringify(s)+');const p=perfilDesde(q);return JSON.stringify({ida:q.horarioIda,interes:q.interes&&q.interes.nombre,viaje:esPedidoDeViaje(q,'+JSON.stringify(s)+'),pregunta:preguntasPara(p)[0]?.pregunta,ciudades:p.ciudades});})()'));
  for(const s of ['quiero salir de noche','Quiero salir a la noche','quiero salir a la mañana']){const x=h(s);assert.equal(x.interes,null,s);assert.equal(x.viaje,true,s);assert.equal(x.pregunta,'¿A dónde querés viajar?',s);assert.equal(x.ciudades.length,0,s);}
  const m=h('Quiero ir a Madrid y salir de noche');assert.deepEqual(m.ida,['noche']);assert.deepEqual(m.ciudades,['Madrid']);assert.notEqual(m.pregunta,'¿A dónde querés viajar?');
  const f=h('vuelos en febrero, salir de noche');assert.deepEqual(f.ida,['noche']);assert.equal(f.interes,null);assert.notEqual(f.pregunta,'¿A dónde querés viajar?');
  const r=h('quiero salir de noche\nAclaraciones: Madrid.');assert.deepEqual(r.ida,['noche']);assert.deepEqual(r.ciudades,['Madrid']);
  for(const s of ['busco una ciudad para salir de noche','quiero salir de noche a bailar','quiero boliches']){const x=h(s);assert.equal(x.interes,'salir de noche',s);assert.deepEqual(x.ida,[],s);}
});
test('the AI cannot turn a bare night departure into a party trip or an off-topic request',()=>{
  const r=run(`(()=>{const s='quiero salir de noche';const n=combinarIA(leer(s),{interes:'vida nocturna',sugeridas:['Barcelona','Miami'],horarioIda:['noche'],fueraDeTema:true},s);const p=perfilDesde(n);return {i:n.interes,f:n.fueraDeTema,q:preguntasPara(p)[0].pregunta};})()`);
  assert.equal(r.i,null);assert.equal(r.f,false);assert.equal(r.q,'¿A dónde querés viajar?');
});
test('the AI cannot add a night flight filter to a nightlife request',()=>{
  const r=run(`(()=>{const s='busco una ciudad para salir de noche';const n=combinarIA(leer(s),{interes:'vida nocturna',sugeridas:['Barcelona'],horarioIda:['noche']},s);return {h:n.horarioIda.length,c:n.interes.ciudades[0]};})()`);
  assert.equal(r.h,0);assert.equal(r.c,'Barcelona');
});

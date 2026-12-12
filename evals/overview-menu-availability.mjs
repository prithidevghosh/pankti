// Run with the server environment to replay the spoken Hindi follow-up using the real planner.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/app.mjs';
import {testDatabase} from '../server/test-database.mjs';
import {indiaDay} from '../shared/menu-availability.mjs';

const cleanup=[];
const {name,db}=await testDatabase({after:fn=>cleanup.push(fn)});
const {app,close}=await createApp({database:name,verify:async token=>token==='test-owner'?'test-owner':null});
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const url='http://127.0.0.1:'+server.address().port+'/api';
async function call(path,method,body) {
  const response=await fetch(url+path,{method,headers:{authorization:'Bearer test-owner','content-type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();
  assert.ok(response.ok,JSON.stringify(result));
  return result;
}
const ask=(question,previousId)=>call('/overview/live/report','POST',{question,previousId,date:indiaDay(),days:'1',turnId:randomUUID()});
try {
  await call('/workspace','POST',{name:'Test Kitchen',city:'Pune'});
  const {menu}=await call('/menu','POST',['Aloo Gobi Dry','Masala Dosa'].map(name=>({name,variant:'',category:'Mains',price:12000})));
  await call('/inventory/entries','POST',{source:'manual',version:0,request:randomUUID(),mode:'count',lines:[{name:'Cauliflower',unit:'kg',quantity:0.01}]});
  const stock=await ask('यार मेरे कितने स्टॉक बचे हैं अभी किचन पे?');
  assert.match(stock.text,/फूलगोभी|गोभी|cauliflower/i);
  const all=await ask('अच्छा और मेनू में सारे आइटम्स अवेलेबल हैं आज?',stock.id);
  assert.deepEqual(all.facts.map(f=>f.key),['soldOut']);
  assert.doesNotMatch(all.text,/गोभी|cauliflower|Aloo Gobi/i);
  const dosa=menu.find(row=>row.name==='Masala Dosa');
  await call('/menu/availability','PUT',[{item:dosa.id,available:false}]);
  // Recreate an already-misleading previous reply so the correction has to override it.
  const previous=await db.collection('overview_questions').findOne({_id:all.id});
  const misleading=randomUUID();
  await db.collection('overview_questions').insertOne({...previous,_id:misleading,
    answer:{language:'hi-IN',facts:[],workspace:true,text:'फूलगोभी कम है, इसलिए Aloo Gobi Dry शायद उपलब्ध नहीं रहेगी।'}});
  const corrected=await ask('नहीं नहीं, मैं पूछ रहा हूँ कि मेनू में ऐसी कोई आइटम्स है जो खत्म हो गई हो आज के लिए?',misleading);
  assert.deepEqual(corrected.menuRefs,[dosa.id]);
  assert.match(corrected.text,/Masala Dosa/);
  assert.doesNotMatch(corrected.text,/गोभी|cauliflower|Aloo Gobi/i);
  assert.deepEqual((await call('/menu/availability','GET')).soldOut.map(row=>row.id),[dosa.id]);
  const specific=await ask('Is Aloo Gobi Dry marked available on my menu right now? Please answer in English.',corrected.id);
  assert.match(specific.text,/Aloo Gobi Dry/i);
  assert.match(specific.text,/available/i);
  assert.doesNotMatch(specific.text,/unavailable|not (?:marked )?available|cauliflower/i);
  console.log(all.text,corrected.text,specific.text);
} finally {
  await new Promise(resolve=>server.close(resolve));
  await close();
  for(const fn of cleanup) await fn();
}

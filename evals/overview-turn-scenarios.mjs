import {interpret} from '../server/providers.mjs';
import {writeFile} from 'node:fs/promises';
const cases=[
['लास्ट सात दिन में कौन से दिन?', 'waiting'],['लास्ट 7 दिन में कौन से दिन सबसे ज़्यादा सेल हुई है?', 'ready'],['Which day in the last week had the most collections?', 'ready'],['चावल अब बस सौ ग्राम बचा है।','ready'],['और आज?', 'ready','कल कितने रुपये की बिक्री हुई?','कल आपकी कुल बिक्री ₹400 रही।'],['और कल कितना?','ready','आज कितना सेल हुआ?','आज की कुल बिक्री ₹140 है।'],
['Pankti, inventory...', 'waiting'],['Set the remaining rice to…','waiting'],['Amit, pass those spoons to Ravi.','background'],['मेनू में कौन सा डिश अवेलेबल नहीं है अभी?','ready'],['So after last week, which one of the…','waiting'],['Put this one on table five, Amit.','background'],['Thank you, Pankti.','ready'],['I would like to know whether…','waiting'],['The owner told Raju there are two kilos of flour left.','background'],['Actually stop, Pankti.','ready'],
['7 दिन में सबसे ज़्यादा ग्राहक पेमेंट किस दिन आया?', 'ready'],['लास्ट 7 दिन में कौन से दिन?', 'waiting'],['Which day in the last seven days?', 'waiting'],['पिछले हफ्ते सबसे ज़्यादा ग्राहक पेमेंट… किस दिन आया था?', 'ready'],['दो किलो और चावल आया है।','ready'],
];
const results = [];
let index = 0;
async function worker(){
  while(index < cases.length){
    const [question,expected,previousQuestion,previousAnswer] = cases[index++];
    const start = performance.now();
    const result = await interpret('conversationTurn',question,{
      inputLanguage:/[ऀ-ॿ]/u.test(question) ? 'hi-IN' : 'en-IN',
      previousQuestion,previousAnswer,spokenText:'',
    });
    const ok = result.decision === expected;
    results.push({question,previousQuestion,expected,actual:result.decision,ok});
    console.log(ok ? 'PASS' : 'FAIL',result.decision,expected,Math.round(performance.now()-start),question);
  }
}
await Promise.all(Array.from({length:3},worker));
const passed = results.filter(row=>row.ok).length;
console.log(passed,'/',cases.length);
if(process.env.PANKTI_QA_REPORT){
  const report = {passed,total:cases.length,results};
  await writeFile(process.env.PANKTI_QA_REPORT,JSON.stringify(report,null,2)+'\n');
}
if(passed!==cases.length)process.exitCode=1;

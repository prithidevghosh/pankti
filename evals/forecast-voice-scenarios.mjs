import {serviceDate} from './forecast-voice-fixture.mjs';

export function forecastVoiceScenarios(today){
  const cases=[];
  function add(question,expected,extra={}){
    cases.push({id:'forecast-voice-'+(cases.length+1),group:'forecast-voice',question,expected,...extra});
  }
  const noSample=['demo|डेमो|Jalgaon|जलगाँव'];
  for(let n=1;n<=7;n++){
    const date=serviceDate(today,n);
    const when=n===1?'tomorrow':n===2?'the day after tomorrow':'on '+date;
    const hi=n===1?'कल':n===2?'परसों':date+' को';
    const dish='Dosa|डोसा', tea='Tea|चाय|टी';
    const check=(question,words,field)=>add(question,{words,absent:noSample,sheet:{date,field}});
    const phrasing = variants => variants[n-1];
    check(phrasing([
      'How many dine-in bills are forecast '+when+'?', 'How many dine-in orders are you expecting '+when+'?',
      'Give me the projected number of dine-in tickets for '+date+'.', 'What is our dine-in order forecast for '+date+'?',
      'Roughly how many dine-in orders should we expect '+when+'?', 'For '+date+', what is the forecast count of bills?',
      'How many customer orders does our service forecast show '+when+'?'
    ]), [String(30+n)],'tickets');
    check(phrasing([
      hi+' कितने डोसा बिकने का अनुमान है?', hi+' डोसा की बिक्री का अनुमान बताओ।', hi+' डोसा की अनुमानित मांग कितनी है?',
      hi+' डोसा के कितने पोर्शन बिक सकते हैं?', hi+' कितनी प्लेट डोसा बिकने की उम्मीद है?',
      hi+' डोसा की संभावित बिक्री कितनी प्लेट है?', hi+' डोसा कितने बिकेंगे?'
    ]), [String(25+n)],'demand');
    check(phrasing([
      'How many portions of Dosa did I save for '+date+'?', 'Read me the saved Dosa quantity for '+date+'.',
      'What does my saved sheet say to cook for Dosa '+when+'?', 'Check the Dosa batch on my saved plan for '+date+'.',
      'For service '+when+', how many Dosa did I put down to make?', 'How much Dosa did my kitchen plan allocate for '+date+'?',
      'What is my final saved Dosa prep quantity for '+date+'?'
    ]), [String(28+n)],'saved');
    check(phrasing([
      'Which dish is likely to sell most '+when+'?', 'What is our predicted bestseller '+when+'?',
      'Which dish leads the demand forecast for '+date+'?', 'Which dish do you think will sell the most '+when+'?',
      'What ranks first in expected sales for '+date+'?', 'From the available dishes, what should be most popular '+when+'?',
      'Looking at '+date+', which dish has the highest expected demand?'
    ]), [dish],'highest');
    check(phrasing([
      hi+' जो डिश परोस रहे हैं उनमें सबसे कम किसकी बिक्री का अनुमान है?', hi+' सर्व होने वाली डिश में कौन सी सबसे कम बिकेगी?',
      hi+' जो परोसेंगे उनमें सबसे कम मांग किसकी है?', hi+' के लिए परोसी जाने वाली डिश में सबसे कम बिक्री किसकी होगी?',
      hi+' किस उपलब्ध डिश की मांग सबसे कम रहने का अनुमान है?', hi+' मेन्यू में रखी गई डिश में कौन सी सबसे कम बिकेगी?',
      hi+' जो डिश सर्व करेंगे उनमें सबसे कम कौन सी बिक सकती है?'
    ]), [tea],'lowest');
    check(phrasing([
      'How many portions in total are on my saved prep sheet '+when+'?', 'How much should the kitchen cook altogether '+when+'?',
      'Read the total portions to cook for '+date+'.', 'What is the combined batch size across all dishes for '+date+'?',
      'For my '+date+' service, what is the total number of portions I planned?', 'How many portions are we planning to prepare '+when+'?',
      'Add up the planned portions for the kitchen on '+date+'.'
    ]), [String(41+2*n)],'total');
    check(phrasing([
      'For '+date+', is Paneer excluded from my service plan?', 'Did I leave Paneer off the prep plan for '+date+'?',
      'Is Paneer off-menu on my saved kitchen sheet for '+date+'?', 'Check whether the prep plan for '+date+' excludes Paneer.',
      'Is Paneer among the dishes excluded from service on '+date+'?', 'For '+date+', did I mark Paneer off the prep sheet?',
      'Does the list of items excluded from my '+date+' service include Paneer?'
    ]), ['excluded|off.menu|yes|not (?:being |on |offered|included)|removed|zero|0 portion'],'excluded');
    check(phrasing([
      'For '+date+', tell me the lower and upper demand estimates for Tea.', 'What is the forecast range for Tea '+when+'?',
      'How low and how high could Tea demand be '+when+' according to the prep forecast?',
      'What lower and upper bounds does the forecast give for Tea on '+date+'?',
      'What is the predicted Tea sales range for '+date+'?', 'What range of portions could Tea sell '+when+'?',
      'Give me both ends of the Tea demand forecast for '+date+'.'
    ]), [String(8+n),String(15+n)],'range');
  }
  const day=n=>serviceDate(today,n);
  add('And the day after tomorrow?',{words:['32'],absent:noSample,sheet:{date:day(2),field:'tickets'}},
    {prior:['What is the dine-in order forecast for tomorrow?',{words:['31']}]});
  add('And how many portions of Tea do we expect that same day?',{words:['16'],absent:noSample,sheet:{date:day(6),field:'tea'}},
    {prior:['How many portions of Dosa will sell on '+day(6)+'?',{words:['31']}]});
  add('Tell me the customer order prediction for '+day(10)+'.',{words:['seven|7|range|available|outside|only|cannot|can.t|between|choose|beyond'],absent:noSample});
  add('How many dine-in orders do you forecast for tomorrow?',{words:['refresh|unavailable|generate|no .*forecast|no .*prediction|not .*forecast|not .*available|don.t have|do not have'],absent:noSample},{noForecast:true});
  add('How many tickets will we get tomorrow?',{words:['unavailable|cannot|can.t|not available|no .*estimate|no .*forecast|no .*prediction|don.t have|isn.t|not have'],absent:noSample},{noTickets:true});
  add('Kal ki prep sheet mein kitne Dosa banane hain?',{words:['29'],absent:noSample,sheet:{date:day(1),field:'saved'}});
  add('कल मुझे कुल कितने पोर्शन तैयार करने चाहिए?',{words:['43'],absent:noSample,sheet:{date:day(1),field:'total'}});
  const prior = ['परसों कुल कितने पोर्शन तैयार करने चाहिए?',{words:['45'],brief:true}];
  const savings = {words:['बच|बचत|फायदा'],absent:noSample,brief:true,sheet:{date:day(2),field:'savings'}};
  add('उस दिन कितना पैसा बच रहा है फोरकास्ट के कारण?',savings,{prior,savingsHistory:true});
  add('kitna paisa bachega?',savings,{prior,savingsHistory:true});
  add('How much money could the forecast save me the day after tomorrow?',{
    ...savings,words:['sav'],absent:[...noSample,'guaranteed']},{savingsHistory:true});
  add('How much will I save tomorrow with the prep forecast?',{brief:true,
    words:['history|historical|comparable|data|past sales'],absent:[...noSample,'₹']});
  return cases;
}

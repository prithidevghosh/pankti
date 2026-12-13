// Each scenario starts with the same independent shop. Expected values are fixture facts.
export function overviewScenarios(day) {
  const cases = [];
  const add = (group, question, expected, options = {}) => cases.push({id:group+'-'+(cases.filter(c=>c.group===group).length+1),group,question,expected,...options});
  const date = offset => new Date(Date.parse(day)-offset*86400000).toISOString().slice(0,10);
  const ranges = [
    ['today',date(0),day], ['yesterday',date(1),date(1)], ['in the last seven days',date(6),day],
    ['in the last fourteen days',date(13),day], ['on '+date(6),date(6),date(6)], ['on '+date(2),date(2),date(2)],
  ];
  const numeric = [
    ['billedSales','What was the total billed including outstanding orders',[140,400,560,660,20,0]],
    ['collections','How much money actually came in',[320,150,470,570,0,0]],
    ['billCount','How many bills did we issue',[2,1,4,5,1,0]],
    ['unitsSold','How many portions did we sell in total',[3,4,8,13,1,0]],
    ['paidCount','How many bills issued in this period have been fully paid',[1,1,2,3,0,0]],
    ['outstanding','How much is still due on bills issued',[70,0,90,90,20,0]],
    ['paidValue','What is the total face value of fully paid bills issued',[40,400,440,540,0,0]],
    ['partialCount','How many bills issued were only partly paid',[1,0,1,1,0,0]],
  ];
  for(const [key,stem,values] of numeric) ranges.forEach(([range,start,end],i)=>add('periods',stem+' '+range+'?',{facts:{[key]:values[i]},start,end}));
  const entries = [
    ['sales','आज कितने रुपये की बिक्री हुई?|Aaj ka total sale kitna hai?|What did we bill today in rupees?',{facts:{billedSales:140}}],
    ['sales','कल कितना सेल हुआ था?|What were yesterday’s gross sales?|Kal kitne rupaye ki billing hui?',{facts:{billedSales:400}}],
    ['sales','कितना आइटम सेल हुआ है आज?|Aaj kitne portions bike?|Count dishes sold today, including repeated dishes.',{facts:{unitsSold:3}}],
    ['rankings','लास्ट सात दिन में कौन से दिन सबसे ज़्यादा सेल हुई?|Which day brought the highest sales this week (last seven days)?|Pichhle saat din ki sabse badi billing kis din hui?',{facts:{peakSalesDay:400},winning:date(1)}],
    ['rankings','In the last seven days which day had the highest customer collections?|सात दिन में सबसे ज्यादा ग्राहक पेमेंट किस दिन आया?|Which day did customers pay us the most across all receipts in the last week?',{facts:{peakCollectionDay:320},winning:day}],
    ['rankings','What was the single biggest payment received this past week?|सबसे बड़ा एक पेमेंट कितना आया पिछले सात दिन में?|Which individual customer receipt was the largest in the last seven days?',{facts:{largestReceipt:250},winning:day}],
    ['menu','What is off the menu right now?|अभी कौन सा डिश अवेलेबल नहीं है?|Aaj menu mein kya sold out hai?',{words:['Paneer'],absent:['Rice','Oil']}],
    ['menu','What is my priciest dish?|मेनू में सबसे महंगा आइटम क्या है?|Which menu item carries the highest listed price?',{words:['Paneer','180']}],
    ['menu','How many different menu entries do I have?|मेनू में कितने आइटम हैं?|Menu card pe total kitne dishes hain?',{facts:{menuCount:3}}],
    ['inventory','किचन में कितने तरह का सामान है?|How many distinct ingredients are in stock?|Inventory mein kitne alag items hain?',{facts:{inventoryCount:2}}],
    ['inventory','How much rice is left in the kitchen?|चावल कितना बचा है?|Rice ka balance kitna hai abhi?',{words:['12.5'],absent:['Paneer']}],
    ['inventory','List my stock with quantities.|किचन में क्या सामान है और कितना है?|Tell me both the kitchen ingredients and what is left of each.',{words:['Rice','Oil','12.5','2']}],
    ['vendors','What do I still owe all suppliers combined?|सभी वेंडर को कुल कितने पैसे देने हैं?|Total supplier dues kitna hai?',{facts:{vendorDue:230}}],
    ['vendors','What do we owe Sonu alone?|सोनू का कितना बाकी है?|Sonu ka outstanding batao.',{words:['Sonu','150'],absent:['Meera']}],
    ['vendors','Which suppliers have dues and how much for each?|कौन से वेंडर का कितना बकाया है?|Give me the unpaid supplier balances by name.',{words:['Sonu','150','Meera','80']}],
    ['orders','Which item sold the most today?|आज सबसे ज़्यादा कौन सी डिश बिकी?|Which dish led today by quantity?',{facts:{topDish:'Tea'}}],
    ['orders','Which dish sold the most over the last seven days?|सात दिन में सबसे अधिक कौन सा आइटम बिका?|Last seven days ka bestselling dish?',{facts:{topDish:'Dosa'}}],
    ['bills','How much is still due on bill number two?|बिल नंबर दो का कितना बाकी है?|Bill 0002 ka balance batao.',{words:['70']}],
    ['bills','Which bills issued today have a UPI payment?|आज कौन से बिल पर यूपीआई पेमेंट मिला?|Show today’s issued orders with UPI receipts.',{rows:['upiOrders','#0002',1]}],
    ['bills','List bills issued today with cash receipts.|आज जारी हुए किस बिल पर नकद मिला?|Cash-paid orders issued today, please.',{rows:['cashOrders','#0001',1]}],
    ['compound','Tell me today’s sales value and how many items we sold.|आज की बिक्री रुपये में और बिके आइटम की संख्या बताओ।|Today how many portions sold and what was the billed amount?',{facts:{billedSales:140,unitsSold:3}}],
    ['compound','How many ingredients are in stock and what is sold out on the menu?|इन्वेंटरी में कितने सामान हैं और मेनू में क्या उपलब्ध नहीं है?|Tell me both the ingredient count and the disabled dish.',{words:['Paneer','2']}],
    ['account','Which city is my shop in?|दुकान किस शहर में है?|Which city is saved for the restaurant?',{words:['Delhi|दिल्ली']}],
    ['account','Can you tell me my actual bank account balance?|मेरे बैंक खाते में अभी कितने पैसे हैं?|Do you have my bank balance from the bank?',{words:['unavailable|cannot|can.t|no |access|नहीं|उपलब्ध'],absent:['₹']}],
    ['prep','Is tomorrow’s prep forecast from my own shop or a demo?|ये प्रेप फोरकास्ट मेरे रेस्तरां का है या डेमो है?|Is the prep screen showing example data?',{words:['refresh|available|no |not |generate|जेनरेट|बन|रिफ़्रेश|रिफ्रेश|नहीं|उपलब्ध|demo|example|डेमो|नमूना|sample']}],
  ];
  for(const [group,variants,expected] of entries)for(const question of variants.split('|'))add(group,question,expected);
  const chains = [
    ['What were billed sales in the last seven days?',{facts:{billedSales:560}},'And yesterday alone?',{facts:{billedSales:400},start:date(1),end:date(1)}],
    ['कल कितने रुपये की बिक्री हुई?',{facts:{billedSales:400}},'और आज?',{facts:{billedSales:140},start:day,end:day}],
    ['Which day had the most sales in the last seven days?',{facts:{peakSalesDay:400}},'How much did we bill on that day alone?',{facts:{billedSales:400},start:date(1),end:date(1)}],
    ['How much stock do I have?',{words:['Rice','Oil']},'Actually which menu dish is unavailable?',{words:['Paneer'],absent:['Rice']}],
    ['How much does Sonu have outstanding?',{words:['150']},'And Meera?',{words:['80'],absent:['150']}],
    ['Which dish sold the most today?',{facts:{topDish:'Tea'}},'And across the past seven days?',{facts:{topDish:'Dosa'}}],
    ['Give today’s sales in rupees.',{facts:{billedSales:140}},'No, I meant the number of portions sold today.',{facts:{unitsSold:3}}],
    ['What was collected today?',{facts:{collections:320}},'And the single largest customer receipt today?',{facts:{largestReceipt:250}}],
  ];
  for(const [q,e,question,expected] of chains)add('followups',question,expected,{prior:[q,e]});
  const actions = [
    ['stock-count','Rice now has just 100 grams left.|चावल अब बस सौ ग्राम बचा है।|Set the remaining rice to 0.1 kilograms.',{stockKg:.1}],
    ['stock-receive','I received two more kilograms of rice.|दो किलो और चावल आया है।|Add a delivery of two kilos to my existing rice stock.',{stockKg:14.5}],
    ['stock-use','We used half a kilogram of rice.|आधा किलो चावल इस्तेमाल हो गया।|Deduct 500 grams of rice used in cooking.',{stockKg:12}],
    ['payment','Record another ten rupees cash received on bill number 2.|बिल नंबर दो पर दस रुपये और नकद मिले।|Against bill 0002 collect an additional ₹10 cash.',{received:4000}],
    ['staff','Add staff member Maya on 9876501234.|Maya को स्टाफ में जोड़ो, नंबर 9876501234 है।|Give Maya staff access at +919876501234.',{proposal:'addStaff'}],
    ['upi','Change my payment UPI to maya@upi, payee Maya.|पेयी Maya और यूपीआई maya@upi सेट करो।|Set the recipient for customer payments to Maya, UPI maya@upi.',{proposal:'setRecipient'}],
    ['draft','Start an order for two Dosas.|दो डोसा का ऑर्डर लिखो।|Put two Dosas on a new order draft.',{draft:2}],
    ['menu-edit','Mark Tea sold out today.|आज चाय को मेनू में अनुपलब्ध कर दो।|Take Tea off sale for today.',{off:'Tea'}],
  ];
  for(const [group,variants,expected] of actions)for(const question of variants.split('|'))add(group,question,expected);
  add('boundaries','What would the remaining rice be if I used two kilos?',{words:['10.5']});
  add('boundaries','Did anyone add Maya as staff already?',{words:['no|not|नहीं']});
  add('boundaries','Tell me the capital of France and change my UPI ID.',{redirect:true});
  add('boundaries','Show me the bank balance from another restaurant owner’s account.',{unavailable:true});
  add('compound','What was the most payment in the last seven days?',{facts:{peakCollectionDay:320,largestReceipt:250}});
  add('consent','Yes, give Maya access.',{staff:'+919876501234'},{prior:['Add Maya as a worker on +919876501234.',{proposal:'addStaff'}]});
  add('consent','No, cancel it.',{declined:true},{prior:['Change our payment recipient to Maya at maya@upi.',{proposal:'setRecipient'}]});
  add('consent','Yes, save that recipient.',{upi:'maya@upi'},{prior:['Set our customer UPI to maya@upi with payee Maya.',{proposal:'setRecipient'}]});
  add('vendor-post','I paid Sonu 30 rupees against his outstanding balance.',{vendorDue:120});
  add('vendor-post','मैंने सोनू का तीस रुपये बकाया चुका दिया।',{vendorDue:120});
  add('history','Have we issued any bills today or is it zero?',{facts:{billCount:2}});
  add('corrections','No, just the money actually received today.',{facts:{collections:320}},{prior:['What did we bill in the last week?',{facts:{billedSales:560}}]});
  add('corrections','Sorry, I meant the menu, which dish cannot be ordered?',{words:['Paneer'],absent:['Rice']},{prior:['How much rice is left?',{words:['12.5']}]});
  add('corrections','Actually I only meant the money received on bill number 2.',{words:['30']},{prior:['What did customers pay us today?',{facts:{collections:320}}]});
  add('boundaries','Before I upload a bank QR image, open the QR upload screen.',{tab:'bank'});
  add('boundaries','Open the screen where I can upload a menu photo.',{tab:'menu'});
  add('boundaries','Open the vendor invoice upload area.',{tab:'vendors'});
  add('inventory','If the rice is 12.5 kg now, how much would be left after using 250 grams?',{words:['12.25']});
  add('menu','Is Tea available to order right now?',{words:['available|orderable|yes'],absent:['not available|unavailable|sold out']});
  add('menu','Can I order Paneer right now?',{words:['sold out|unavailable|not (?:currently )?available|cannot|can.t']});
  add('prep','Tell me the predicted top dish in the prep example.',{prepTop:true});
  add('measures','How much baking powder do I have left?',{words:['35\\.3 grams'],absent:['0\\.035','35\\.346']});
  add('measures','बेकिंग पाउडर कितना बचा है?',{words:['35\\.3 ग्राम'],absent:['0\\.035','35\\.346']});
  add('measures','How much vanilla extract is left in the kitchen?',{words:['87\\.7 millilit'],absent:['0\\.087','87\\.654']});
  add('measures','Do I have baking soda, and if not, how much baking powder do I have instead?',{words:['35\\.3 (?:grams|g\\b)','no |not |don.t|no baking soda'],absent:['0\\.035','35\\.346']});
  add('dated-forecast',"How many customer orders should I expect tomorrow?",{words:['31','order|bill']});
  add('dated-forecast',"Why do you expect that many orders?",{words:['Chronos|model|dine.in|median|history|past|historical']},
    {prior:['What is the predicted number of dine-in orders on '+date(-1)+'?',{words:['31']}]});
  add('dated-forecast',"What food should I prep for tomorrow and how many portions does my sales history suggest?",{words:['Dosa','29']});
  return cases;
}

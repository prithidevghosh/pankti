// Live two-turn browser check. Supply two WAV files: a business question and a follow-up.
import { chromium } from 'playwright-core';
import express from 'express';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createApp} from '../server/app.mjs';
import {testDatabase} from '../server/test-database.mjs';
import {randomUUID} from 'node:crypto';

import {seedVoiceForecast,serviceDate} from './forecast-voice-fixture.mjs';
import {indiaDay} from '../shared/menu-availability.mjs';

const forecast=process.argv[2]==='--forecast';
const menuRead=process.argv[2]==='--menu-read';
const shared=process.argv[2]==='--shared';
const stockUpdate=process.argv[2]==='--stock-update';
const compound=process.argv[2]==='--compound';
const peakDay=process.argv[2]==='--peak-day';
const stockMeasure=process.argv[2]==='--stock-measure';
const noisy=menuRead || forecast || stockMeasure || peakDay || compound || stockUpdate || shared || process.argv[2]==='--room';
const panel=noisy || process.argv[2]==='--panel';
const bengali=process.argv[2]==='--bengali';
const confirmation=process.argv[2]==='--paid-confirmation';
const wavs=await Promise.all(process.argv.slice(confirmation || bengali || panel?3:2).map(path=>readFile(path)));
assert.ok(wavs.length>=(panel?1:2),'Supply question.wav, follow-up.wav and optionally unrelated questions as WAV files');
const cleanup=[];
const {name,db}=await testDatabase({after:f=>cleanup.push(f)});
const {app,close}=await createApp({database:name,localPhoneOnly:true});
app.use(express.static('apps/web/dist'));
const server=app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({channel:'chrome',args:['--autoplay-policy=no-user-gesture-required']});
try{
  const page=await browser.newPage({locale:'en-IN',viewport:{width:390,height:844}});
  if(process.env.PANKTI_QA_TRACE)page.on('response',async response=>{
    if(response.url().endsWith('/playback')) console.log('Playback:',response.request().postDataJSON()?.stage);
    if(/overview\/live\/(turn-input|opening-input|reply-input|report)$/.test(response.url())){
      try {
        const data = await response.json();
        const elapsed = await page.evaluate(() => window.lastWordAt ? Math.round(performance.now() - window.lastWordAt) : null);
        console.log(new URL(response.url()).pathname,response.status(),data.decision || data.text,data.transcript || '', elapsed === null ? '' : elapsed+' ms from last word');
      } catch {}
    }
  });
  // Verify the exact frontend served by a running local Pankti instance.
  // API calls still use the isolated shop, including real speech providers.
  if (process.env.PANKTI_QA_WEB_ORIGIN) {
    const web = new URL(process.env.PANKTI_QA_WEB_ORIGIN);
    assert.ok(['localhost','127.0.0.1'].includes(web.hostname));
    await page.route(origin + '/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/')) return route.fallback();
      const asset = await route.fetch({url:new URL(url.pathname + url.search, web).href});
      await route.fulfill({response:asset});
    });
  }
  const roomPath = process.env.PANKTI_QA_ROOM_AUDIO;
  const roomAudio = roomPath ? (await readFile(roomPath)).toString('base64') : null;
  await page.addInitScript(({noisyRoom, roomAudio})=>{
    const startSource=AudioBufferSourceNode.prototype.start;
    let micContext;
    AudioBufferSourceNode.prototype.start=function(...args){
      if(micContext && this.context!==micContext && this.buffer && window.lastWordAt && window.replyLatencyMs===null){
        const pcm=this.buffer.getChannelData(0);
        const onset=pcm.findIndex(s=>Math.abs(s)>.004);
        if(onset>=0)window.replyLatencyMs=performance.now()+1000*(Math.max(0,(args[0]||0)-this.context.currentTime)+onset/this.buffer.sampleRate)-window.lastWordAt;
      }
      return startSource.apply(this,args);
    };
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext(), dest=ctx.createMediaStreamDestination();
      micContext=ctx;
      const floor=ctx.createOscillator(),gain=ctx.createGain();
      gain.gain.value=.0003;floor.connect(gain).connect(dest);floor.start();
      if(roomAudio){
        const room = ctx.createBufferSource();
        room.buffer = await ctx.decodeAudioData(Uint8Array.from(atob(roomAudio), c => c.charCodeAt(0)).buffer);
        room.loop = true;
        room.connect(dest);
        room.start();
        gain.gain.value = 0;
      }else if(noisyRoom){
        // Simulate persistent motor rumble and broadband airflow *after* any device suppression.
        floor.frequency.value=85;gain.gain.value=.024;
        const buffer=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate), samples=buffer.getChannelData(0);
        let seed=7;
        for(let i=0;i<samples.length;i++){
          seed=(Math.imul(seed,1664525)+1013904223)>>>0;
          samples[i]=.012*(2*seed/2**32-1);
        }
        const fan=ctx.createBufferSource();fan.buffer=buffer;fan.loop=true;fan.connect(dest);fan.start();
      }
      await ctx.resume();
      window.testMic=dest.stream;
      window.sayFixture=async bytes=>{
        const source=ctx.createBufferSource();
        source.buffer=await ctx.decodeAudioData(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer);
        const pcm=source.buffer.getChannelData(0);
        const last=pcm.findLastIndex(s=>Math.abs(s)>.004);
        window.lastWordAt=performance.now()+1000*(last+1)/source.buffer.sampleRate;
        window.replyLatencyMs=null;
        source.connect(dest);source.start();
      };
      return dest.stream;
    };
  },{noisyRoom:noisy, roomAudio});
  let expectedSaving;
  const post=async(path,data)=>(await page.request.post(origin+'/api'+path,{data})).json();
  await post('/auth/signup',{phone:'+919000001777',name:'QA',businessName:'Test Counter',client:'web'});
  if(!panel){
    const {menu}=await post('/menu',[{name:'Butter Roti',variant:'',category:'Bread',price:3500}]);
    await post('/bills',{request:randomUUID(),basket:[{item:menu[0].id,quantity:3}]});
  }
  if(panel){
    const seeded=await post('/inventory/entries',{request:randomUUID(),mode:'count',source:'manual',version:0,lines:[{name:'Rice',quantity:12.5,unit:'kg'}, ...(stockMeasure?[{name:'Baking powder',quantity:35.346,unit:'g'}]:[]), ...(stockUpdate || compound?[{name:'Cauliflower',quantity:2,unit:'kg'}]:[])]});
    assert.ok(!seeded.error,JSON.stringify(seeded));
    assert.ok((await (await page.request.get(origin+'/api/inventory')).json()).items.some(i=>i.name==='Rice' && i.quantity===12.5));
    if(forecast){
      const {restaurant}=await (await page.request.get(origin+'/api/workspace')).json();
      const {menu}=await post('/menu',['Dosa','Tea','Paneer'].map(name=>({name,price:10000,category:'Kitchen',variant:''})));
      const today=indiaDay(), date=serviceDate(today,2);
      await seedVoiceForecast(db,restaurant.id,menu,today,{savingsHistory:wavs.length>1});
      await page.goto(origin+'/#prep');
      await page.locator('button[data-date="'+date+'"]').click();
      await page.locator('button[data-date="'+date+'"][aria-pressed=true]').waitFor();
      assert.equal((await page.locator('.cook-total strong').innerText()).trim(),'45');
      if(wavs.length>1){
        const label=await page.locator('.saving-graph.netPaise .saving-number').innerText();
        assert.match(label,/^\+₹[\d,]+$/);
        expectedSaving=label.replace(/[^\d]/g,'');
      }
    }
    if(peakDay){
      const {menu}=await post('/menu',[{name:'Tea',price:3500,category:'Drinks',variant:''}]);
      await post('/bills',{request:randomUUID(),basket:[{item:menu[0].id,quantity:2}]});
      const {bill}=await post('/bills',{request:randomUUID(),basket:[{item:menu[0].id,quantity:3}]});
      await db.collection('bills').updateOne({_id:bill.id},{$set:{created:new Date(Date.now()-86400000).toISOString()}});
    }
    if(compound || menuRead){
      const {menu}=await post('/menu',[{name:'Masala Dosa',price:7000,category:'Breakfast',variant:''}]);
      const disabled=await page.request.put(origin+'/api/menu/availability',{data:[{item:menu[0].id,available:false}]});
      assert.ok(disabled.ok());
    }
    // Keep startup pending long enough to assert the mic becomes ready before the greeting.
    let release;
    const held=new Promise(resolve=>{release=resolve;});
    await page.route('**/overview/live/greeting',async route=>{await held;await route.continue();});
    await page.goto(origin);
    // Older clients saved the last answer's detected language on this device.
    await page.evaluate(()=>localStorage.setItem('pankti.voice.language','ta-IN'));
    for(const width of [320,390,1200]){
      await page.setViewportSize({width,height:844});
      const section=page.locator('.conversation-panel');
      assert.ok(await section.evaluate(e=>e.scrollWidth<=e.clientWidth), 'Voice panel overflows at '+width);
      if(process.env.PANKTI_QA_SCREENSHOTS)await section.screenshot({path:process.env.PANKTI_QA_SCREENSHOTS+'/idle-'+width+'.png'});
    }
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('.voice-steam');
      return canvas.width===Math.round(canvas.clientWidth*Math.min(devicePixelRatio,2));
    });
    await page.evaluate(()=>{
      const canvas=document.querySelector('.voice-steam');
      window.steamPrint=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
    });
    if(menuRead) await page.locator('label.conversation-visual').click();
    else await page.getByRole('button',{name:'Start conversation'}).click();
    await page.getByRole('heading',{name:'Starting the conversation…'}).waitFor();
    if(process.env.PANKTI_QA_SCREENSHOTS)await page.locator('.conversation-panel').screenshot({path:process.env.PANKTI_QA_SCREENSHOTS+'/ready.png'});
    release();
  }else {await page.goto(origin);await page.getByRole('button',{name:'Start conversation'}).click();}
  const state=page.locator('.conversation-panel');
  await state.locator('h2').filter({hasText:/^Pankti is speaking$/}).waitFor({timeout:35000});
  assert.match(await page.locator('.conversation-reply').innerText(),/Pankti/);
  // Start the owner's first question during the opening greeting.
  // Compare each ink ribbon to its own resting print. A static decoration,
  // or motion from the wrong analyser, cannot pass the per-speaker check.
  async function steamReacts(colour){
    const moved=await page.waitForFunction(rgb=>{
      const canvas=document.querySelector('.voice-steam');
      const resting=window.steamPrint;
      if(!resting || resting.width!==canvas.width || resting.height!==canvas.height)return false;
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let changed=0;
      const isInk=(bytes,i)=>bytes[i+3]>160 && rgb.every((v,k)=>Math.abs(v-bytes[i+k])<12);
      for(let i=0;i<pixels.length;i+=4)if(isInk(pixels,i)!==isInk(resting.data,i))changed++;
      return changed>canvas.width*canvas.height*.001;
    },colour,{timeout:3500});
    await moved.dispose();
  }
  if(panel)await steamReacts([181,121,50]);
  if(noisy){
    await page.getByRole('heading',{name:'Speak now'}).waitFor();
    await page.waitForTimeout(roomAudio ? 4000 : 500);
    if(roomAudio) assert.equal(await db.collection('overview_questions').countDocuments(),0,'Background audio triggered an unsolicited answer');
  }
  if(shared || peakDay){
    assert.equal(wavs.length,peakDay?2:3,'Supply an incomplete Hindi phrase, its continuation, and a second speaker’s question');
    const partial=page.waitForResponse(r=>r.url().endsWith('/turn-input') && r.ok());
    await page.evaluate(bytes=>window.sayFixture(bytes),wavs.shift().toString('base64'));
    assert.equal((await (await partial).json()).decision,'waiting');
    // A provisional check can return before playback of the opening clause ends.
    await page.waitForFunction(()=>performance.now()>=window.lastWordAt+150);
    assert.equal(await db.collection('overview_questions').countDocuments(),0,'A partial question was submitted');
    console.log('The classifier waited for the unfinished Hindi question.');
  }
  if(forecast || menuRead){
    await page.evaluate(expected=>{
      const panel=document.querySelector('.conversation-panel');
      window.lookupActivitySeen=false;
      new MutationObserver(()=>{
        if(panel.dataset.phase==='Checking your shop' && panel.querySelector('h2')?.textContent===expected)
          window.lookupActivitySeen=true;
      }).observe(panel,{subtree:true,childList:true,characterData:true});
    },menuRead?'Checking the menu':'Reading the forecast');
  }
  let firstDay;
  for(const [index,wav] of wavs.entries()) {
    const sent=noisy && page.waitForRequest(r=>r.url().endsWith('/live/report'),{timeout:roomAudio ? 30000 : 9000});
    const workScreenshot=forecast && process.env.PANKTI_QA_SCREENSHOTS && page.getByRole('heading',{name:'Reading the forecast'}).waitFor({timeout:12000})
      .then(()=>page.locator('.conversation-panel').screenshot({path:process.env.PANKTI_QA_SCREENSHOTS+'/forecast.png'})).catch(()=>{});
    const reported=page.waitForResponse(r=>r.url().endsWith('/live/report'),{timeout:30000});
    await page.evaluate(bytes=>window.sayFixture(bytes),wav.toString('base64'));
    if(panel){
      await steamReacts([57,122,121]);
    }
    const [,response]=await Promise.all([sent,reported]);
    const report=await response.json();
    if(workScreenshot) await workScreenshot;
    if(panel){
      if (stockUpdate) {
        assert.ok(report.changed, JSON.stringify(report));
        const inventory = async () => (await page.request.get(origin + '/api/inventory')).json();
        const before = await inventory();
        assert.equal(before.items.find(item => item.name === 'Cauliflower')?.quantity, 0);
        const replay = await post('/overview/live/report', response.request().postDataJSON());
        assert.equal(replay.id, report.id);
        assert.equal((await inventory()).version, before.version);
        console.log('Spoken stock count saved once and duplicate delivery left inventory unchanged.');
      } else if(menuRead){
        assert.match(report.text,/Masala Dosa|मसाला डोसा/i);
        assert.ok(await page.evaluate(()=>window.lookupActivitySeen),'Expected the menu activity during lookup');
      } else if(forecast){
        if(index===0) assert.ok(await page.evaluate(()=>window.lookupActivitySeen),'Expected live forecast activity before reply');
        if(index===0) assert.match(report.text,/(?<![0-9])45(?![0-9])/);
        else {
          assert.match(report.text.replaceAll(',',''),new RegExp('(?<![0-9])'+expectedSaving+'(?![0-9])'));
          assert.match(report.text,/बच|फायदा/);
          assert.ok(report.text.split(/\s+/u).length<=28);
        }
        assert.doesNotMatch(report.text,/demo|डेमो|Jalgaon/i);
        assert.equal(report.forecastDate,serviceDate(indiaDay(),2));
      } else if(stockMeasure){
        assert.match(report.text,/35\.3 ग्राम/);
        assert.doesNotMatch(report.text,/0\.035346|35\.346/);
      } else if(peakDay){
        const peak=report.facts.find(f=>f.key==='peakSalesDay');
        assert.match(peak?.value || '',/₹105/);
        assert.deepEqual(peak.dates,[new Date(Date.now()-86400000+19800000).toISOString().slice(0,10)]);
        assert.equal(report.language,'hi-IN');
        assert.match(report.text,/105/);
      } else if(compound){
        assert.equal(report.language,'hi-IN');
        assert.equal(report.facts.find(f=>f.key==='inventoryCount')?.value,'2',JSON.stringify(report));
        assert.match(report.facts.find(f=>f.key==='soldOut')?.value || '',/Masala Dosa/);
        assert.match(report.text,/Masala Dosa/);
      } else assert.match(report.text,/12[.]5|१२[.]५|twelve and a half|साढ़े बारह/i);
      const finished=page.waitForResponse(r=>r.url().endsWith('/'+report.id+'/playback') && r.request().postDataJSON()?.stage==='finished' && r.ok());
      await page.getByRole('heading',{name:'Pankti is speaking'}).waitFor();
      await steamReacts([181,121,50]);
      await page.getByRole('heading',{name:'Speak now'}).waitFor({timeout:30000});
      await finished;
      const row=await db.collection('overview_questions').findOne({_id:report.id});
      for(const stage of ['requested','generated','started','finished'])assert.ok(row.playback[stage],stage);
      assert.ok(!row.playback.interrupted && !row.playback.failed);
      assert.ok(row.playback.timing?.speechEndToPlaybackMs>0 && row.playback.timing.firstPauseToPlaybackMs>0);
      const latency=await page.evaluate(()=>Math.round(window.replyLatencyMs));
      assert.ok(latency>0,'Expected spoken answer after the last word');
      console.log('Last input speech to first answer audio:',latency,'ms');
      if(roomAudio) assert.equal(await db.collection('overview_questions').countDocuments(),index+1,'Room chatter submitted an extra turn');
      console.log('Spoken reply reached the output analyser and finished:', report.language, report.text);
      if(forecast && index+1<wavs.length){await page.waitForTimeout(450);continue;}
      if(shared){
        assert.equal(report.language,'hi-IN');
        assert.equal(await db.collection('overview_questions').countDocuments(),index+1);
        if(index===0)assert.match(row.transcript,/पूछना|रसोई/);
        await page.waitForTimeout(450);
        continue;
      }
      break;
    }
    if(index>=2){
      assert.deepEqual(report.facts,[]);
      if(confirmation && index===2){
        assert.equal(report.language,'hi-IN');
        assert.match(report.text,/^मैं पंक्ति हूँ/);
      }
      assert.doesNotMatch(report.text,/delhi|दिल्ली|four|चार/i);
      await state.locator('h2').filter({hasText:/^Pankti is speaking$/}).waitFor({timeout:35000});
      assert.equal(await page.locator('.conversation-reply').innerText(),report.text);
      await state.locator('h2').filter({hasText:/^Speak now$/}).waitFor({timeout:30000});
      console.log(confirmation && index===2 ? report.text : 'Spoken out-of-scope question redirected');
      continue;
    }
    assert.ok(report.facts?.length,JSON.stringify(report));
    await state.locator('h2').filter({hasText:/^Pankti is speaking$/}).waitFor({timeout:35000});
    if(bengali){
      assert.equal(report.language,'bn-IN');
      assert.match(report.text,/\p{Script=Bengali}/u);
      const fact=report.facts.find(f=>f.key===(index?'paidCount':'billedSales'));
      assert.ok(fact,JSON.stringify(report));
      console.log(report.text);
      await state.locator('h2').filter({hasText:/^Speak now$/}).waitFor({timeout:30000});
      continue;
    }
    if(confirmation){
      assert.equal(report.language,'hi-IN');
      if(index===0){
        assert.ok(report.facts.some(f=>f.key==='billedSales'));
        firstDay=report.facts[0].start;
      }else{
        assert.deepEqual(report.facts.map(f=>f.key),['paidCount']);
        assert.equal(report.facts[0].value,'0');
        assert.equal(report.facts[0].start,firstDay);
        assert.equal(report.text,'आज एक भी बिल का पूरा भुगतान दर्ज नहीं है।');
      }
      console.log(report.text);
      await state.locator('h2').filter({hasText:/^Speak now$/}).waitFor({timeout:30000});
      continue;
    }
    const fact=report.facts.find(f=>f.key==='topDish');
    assert.ok(fact,'The follow-up must retain the top dish topic');
    if(index===0){
      firstDay=fact.start;
      assert.equal(fact.value,'Butter Roti × 3');
      if(process.env.PANKTI_QA_SCREENSHOTS){
        for(const width of [390,1280]){
          await page.setViewportSize({width,height:844});
          await page.locator('.conversation-panel').screenshot({path:process.env.PANKTI_QA_SCREENSHOTS+'/active-'+width+'.png'});
        }
      }
      continue; // Interrupt the first answer with the follow-up.
    }
    assert.equal(Date.parse(firstDay)-Date.parse(fact.start),86400000);
    console.log(await page.locator('.conversation-reply').innerText());
    await state.locator('h2').filter({hasText:/^Speak now$/}).waitFor({timeout:30000});
  }
  await page.getByRole('button',{name:'End conversation'}).click();
  assert.equal(await page.evaluate(()=>window.testMic.getAudioTracks()[0].readyState),'ended');
  if(panel){
    await page.getByRole('button',{name:'Start conversation'}).click();
    await page.getByRole('heading',{name:'Pankti is speaking'}).waitFor();
    assert.match(await page.locator('.conversation-reply').innerText(),/Hi, I’m Pankti/);
    await page.getByRole('button',{name:'End conversation'}).click();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{
      navigator.mediaDevices.getUserMedia=()=>new Promise((resolve,reject)=>{
        window.denyMic=()=>reject(new DOMException('Microphone denied','NotAllowedError'));
      });
    });
    await page.getByRole('button',{name:'Start conversation'}).click();
    await page.getByRole('heading',{name:'Opening your mic…'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'Speak now'}).count(),0);
    await page.evaluate(()=>window.denyMic());
    await page.getByRole('alert').filter({hasText:'Allow microphone access'}).waitFor();
    await page.getByRole('button',{name:'Start conversation'}).waitFor();
  }
  console.log(panel?'Startup, both voice spectra, spoken reply and microphone release passed.':'Two turns, server voice playback, and microphone release passed.');
} catch (error) {
  if(process.env.PANKTI_QA_TRACE) console.log(await db.collection('voice_log').find(
    {task:'overviewPause'}).project({_id:0,status:1,transcript:1}).toArray());
  throw error;
} finally {
  await browser.close();await new Promise(r=>server.close(r));await close();
  for(const f of cleanup) await f();
}

import {overviewActivity} from '../services/overview-activity.mjs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {voiceInput} from '../services/voice-input.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {greetingFor,openingWords,repeatsOpening} from '../services/overview-greeting.mjs';
import { z } from 'zod';
import {indiaDay} from '../../shared/menu-availability.mjs';
import { overviewAnswer,overviewPlanInput,speechLanguages } from '../services/overview-question.mjs';
import { httpError } from '../errors.mjs';

function priorTurn(previous){
  const answer=previous?.answer;
  return {
    previousAnswer:answer, previousQuestion:previous?.transcript, previousLanguage:answer?.language,
    previousBillRefs:answer?.billRefs, previousVendorRefs:answer?.vendorRefs, previousMenuRefs:answer?.menuRefs,
    priorWork:answer?.work, pendingAvailability:answer?.pendingAvailability,
    previousFacts:(answer?.facts || []).map(({key,start,end,dates})=>({key,start,end,...(dates && {dates})})),
  };
}

export function registerOverview(app,{store,requireRestaurant,upload,speech,understand,planOverviewEarly,readAloud,streamAloud,invoke,staffBlocked}) {
  const activity = overviewActivity();
  const activityKey = (req,shop,id)=>JSON.stringify([req.uid,shop.id,id]);
  app.get('/api/overview/live/work/:id',(req,res)=>{
    const shop=requireRestaurant(req);
    activity.subscribe(activityKey(req,shop,z.uuid().parse(req.params.id)),res);
  });
  app.post('/api/overview/live/activity',async(req,res)=>{
    const shop=requireRestaurant(req);
    const {attempt,stage}=z.object({attempt:z.uuid(),stage:z.enum(['micReady','speechDetected','captureExpired','micUnavailable'])}).parse(req.body);
    await store.recordVoiceActivity(shop.id,attempt,stage);
    res.json({ok:true});
  });
  const greet=greetingFor(readAloud);
  // Only prepare the model's interpretation. The report route remains the sole
  // place that can run tools or commit a change after turn acceptance.
  const plans=new Map();
  function rememberPlan(key,value,ttl){
    if(plans.size>=128)plans.delete(plans.keys().next().value);
    const entry={...value,expires:Date.now()+ttl};
    plans.set(key,entry);
    setTimeout(()=>{if(plans.get(key)===entry)plans.delete(key);},ttl).unref();
  }
  let planning=0;
  const planKey=(shop,turn,previous,question,context)=>createHash('sha256').update(JSON.stringify([shop,turn,previous || null,question,context])).digest('hex');
  app.post('/api/overview/live/greeting',async(req,res)=>{
    const shop=requireRestaurant(req);
    const preferred=z.string().max(40).optional().parse(req.body.language);
    const {language,text}=openingWords(preferred);
    const log=store.voiceLog('overviewGreeting',{restaurant:shop.id,owner:req.uid,speaker:'pankti'});
    try{
      const greeting=await greet(preferred);
      await log.write(greeting.audio?'audioReady':'textOnly',{transcript:text,inputLanguage:language});
      res.json(greeting);
    }catch(error){
      await log.write('synthesisFailed',{transcript:text,inputLanguage:language});
      throw error;
    }
  });
  app.post(['/api/overview/live/opening-input','/api/overview/live/reply-input','/api/overview/live/turn-input'],upload.single('audio'),async(req,res)=>{
    const shop=requireRestaurant(req);
    if(!req.file?.size || !req.file.mimetype.startsWith('audio/'))throw httpError(422,'Record your question first.');
    const opening=req.path.endsWith('/opening-input');
    let spokenText='';
    let previousText='',previous;
    if(opening) spokenText=openingWords(z.string().max(40).optional().parse(req.body.language)).text;
    if(req.body.replyId){
      const reply=await store.overviewReply(shop.id,z.uuid().parse(req.body.replyId));
      if(!reply)throw httpError(404,'Answer not found.');
      previous=reply;previousText=reply.answer.text;
      if(req.path.endsWith('/reply-input'))spokenText=previousText;
    }
    const semantic=req.path.endsWith('/turn-input') || req.body.checkTurn==='true';
    const background=semantic ? {decision:'background'} : {addressed:false};
    const attempt=z.uuid().optional().parse(req.body.attempt);
    const trace=(stage,transcript)=>{if(attempt)void store.recordVoiceActivity(shop.id,attempt,stage,transcript).catch(()=>{});};
    const log=store.voiceLog('overviewPause',{restaurant:shop.id,owner:req.uid,attempt});
    trace('checkingPause');
    let heard;
    try{heard=await voiceInput(speech,req.file,[],'transcribe',log);}
    catch(error){trace(error.status===422?'noSpeech':'transcriptionFailed');if(error.status===422)return res.json(background);throw error;}
    if(spokenText && repeatsOpening(heard.transcript,spokenText)){trace('echo');await log.write('echo');return res.json(background);}
    if(semantic){
      let prepared,key;
      if(planOverviewEarly && attempt && !spokenText && !previous?.answer?.proposal && !previous?.answer?.work && !previous?.answer?.pendingAvailability){
        const input={...overviewPlanInput(indiaDay(),{...priorTurn(previous),detectedLanguage:heard.inputLanguage}),
          inputLanguage:heard.inputLanguage,englishGloss:heard.englishGloss};
        key=planKey(shop.id,attempt,req.body.replyId,heard.transcript,input);
        const known=plans.get(key) || plans.get(planKey(shop.id,'completedRead',null,heard.transcript,input));
        if(known?.separable && known.expires>Date.now()){
          rememberPlan(key,{prepared:known.prepared,separable:true},30000);
          await log.write('ready',{reusedRead:true});
          trace('ready',heard.transcript);
          return res.json({decision:'ready',...heard,separableRead:true});
        }
        if(planning<8){
          planning++;
          prepared=Promise.resolve().then(()=>planOverviewEarly('overview',heard.transcript,input))
            .catch(()=>null).finally(()=>{planning--;});
        }
      }
      let result,decision;
      try{
        result=await understand('conversationTurn',heard.transcript,{previousQuestion:previous?.transcript,previousAnswer:previousText,spokenText,
          inputLanguage:heard.inputLanguage,englishGloss:heard.englishGloss});
        decision=z.enum(['ready','waiting','background']).parse(result.decision);
      }catch(error){trace('decisionFailed');await log.write('decisionFailed');throw error;}
      await log.write(decision);
      trace(decision,decision==='ready'?heard.transcript:undefined);
      const separable=decision==='ready' && result.independentRead===true &&
        !previous?.answer?.proposal && !previous?.answer?.work && !previous?.answer?.pendingAvailability;
      // The full plan runs concurrently. Never hold a turn decision waiting for it.
      if(prepared && decision==='ready') rememberPlan(key,{prepared,separable},30000);
      return res.json(decision==='ready'?{decision,...heard,...(separable && {separableRead:true})}:{decision});
    }
    let addressed;
    try{
      ({addressed}=await understand('openingInterruption',heard.transcript,{greeting:spokenText,inputLanguage:heard.inputLanguage,englishGloss:heard.englishGloss}));
    }catch(error){await log.write('decisionFailed');throw error;}
    await log.write(addressed===true?'ready':'background');
    trace(addressed===true?'ready':'background',addressed===true?heard.transcript:undefined);
    res.json(addressed===true ? {addressed:true,...heard} : {addressed:false});
  });
  app.post('/api/overview/live',async(req,res)=>{
    requireRestaurant(req);
    if(!process.env.SARVAM_API_KEY || !process.env.OPENAI_API_KEY) throw httpError(503,'Voice is unavailable until the server keys are configured.');
    res.json({ready:true});
  });
  app.post(['/api/overview/live/report','/api/overview/ask'],upload.single('audio'),async(req,res)=>{
    const legacy=req.path.endsWith('/ask');
    if(legacy && (!req.file?.size || !/^(audio\/|video\/mp4$)/.test(req.file.mimetype))) throw httpError(422,'Record your business question first.');
    const shop=requireRestaurant(req);
    const id=z.uuid().optional().parse(req.body.turnId) || randomUUID();
    const inputHash=createHash('sha256').update(req.file?.buffer || String(req.body.question)).update(JSON.stringify([req.body.previousId,req.body.date,req.body.days])).digest('hex');
    const respond=({proposal,...answer},transcript)=>res.json({...answer,...(legacy && {transcript}),id,voiceId:speechLanguages.has(answer.language) && answer.text.length<=2500?id:null});
    const saved=await store.overviewReply(shop.id,id);
    if(saved){
      if(saved.inputHash!==inputHash) throw httpError(409,'This turn identifier was already used.');
      return respond(saved.answer,saved.transcript);
    }
    const heard=req.file ? await voiceInput(speech,req.file,[],'transcribe',
      store.voiceLog('overviewQuestion',{restaurant:shop.id,owner:req.uid,attempt:id})) :
      z.object({inputLanguage:z.string().max(40).optional(),englishGloss:z.string().max(1600).optional()}).parse(req.body);
    const {question,date,days,previousId}=z.object({question:z.string().trim().min(1).max(1200),date:z.iso.date(),days:z.enum(['1','7','14','30']),previousId:z.uuid().optional()}).parse({
      ...req.body,question:heard?.transcript || req.body.question,
    });
    const start=new Date(Date.parse(date+'T00:00:00Z')-(Number(days)-1)*86400000).toISOString().slice(0,10);
    const previous=previousId && await store.overviewReply(shop.id,previousId);
    let committed=false;
    const commit=async apply=>{
      const result=await store.finishTurn({id,owner:req.uid,restaurant:shop.id,inputHash,transcript:question},apply);
      committed=true;
      return result;
    };
    let completedRead;
    const interpretTurn = async (task,text,context) => {
      const input={...context,inputLanguage:heard.inputLanguage,...(text===question && {englishGloss:heard.englishGloss})};
      if(task==='overview' && text===question){
        const key=planKey(shop.id,id,previousId,text,input);
        const entry=plans.get(key);
        plans.delete(key);
        if(entry && entry.expires>Date.now()){
          const plan=await entry.prepared;
          if(plan){
            if(plan.scope==='shop' && !plan.action && !plan.clarification && plan.metrics?.length)
              completedRead={key:planKey(shop.id,'completedRead',null,text,input),plan};
            return plan;
          }
        }
      }
      return understand(task,text,input);
    };
    const answer=await overviewAnswer(store,interpretTurn,shop.id,question,{start,end:date},undefined,{
      splitRead:req.body.splitRead===true,
      onActivity:activity.track(activityKey(req,shop,id),res),
      shop,uid:req.uid,turnId:id,commit,invoke,staffBlocked,previousId,...priorTurn(previous),detectedLanguage:heard?.inputLanguage,
    });
    const savedAnswer=committed?answer:await commit(()=>answer);
    if(completedRead && savedAnswer.facts?.length)
      rememberPlan(completedRead.key,{prepared:completedRead.plan,separable:true},120000);
    respond(savedAnswer,question);
  });
  app.post('/api/overview/:id/speech',async(req,res)=>{
    const shop=requireRestaurant(req);
    const reply=await store.overviewReply(shop.id,z.uuid().parse(req.params.id));
    if(!reply) throw httpError(404,'Answer not found.');
    if(!speechLanguages.has(reply.answer.language) || reply.answer.text.length>2500)
      throw httpError(422,'Audio is unavailable for this answer.');
    const log=store.voiceLog('overviewReply',{restaurant:shop.id,owner:req.uid,speaker:'pankti',attempt:req.params.id});
    await Promise.all([store.markPlayback(shop.id,req.params.id,'requested'),
      log.write('synthesizing',{transcript:reply.answer.text,inputLanguage:reply.answer.language})]);
    const synthesis=async status=>Promise.all([store.markPlayback(shop.id,req.params.id,status),log.write(status)]);
    if(req.body?.stream===true && streamAloud){
      const controller=new AbortController();
      const disconnected=()=>{if(!res.writableEnded)controller.abort();};
      res.once('close',disconnected);
      try{
        const stream=await streamAloud(reply.answer.text,reply.answer.language,controller.signal);
        res.set({'Content-Type':'audio/pcm','Cache-Control':'no-store'});
        await pipeline(Readable.fromWeb(stream),res,{signal:controller.signal});
        await synthesis('generated');
      }catch(error){
        if(controller.signal.aborted)await log.write('disconnected');
        else{
          await synthesis('synthesisFailed');
          if(!res.headersSent)throw error;
        }
      }finally{res.off('close',disconnected);}
      return;
    }
    let audio;
    try{audio=await readAloud(reply.answer.text,reply.answer.language);}
    catch(error){await synthesis('synthesisFailed');throw error;}
    await synthesis('generated');
    res.json({audio});
  });
  app.post('/api/overview/:id/playback',async(req,res)=>{
    const shop=requireRestaurant(req);
    const stage=z.enum(['started','finished','interrupted','failed','pausedForSpeech','resumedAfterNoise']).parse(req.body.stage);
    const timing=stage==='started' ? z.object({speechEndToPlaybackMs:z.int().nonnegative(),
      firstPauseToPlaybackMs:z.int().nonnegative()}).optional().parse(req.body.timing) : undefined;
    const exists=await store.markPlayback(shop.id,z.uuid().parse(req.params.id),stage,timing);
    if(!exists)throw httpError(404,'Answer not found.');
    res.json({ok:true});
  });
}

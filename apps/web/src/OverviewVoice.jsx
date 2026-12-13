import React,{useEffect,useId,useRef,useState} from 'react';
import {AudioLines,Mic,PhoneOff,Volume2,CornerDownLeft,ChartNoAxesCombined,BookOpen,PackageOpen,ReceiptText,CloudSun,Users,Store,NotebookTabs} from 'lucide-react';
import {VoiceSteam} from './VoiceSteam.jsx';
import {LiveOverviewCall} from './LiveOverviewCall.js';
import {conversationWork} from './conversation-work.js';

const stages = {
  Idle: ['Talk to Pankti', 'Ask about your menu, stock or tomorrow’s prep.'],
  Connecting: ['Connecting…', 'Getting the call ready.'],
  'Opening microphone': ['Opening your mic…', 'Choose Allow if your browser asks.'],
  'Opening greeting': ['Starting the conversation…', 'You can speak during the greeting.'],
  Listening: ['Speak now', 'Your mic is on.'],
  'Listening to you': ['I’m listening', 'Pause when you’re done.'],
  'Checking your shop': ['Working on your question', ''],
  'Preparing voice': ['Your answer is ready', 'Preparing the audio.'],
  Speaking: ['Pankti is speaking', 'Speak anytime to interrupt.'],
};
const workIcons={forecast:ChartNoAxesCombined,menu:BookOpen,stock:PackageOpen,vendors:ReceiptText,
  weather:CloudSun,team:Users,shop:Store,sales:NotebookTabs};

export function OverviewVoice({date,days,visible,onMenuChanged}) {
  const startId=useId();
  const focusAfterSwitch=useRef(false),endButton=useRef(null),startButton=useRef(null);
  const [phase,setPhase]=useState('Idle'),[error,setError]=useState(''),[reply,setReply]=useState('');
  const [attempt,setAttempt]=useState(null),[activity,setActivity]=useState(null);
  const [question,setQuestion]=useState('');
  const work=activity?.turn===attempt ? activity?.work : null;
  const [sections,setSections]=useState([]);
  const call=useRef(null), period=useRef(null);
  const [canReplay,setCanReplay]=useState(false);
  const [textOnly,setTextOnly]=useState(false);
  period.current={date,days};
  useEffect(()=>()=>{call.current?.close();call.current=null;},[]);
  useEffect(()=>{
    if(!attempt || !window.EventSource) return;
    const events=new EventSource('/api/overview/live/work/'+encodeURIComponent(attempt));
    events.onmessage=event=>{
      try {
        const work=conversationWork.get(JSON.parse(event.data));
        setActivity({turn:attempt,work});
      } catch { /* Keep the phase label if the display stream is unreadable. */ }
    };
    events.onerror=()=>events.close();
    return ()=>{events.onmessage=null;events.onerror=null;events.close();};
  },[attempt]);
  function displayPhase(stage,id,transcript){
    setPhase(stage);setAttempt(id ?? null);setQuestion(transcript ?? '');setActivity(null);
  }
  const active=phase!=='Idle';
  useEffect(()=>{
    if(focusAfterSwitch.current) (active ? endButton : startButton).current?.focus({preventScroll:true});
    focusAfterSwitch.current=false;
  },[active]);
  function end(event){
    focusAfterSwitch.current=event.detail===0;
    call.current?.close();call.current=null;
    displayPhase('Idle');setError('');setReply('');setSections([]);
  }
  async function start(event){
    if(call.current && !call.current.abort.signal.aborted) return;
    focusAfterSwitch.current=event.detail===0;
    setError('');setReply('');setSections([]);setTextOnly(false);setCanReplay(false);displayPhase('Connecting');
    const session=new LiveOverviewCall({phase:displayPhase,message:setError,changed:onMenuChanged,caption:(text,onlyText,rows)=>{setReply(text);setTextOnly(onlyText);setSections(rows);},replayable:setCanReplay,period:()=>period.current});
    call.current=session;
    try{await session.start();}
    catch(e){if(call.current===session&&!session.abort.signal.aborted)session.fail(e.name==='NotAllowedError'?'Allow microphone access to start a conversation.':e.message);}
  }
  if(!visible&&!active) return null;
  const checking=phase==='Checking your shop';
  const [title,hint]=stages[phase];
  const WorkIcon=workIcons[work?.icon] ?? AudioLines;
  return <section data-active={active} data-phase={phase} className={'conversation-panel'+(!visible?' conversation-compact':'')} aria-label="Business conversation">
    <label htmlFor={active?undefined:startId} className="conversation-visual" aria-hidden="true">
      <VoiceSteam phase={phase} call={call}/>
      {checking && <span className="conversation-workseal" key={work?.icon ?? 'question'}><WorkIcon/></span>}
    </label>
    <div className="conversation-copy">
      <div className="conversation-state" role="status" aria-atomic="true">
        <h2>{checking && work ? work.label : title}</h2>
        {hint && <p>{hint}</p>}
        {checking && <span className="conversation-runline" aria-hidden="true"><i/></span>}
      </div>
      {error && <p role="alert" className="conversation-error">{error}</p>}
      {active ? <div className="conversation-dock" role="group" aria-label="Conversation controls">
        {phase==='Listening to you' ?
          <button type="button" className="conversation-shortcut" onClick={()=>call.current?.sendQuestion()}><CornerDownLeft size={15}/>Send question</button>
          : phase==='Listening' && canReplay ?
          <button type="button" className="conversation-shortcut" onClick={()=>call.current?.replay()}><Volume2 size={16}/>Play reply</button>
          : <span className="conversation-callstate"><i aria-hidden="true"/>{phase==='Connecting' || phase==='Opening microphone'?'Connecting':'In conversation'}</span>}
        <button ref={endButton} type="button" className="conversation-end" aria-label="End conversation" title="End conversation" onClick={end}><PhoneOff size={16}/><span>End</span></button>
      </div> : <button ref={startButton} id={startId} aria-label="Start conversation" type="button" className="conversation-launch" onClick={start}>
        <span className="conversation-mic"><Mic size={19}/></span>Start conversation
      </button>}
    </div>
    {checking && question && <div className="conversation-transcript conversation-question">
      <span>You asked</span><p>{question}</p>
    </div>}
    {!checking && (reply || sections.length>0) && <div className="conversation-transcript">
      {reply && <p className="conversation-reply" aria-live="polite">{reply}</p>}
      {sections.filter(s=>s.rows.length>3 || s.clipped).map(s=><details key={s.key} className="conversation-results">
        <summary>{s.title} ({s.rows.length})</summary>
        <ul>{s.rows.map((row,i)=><li key={i}>{row}</li>)}</ul>
      </details>)}
      {active && textOnly && <p>For a spoken reply, ask Pankti to answer in Hindi or English.</p>}
    </div>}
  </section>;
}

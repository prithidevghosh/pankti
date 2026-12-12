import React,{useEffect,useRef,useState} from 'react';
import {AudioLines,Mic,PhoneOff,Volume2,LoaderCircle} from 'lucide-react';
import {ConversationOrb} from './ConversationOrb.jsx';
import {LiveOverviewCall} from './LiveOverviewCall.js';

const stages = {
  Idle: ['Talk to Pankti', 'Ask about your menu, kitchen stock or tomorrow’s prep.'],
  Connecting: ['Connecting…', 'Getting your conversation ready.'],
  'Opening microphone': ['Opening your mic…', 'If your browser asks, choose Allow.'],
  'Opening greeting': ['Starting the conversation…', 'You can ask your question during the greeting.'],
  Listening: ['Speak now', 'Your mic is on. Ask your question.'],
  'Listening to you': ['I’m listening', 'Pause to send, or tap Send question.'],
  'Checking your shop': ['Checking your shop…', 'Pankti is working on your answer.'],
  'Preparing voice': ['Your answer is ready', 'Getting the spoken reply ready.'],
  Speaking: ['Pankti is speaking', 'You can speak to interrupt.'],
};

export function OverviewVoice({date,days,visible,onMenuChanged}) {
  const [phase,setPhase]=useState('Idle'),[error,setError]=useState(''),[reply,setReply]=useState('');
  const [sections,setSections]=useState([]);
  const call=useRef(null), period=useRef(null);
  const [canReplay,setCanReplay]=useState(false);
  const [textOnly,setTextOnly]=useState(false);
  period.current={date,days};
  useEffect(()=>()=>{call.current?.close();call.current=null;},[]);
  const active=phase!=='Idle';
  function end(){
    call.current?.close();call.current=null;
    setPhase('Idle');setError('');setReply('');setSections([]);
  }
  async function start(){
    if(call.current && !call.current.abort.signal.aborted) return;
    setError('');setReply('');setSections([]);setTextOnly(false);setCanReplay(false);setPhase('Connecting');
    const session=new LiveOverviewCall({phase:setPhase,message:setError,changed:onMenuChanged,caption:(text,onlyText,rows)=>{setReply(text);setTextOnly(onlyText);setSections(rows);},replayable:setCanReplay,period:()=>period.current});
    call.current=session;
    try{await session.start();}
    catch(e){if(call.current===session&&!session.abort.signal.aborted)session.fail(e.name==='NotAllowedError'?'Allow microphone access to start a conversation.':e.message);}
  }
  if(!visible&&!active) return null;
  const [title,hint]=stages[phase];
  const userTurn=phase==='Listening'||phase==='Listening to you';
  const StatusIcon=userTurn?Mic:phase==='Speaking'?Volume2:LoaderCircle;
  return <section data-active={active} data-phase={phase} className={'conversation-panel'+(!visible?' conversation-compact':'')} aria-label="Business conversation">
    <div className="conversation-copy">
      <div className="conversation-state" role="status" aria-atomic="true">
        {active && <StatusIcon aria-hidden="true" size={19}/>}
        <h2>{title}</h2>
        <p>{hint}</p>
      </div>
      {error && <p role="alert" className="conversation-error">{error}</p>}
      {phase==='Listening' && canReplay && <button type="button" className="conversation-control conversation-start" onClick={()=>call.current?.replay()}><Volume2 size={16}/>Play reply</button>}
      {phase==='Listening to you' && <button type="button" className="conversation-control conversation-start" onClick={()=>call.current?.sendQuestion()}>Send question</button>}
      <button type="button" className={'conversation-control'+(active?'':' conversation-start')} onClick={active?end:start}>
        {active?<PhoneOff size={16}/>:<AudioLines size={19}/>}
        {active?'End conversation':'Start conversation'}
      </button>
    </div>
    <div className="conversation-visual">
      <ConversationOrb phase={phase} call={call}/>
      <div className="conversation-legend" aria-hidden="true"><span>You</span><span>Pankti</span></div>
    </div>
    {(reply || sections.length>0) && <div className="conversation-transcript">
      {reply && <p className="conversation-reply" aria-live="polite">{reply}</p>}
      {sections.filter(s=>s.rows.length>3 || s.clipped).map(s=><details key={s.key} className="conversation-results">
        <summary>{s.title} ({s.rows.length})</summary>
        <ul>{s.rows.map((row,i)=><li key={i}>{row}</li>)}</ul>
      </details>)}
      {active && textOnly && <p>For a spoken reply, ask Pankti to answer in Hindi or English.</p>}
    </div>}
  </section>;
}

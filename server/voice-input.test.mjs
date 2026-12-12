import assert from 'node:assert/strict';
import test from 'node:test';
import { inputLanguages, voiceLanguages } from '../shared/overview-languages.mjs';
import { voiceInput } from './services/voice-input.mjs';

test('passes through all 23 input locales, the original transcript and optional translation', async () => {
  assert.equal(Object.keys(inputLanguages).length, 23);
  for (const language of Object.keys(inputLanguages)) {
    const speech = async (_file, _terms, options) => ({
      language, transcript: options.mode === 'translate' ? 'translation' : 'original',
    });
    const result = await voiceInput(speech, {}, []);
    assert.equal(result.inputLanguage, language);
    assert.equal(result.transcript, 'original');
    assert.equal(result.englishGloss, language in voiceLanguages ? undefined : 'translation');
  }
});

test('translation failure preserves the original and its locale', async () => {
  const speech = async (_file, _terms, options) => {
    if (options.mode === 'translate') throw Error('temporarily unavailable');
    return {transcript: 'original', language: 'sat-IN'};
  };
  assert.deepEqual(await voiceInput(speech, {}), {transcript:'original',inputLanguage:'sat-IN'});
});

test('recognition failures and silent recordings produce distinct log outcomes', async () => {
  for (const [status,outcome] of [[422,'noSpeech'],[502,'transcriptionFailed']]) {
    const events=[];
    const error=Object.assign(new Error('provider details'),{status});
    const log={write:async (stage,fields)=>events.push([stage,fields])};
    await assert.rejects(voiceInput(async()=>{throw error;}, {}, [], 'verbatim', log),e=>e===error);
    assert.deepEqual(events,[['transcribing',undefined],[outcome,{errorType:'Error',errorStatus:status}]]);
  }
});

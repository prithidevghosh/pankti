import { locale, voiceLanguages } from '../../shared/overview-languages.mjs';

// Keep the transcript in the speaker's language. The acoustic locale is a
// hint for the interpreter, particularly for languages sharing a script.
export async function voiceInput(speech, file, keyterms = [], mode = 'verbatim', log) {
  const start = log?.write('transcribing');
  let input;
  try {
    input = await recognize(speech, file, keyterms, mode);
  } catch (error) {
    await start;
    await log?.write(error.status === 422 ? 'noSpeech' : 'transcriptionFailed', {
      errorType: error.name, ...(Number.isInteger(error.status) && { errorStatus: error.status }),
    });
    throw error;
  }
  await start;
  await log?.write('transcribed', input);
  return input;
}

async function recognize(speech, file, keyterms, mode) {
  const heard = await speech(file, keyterms, { withLanguage: true, mode });
  if (typeof heard === 'string') return { transcript: heard };
  const inputLanguage = locale(heard.language);
  const input = { transcript: heard.transcript, inputLanguage };
  if (inputLanguage && !Object.hasOwn(voiceLanguages, inputLanguage)) {
    // Give the planner an acoustic translation for the lower-resource languages.
    // Keep the original for names, numeric evidence, history and replies.
    try {
      const translated = await speech(file, [], { withLanguage: true, mode: 'translate' });
      if (translated?.transcript && translated.transcript !== input.transcript)
        input.englishGloss = translated.transcript;
    } catch {
      // A translation outage must not discard a successful original transcription.
    }
  }
  return input;
}

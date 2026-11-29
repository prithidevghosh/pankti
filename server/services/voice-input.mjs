import { locale, voiceLanguages } from '../../shared/overview-languages.mjs';

// Keep the transcript in the speaker's language. The acoustic locale is a
// hint for the interpreter, particularly for languages sharing a script.
export async function voiceInput(speech, file, keyterms = [], mode = 'verbatim') {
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

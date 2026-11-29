import { indiaPhone } from '../phone-auth.mjs';

// Decimal digit sets in Unicode are consecutive blocks of ten, including
// scripts with several adjacent sets (such as mathematical styled digits).
function asciiDigit(character) {
  const code = character.codePointAt(0);
  let first = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(first - 1))) first--;
  return String((code - first) % 10);
}

export function signupPhone(value) {
  if (typeof value !== 'string') return null;
  let digits = value.normalize('NFKC').replace(/\p{Nd}/gu, asciiDigit)
    .replace(/[\s().\-–—]/gu, '');
  if (/^0091\d{10}$/.test(digits)) digits = digits.slice(2);
  if (/^0\d{10}$/.test(digits)) digits = digits.slice(1);
  if (/^\d{10}$/.test(digits)) digits = '91' + digits;
  if (/^91\d{10}$/.test(digits)) digits = '+' + digits;
  return indiaPhone.test(digits) ? digits : null;
}

// For digit-by-digit dictation, preserve every digit of the quoted evidence.
// The multilingual interpreter still handles grouped numbers, corrections,
// repetition and languages or spellings outside this fast path.
const digitWords = new Map();
for (const sequence of [
  'শূন্য এক দুই তিনি চাৰি পাঁচ ছয় সাত আঠ ন',
  "जिर' से नै थाम ब्रै बा द' स्नि दाइन गु",
  'सिफर इक दो त्रै चार पंज छे सत्त अट्ठ नौ',
  'صِفر اَکھ دۄہ ترٛےٚ ژور پانٛژھ شےٚ سَتھ اَٹھ نوٚ',
  'शून्य एक दोन तीन चार पांच स सात आठ णव',
  'शून्य एक दू तीन चार पांच छह सात आठ नौ',
  'ꯖꯤꯔꯣ ꯑꯃ ꯑꯅꯤ ꯑꯍꯨꯝ ꯃꯔꯤ ꯃꯉꯥ ꯇꯔꯨꯛ ꯇꯔꯦꯠ ꯅꯤꯄꯥꯟ ꯃꯥꯄꯟ',
  'शून्य एक दुई तीन चार पाँच छ सात आठ नौ',
  'शून्यम् एकम् द्वे त्रीणि चत्वारि पञ्च षट् सप्त अष्ट नव',
  'ᱡᱤᱨᱳ ᱢᱤᱫ ᱵᱟᱨ ᱯᱮ ᱯᱩᱱ ᱢᱚᱬᱮ ᱛᱩᱨᱩᱭ ᱮᱭᱟᱭ ᱤᱨᱟᱹᱞ ᱟᱨᱮ',
  'ᱡᱤᱨᱳ ᱢᱤᱫ ᱵᱟᱨ ᱯᱮ ᱯᱩᱱ ᱢᱚᱬᱮ ᱛᱩᱨᱩᱭ ᱮᱭᱟᱭ ᱟᱴ ᱟᱨᱮ',
  'ٻڙي هڪ ٻه ٽي چار پنج ڇهه ست اٺ نو',
  'صفر ایک دو تین چار پانچ چھ سات آٹھ نو',
  'പൂജ്യം ഒന്ന് രണ്ട് മൂന്ന് നാല് അഞ്ച് ആറ് ഏഴ് എട്ട് ഒൻപത്',
  'zero one two three four five six seven eight nine',
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ',
  'जीरो एक दो तीन चार पांच छः सात आठ नौ',
  'শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয়',
  'సున్నా ఒకటి రెండు మూడు నాలుగు ఐదు ఆరు ఏడు ఎనిమిది తొమ్మిది',
  'பூஜ்ஜியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது',
  'சுழியம் ஒன்று இரண்டு மூன்று நான்கு ஐந்து ஆறு ஏழு எட்டு ஒன்பது',
  'ਸਿਫ਼ਰ ਇੱਕ ਦੋ ਤਿੰਨ ਚਾਰ ਪੰਜ ਛੇ ਸੱਤ ਅੱਠ ਨੌਂ',
  'શૂન્ય એક બે ત્રણ ચાર પાંચ છ સાત આઠ નવ',
  'ಶೂನ್ಯ ಒಂದು ಎರಡು ಮೂರು ನಾಲ್ಕು ಐದು ಆರು ಏಳು ಎಂಟು ಒಂಬತ್ತು',
  'പൂജ്യം ഒന്ന് രണ്ട് മൂന്ന് നാല് അഞ്ച് ആറ് ഏഴ് എട്ട് ഒമ്പത്',
  'शून्य एक दोन तीन चार पाच सहा सात आठ नऊ',
  'ଶୂନ ଏକ ଦୁଇ ତିନି ଚାରି ପାଞ୍ଚ ଛଅ ସାତ ଆଠ ନଅ',
]) {
  sequence.normalize('NFC').split(' ').forEach((word, digit) => digitWords.set(word, String(digit)));
}

// Preserve only complete digit runs. The interpreter still decides whose
// number it is and whether a correction supersedes it.
export function normalizeSignupTranscript(transcript) {
  const source = transcript.normalize('NFC');
  const tokens = [...source.matchAll(/[\p{L}\p{M}\p{Nd}]+(?:['’](?=\s|$|।))?/gu)];
  let text = '', cursor = 0, run = [], digits = '';
  function flush() {
    if (run.length >= 2 && signupPhone(digits)) {
      const first = run[0], last = run.at(-1);
      text += source.slice(cursor, first.index) + digits;
      cursor = last.index + last[0].length;
    }
    run = [];
    digits = '';
  }
  for (const token of tokens) {
    const value = digitWords.get(token[0].toLowerCase()) ??
      (/^\p{Nd}+$/u.test(token[0]) ? token[0].replace(/\p{Nd}/gu, asciiDigit) : undefined);
    const previous = run.at(-1);
    if (previous && !/^[\s,،-]*$/u.test(source.slice(previous.index + previous[0].length, token.index))) flush();
    if (value === undefined) flush();
    else { run.push(token); digits += value; }
  }
  flush();
  return text + source.slice(cursor);
}

function literalPhone(phrase) {
  const tokens = phrase.normalize('NFC').toLowerCase().trim().split(/[\s,.।،!?]+/u);
  const parts = tokens.map(token => digitWords.get(token) ?? token);
  const literal = parts.join(' ');
  // undefined means the interpreter must handle this phrasing; null means
  // the evidence was entirely digits but did not form a valid number.
  if (/^[\p{Nd}\s+().\-–—]+$/u.test(literal)) return signupPhone(literal);
}

export function resolveSignupPhone(draft, transcript) {
  const span = draft.phoneSpoken?.normalize('NFC').trim();
  const source = transcript.normalize('NFC');
  if (span && source.includes(span)) {
    const phone = literalPhone(span);
    if (phone !== undefined) return phone;
    if (draft.phoneGroups?.length && draft.phoneGroups.every(group => /^[0-9]+$/.test(group)))
      return signupPhone(draft.phoneGroups.join(''));
  }
  const whole = literalPhone(source);
  if (whole !== undefined) return whole;
  if (Object.hasOwn(draft, 'phoneSpoken') && (!span || !source.includes(span))) return null;
  return signupPhone(draft.phone);
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSignupPhone, signupPhone } from './services/signup-phone.mjs';

test('formats local, international, grouped and native decimal digits for the signup field', () => {
  for (const number of ['98765 43210', '+91 (98765) 43210', '0091-9876543210',
    '09876543210', '९८७६५४३२१०', '৯৮৭৬৫৪৩২১০', '౯౮౭౬౫౪౩౨౧౦', '௯௮௭௬௫௪௩௨௧௦', '੯੮੭੬੫੪੩੨੧੦'])
    assert.equal(signupPhone(number), '+919876543210', number);
});

test('uses the spoken digit span without picking up digits from the shop name', () => {
  const transcript = 'ক্যাফে ২৪, ফোন ৯৮৭৬৫ ৪৩২১০';
  assert.equal(resolveSignupPhone({phone: null, phoneSpoken: '৯৮৭৬৫ ৪৩২১০'}, transcript), '+919876543210');
  assert.equal(resolveSignupPhone({phone: null}, '९८७६५४३२१०'), '+919876543210');
  assert.equal(resolveSignupPhone({phone: '+919876543210', phoneSpoken: '৯৮৭৬৫'}, 'ফোন ৯৮৭৬৫'), null);
  for (const invalid of ['1234567890','987654321','98765432100','+1 9876543210','Cafe 9876543210'])
    assert.equal(signupPhone(invalid), null);
});

test('retains the first spoken Tamil digit even when the interpretation dropped it', () => {
  const phoneSpoken = 'ஒன்பது எட்டு ஏழு ஆறு ஐந்து நான்கு மூன்று இரண்டு ஒன்று பூஜ்ஜியம்';
  assert.equal(resolveSignupPhone({phone: '+91876543210', phoneSpoken}, 'என் மொபைல் எண் ' + phoneSpoken), '+919876543210');
});

test('honors individually interpreted groups for words outside the literal digit dictionary', () => {
  const phoneSpoken = 'वाक्यांश';
  const groups = [...'9876543210'];
  assert.equal(resolveSignupPhone({phoneSpoken, phoneGroups: groups, phone: null}, phoneSpoken), '+919876543210');
});

test('normalizes complete number runs even when other words surround them', async () => {
  const { normalizeSignupTranscript } = await import('./services/signup-phone.mjs');
  for (const words of [
    "गु दाइन स्नि द' बा ब्रै थाम नै से जिर'",
    'ᱟᱨᱮ ᱟᱴ ᱮᱭᱟᱭ ᱛᱩᱨᱩᱭ ᱢᱚᱬᱮ ᱯᱩᱱ ᱯᱮ ᱵᱟᱨ ᱢᱤᱫ ᱡᱤᱨᱳ',
    'ꯃꯥꯄꯟ ꯅꯤꯄꯥꯟ ꯇꯔꯦꯠ ꯇꯔꯨꯛ ꯃꯉꯥ ꯃꯔꯤ ꯑꯍꯨꯝ ꯑꯅꯤ ꯑꯃ ꯖꯤꯔꯣ',
  ]) assert.equal(normalizeSignupTranscript('Cafe 24, phone '+words+' ।'), 'Cafe 24, phone 9876543210 ।');
  assert.equal(normalizeSignupTranscript('nine eight seven'), 'nine eight seven');
});

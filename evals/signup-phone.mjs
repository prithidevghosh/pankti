import assert from 'node:assert/strict';
import { interpret } from '../server/providers.mjs';
import { resolveSignupPhone } from '../server/services/signup-phone.mjs';

const examples = [
  ['Hindi', 'मेरा नाम रवि है, मेरी दुकान का नाम रवि कैफ़े है। मेरा मोबाइल नंबर नौ आठ सात छह पाँच चार तीन दो एक शून्य है।'],
  ['Bengali', 'আমার নাম রবি, আমার দোকানের নাম রবি ক্যাফে। আমার মোবাইল নম্বর নয় আট সাত ছয় পাঁচ চার তিন দুই এক শূন্য।'],
  ['Telugu', 'నా పేరు రవి. మా దుకాణం పేరు రవి కేఫ్. నా మొబైల్ నంబర్ తొమ్మిది ఎనిమిది ఏడు ఆరు ఐదు నాలుగు మూడు రెండు ఒకటి సున్నా.'],
  ['Tamil', 'என் பெயர் ரவி. என் கடையின் பெயர் ரவி கஃபே. என் மொபைல் எண் ஒன்பது எட்டு ஏழு ஆறு ஐந்து நான்கு மூன்று இரண்டு ஒன்று பூஜ்ஜியம்.'],
  ['Punjabi', 'ਮੇਰਾ ਨਾਮ ਰਵੀ ਹੈ। ਮੇਰੀ ਦੁਕਾਨ ਦਾ ਨਾਮ ਰਵੀ ਕੈਫੇ ਹੈ। ਮੇਰਾ ਮੋਬਾਈਲ ਨੰਬਰ ਨੌਂ ਅੱਠ ਸੱਤ ਛੇ ਪੰਜ ਚਾਰ ਤਿੰਨ ਦੋ ਇੱਕ ਸਿਫ਼ਰ ਹੈ।'],
];
for (const [language, transcript] of examples) {
  const draft = await interpret('signup', transcript, {});
  assert.equal(resolveSignupPhone(draft, transcript), '+919876543210', language);
  assert.ok(draft.name && draft.businessName, language);
  console.log(language, 'passed');
}

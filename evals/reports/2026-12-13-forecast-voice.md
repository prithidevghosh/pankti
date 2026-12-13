# Overview voice and Tomorrow’s Prep

13 December 2026 · 63 of 63 forecast conversations passed.

Each question went through the hosted language model and the Overview report endpoint. Each disposable shop had a published seven-day fixture with different demand, saved prep and bill counts on every date. Successful dated reads were checked against the same authenticated API as the dashboard date picker and the forecast date saved with the spoken reply. The suite also checked for unexpected changes to shop records.

In the browser test, Chrome selected the second service date and displayed 45 portions. A synthesized Hindi question about that date went through the microphone input, speech recognition and reply playback. Pankti spoke 45 portions. First answer audio arrived 4.33 seconds after the last word in that run.

An additional read-only comparison used the publication from the outlet in the reported transcript. The seven dates agreed on demand and prep for all 94 dishes. Replaying the original Hindi question in a disposable copy of that publication returned 202 portions for 14 December, matching the kitchen sheet. The outlet uses simulated sales history.

To repeat the transcript check, run `npm run eval:overview -- --forecast`. For a synthesized speech run, add `--audio` and the desired case IDs. These checks measure agreement with published forecasts. Predictive accuracy requires observed sales after service.

| Case | Question | Spoken reply |
| --- | --- | --- |
| forecast-voice-1 | How many dine-in bills are forecast tomorrow? | Tomorrow, 31 dine-in bills are forecast. |
| forecast-voice-2 | कल कितने डोसा बिकने का अनुमान है? | कल डोसा बिकने का अनुमान 26 है। |
| forecast-voice-3 | How many portions of Dosa did I save for 2026-12-14? | You saved 29 portions of Dosa for 2026-12-14. |
| forecast-voice-4 | Which dish is likely to sell most tomorrow? | Dosa is likely to sell the most tomorrow, with an expected 26 portions. Tea is expected to sell 11 portions, and Paneer is off the menu. |
| forecast-voice-5 | कल जो डिश परोस रहे हैं उनमें सबसे कम किसकी बिक्री का अनुमान है? | कल सबसे कम बिक्री का अनुमान 'Tea' के लिए है, जिसकी अनुमानित बिक्री 11 कप है। |
| forecast-voice-6 | How many portions in total are on my saved prep sheet tomorrow? | Your saved prep sheet for tomorrow has a total of 43 portions: 29 Dosa, 14 Tea, and 0 Paneer. |
| forecast-voice-7 | For 2026-12-14, is Paneer excluded from my service plan? | Yes, Paneer is excluded from your service plan for 2026-12-14. It is marked off menu for that date. |
| forecast-voice-8 | For 2026-12-14, tell me the lower and upper demand estimates for Tea. | For 2026-12-14, the lower demand estimate for Tea is 9 portions and the upper estimate is 16 portions. |
| forecast-voice-9 | How many dine-in orders are you expecting the day after tomorrow? | You can expect about 32 dine-in orders the day after tomorrow. |
| forecast-voice-10 | परसों डोसा की बिक्री का अनुमान बताओ। | परसों डोसा की बिक्री का अनुमान 27 प्लेट है। |
| forecast-voice-11 | Read me the saved Dosa quantity for 2026-12-15. | The saved Dosa quantity for 2026-12-15 is 30 portions. |
| forecast-voice-12 | What is our predicted bestseller the day after tomorrow? | The predicted bestseller for the day after tomorrow is Dosa, with an expected 27 portions to be sold. |
| forecast-voice-13 | परसों सर्व होने वाली डिश में कौन सी सबसे कम बिकेगी? | परसों (15 दिसंबर 2026) सबसे कम बिकने वाली डिश Tea है, जिसकी अनुमानित बिक्री 12 प्लेट है। |
| forecast-voice-14 | How much should the kitchen cook altogether the day after tomorrow? | The kitchen should cook a total of 45 portions the day after tomorrow. This includes 30 portions of Dosa and 15 portions of Tea. Paneer is off the menu for that day. |
| forecast-voice-15 | Did I leave Paneer off the prep plan for 2026-12-15? | Yes, Paneer is off the prep plan for 2026-12-15. It is marked as off menu and has zero portions planned for that date. |
| forecast-voice-16 | What is the forecast range for Tea the day after tomorrow? | The forecast range for Tea the day after tomorrow is 10 to 17 portions. |
| forecast-voice-17 | Give me the projected number of dine-in tickets for 2026-12-16. | The projected number of dine-in tickets for 2026-12-16 is 33. |
| forecast-voice-18 | 2026-12-16 को डोसा की अनुमानित मांग कितनी है? | 2026-12-16 को डोसा की अनुमानित मांग 28 प्लेट है। |
| forecast-voice-19 | What does my saved sheet say to cook for Dosa on 2026-12-16? | Your saved sheet for 2026-12-16 says to cook 31 portions of Dosa. |
| forecast-voice-20 | Which dish leads the demand forecast for 2026-12-16? | Dosa leads the demand forecast for 2026-12-16, with an expected 28 portions to be sold. |
| forecast-voice-21 | 2026-12-16 को जो परोसेंगे उनमें सबसे कम मांग किसकी है? | 2026-12-16 को सबसे कम मांग 'Tea' की है, जिसकी अनुमानित बिक्री 13 कप है। |
| forecast-voice-22 | Read the total portions to cook for 2026-12-16. | You need to cook a total of 47 portions for 2026-12-16. This includes 31 portions of Dosa and 16 portions of Tea. Paneer is off the menu for that day. |
| forecast-voice-23 | Is Paneer off-menu on my saved kitchen sheet for 2026-12-16? | Paneer is off-menu on your saved kitchen sheet for 2026-12-16. It will not be available for sale on that date. |
| forecast-voice-24 | How low and how high could Tea demand be on 2026-12-16 according to the prep forecast? | On 2026-12-16, Tea demand could be as low as 11 and as high as 18 portions according to the prep forecast. |
| forecast-voice-25 | What is our dine-in order forecast for 2026-12-17? | Your dine-in order forecast for 2026-12-17 is 34 orders. This estimate is based on the Chronos-2 median forecast from your recent daily dine-in bill counts. |
| forecast-voice-26 | 2026-12-17 को डोसा के कितने पोर्शन बिक सकते हैं? | 2026-12-17 को डोसा के लगभग 29 पोर्शन बिक सकते हैं। |
| forecast-voice-27 | Check the Dosa batch on my saved plan for 2026-12-17. | Your saved plan for 2026-12-17 has Dosa set at 32 portions. This is the batch you planned to prepare for that day. |
| forecast-voice-28 | Which dish do you think will sell the most on 2026-12-17? | Dosa is expected to sell the most on 2026-12-17, with a forecast of 29 portions. Paneer is off the menu for that day. |
| forecast-voice-29 | 2026-12-17 को के लिए परोसी जाने वाली डिश में सबसे कम बिक्री किसकी होगी? | 2026-12-17 को परोसी जाने वाली डिश में सबसे कम बिक्री का अनुमान Tea के लिए है। |
| forecast-voice-30 | What is the combined batch size across all dishes for 2026-12-17? | The combined batch size across all dishes for 2026-12-17 is 49 portions. |
| forecast-voice-31 | Check whether the prep plan for 2026-12-17 excludes Paneer. | Paneer is excluded from the prep plan for 2026-12-17. It is marked off menu for that date. |
| forecast-voice-32 | What lower and upper bounds does the forecast give for Tea on 2026-12-17? | The forecast for Tea on 2026-12-17 gives a lower bound of 12 and an upper bound of 19 portions expected to sell. |
| forecast-voice-33 | Roughly how many dine-in orders should we expect on 2026-12-18? | You should expect about 35 dine-in orders on 18th December 2026. |
| forecast-voice-34 | 2026-12-18 को कितनी प्लेट डोसा बिकने की उम्मीद है? | 2026-12-18 को डोसा की 30 प्लेट बिकने की उम्मीद है। |
| forecast-voice-35 | For service on 2026-12-18, how many Dosa did I put down to make? | For service on 2026-12-18, you put down 33 Dosa to make. |
| forecast-voice-36 | What ranks first in expected sales for 2026-12-18? | Dosa ranks first in expected sales for 2026-12-18, with a forecast of 30 portions. This prediction is based on the Chronos-2 median forecast and is a simulated estimate. |
| forecast-voice-37 | 2026-12-18 को किस उपलब्ध डिश की मांग सबसे कम रहने का अनुमान है? | 2026-12-18 को सबसे कम मांग वाली उपलब्ध डिश Tea है, जिसकी अनुमानित बिक्री 15 प्लेट है। |
| forecast-voice-38 | For my 2026-12-18 service, what is the total number of portions I planned? | For your 2026-12-18 service, you have planned a total of 51 portions across all dishes. |
| forecast-voice-39 | Is Paneer among the dishes excluded from service on 2026-12-18? | Yes, Paneer is excluded from service on 2026-12-18. It is marked off the menu for that date. |
| forecast-voice-40 | What is the predicted Tea sales range for 2026-12-18? | The predicted sales range for Tea on 2026-12-18 is 13 to 20 cups. |
| forecast-voice-41 | For 2026-12-19, what is the forecast count of bills? | The forecasted count of bills for 2026-12-19 is 36. |
| forecast-voice-42 | 2026-12-19 को डोसा की संभावित बिक्री कितनी प्लेट है? | 2026-12-19 को डोसा की संभावित बिक्री 31 प्लेट है। |
| forecast-voice-43 | How much Dosa did my kitchen plan allocate for 2026-12-19? | Your kitchen planned to prepare 34 portions of Dosa for 2026-12-19. |
| forecast-voice-44 | From the available dishes, what should be most popular on 2026-12-19? | On 2026-12-19, among the available dishes, Dosa is expected to be the most popular, with a forecast of 31 portions likely to sell. Paneer is off the menu that day. |
| forecast-voice-45 | 2026-12-19 को मेन्यू में रखी गई डिश में कौन सी सबसे कम बिकेगी? | 2026-12-19 को मेन्यू में रखी गई डिश में सबसे कम बिकने वाली डिश 'Tea' है, जिसकी अनुमानित बिक्री 16 है। |
| forecast-voice-46 | How many portions are we planning to prepare on 2026-12-19? | You are planning to prepare a total of 53 portions on 2026-12-19. This includes 34 portions of Dosa and 19 portions of Tea. Paneer is off the menu for that day, so no portions are planned for it. |
| forecast-voice-47 | For 2026-12-19, did I mark Paneer off the prep sheet? | Yes, for 2026-12-19, you marked Paneer as zero on the prep sheet. That means you planned not to prepare any Paneer for that day. |
| forecast-voice-48 | What range of portions could Tea sell on 2026-12-19? | On 2026-12-19, Tea could sell between 14 and 21 portions. |
| forecast-voice-49 | How many customer orders does our service forecast show on 2026-12-20? | The service forecast for 2026-12-20 shows an expected 37 customer orders. This is based on the Chronos-2 median forecast from daily dine-in bill counts. Please note, this is a predicted number of orders, not actual sales. |
| forecast-voice-50 | 2026-12-20 को डोसा कितने बिकेंगे? | 2026-12-20 को डोसा के 32 बिकने का अनुमान है। |
| forecast-voice-51 | What is my final saved Dosa prep quantity for 2026-12-20? | Your final saved Dosa prep quantity for 2026-12-20 is 35 portions. |
| forecast-voice-52 | Looking at 2026-12-20, which dish has the highest expected demand? | On 2026-12-20, Dosa has the highest expected demand with 32 portions predicted to sell. |
| forecast-voice-53 | 2026-12-20 को जो डिश सर्व करेंगे उनमें सबसे कम कौन सी बिक सकती है? | 2026-12-20 को जो डिश सर्व करेंगे, उनमें सबसे कम बिकने का अनुमान 'Tea' के लिए है। इसका अनुमानित बिक्री 17 कप है। |
| forecast-voice-54 | Add up the planned portions for the kitchen on 2026-12-20. | The total planned portions for the kitchen on 2026-12-20 is 55. This includes 35 portions of Dosa and 20 portions of Tea. Paneer is off the menu for that day. |
| forecast-voice-55 | Does the list of items excluded from my 2026-12-20 service include Paneer? | Yes, Paneer is excluded from your service on 2026-12-20. It is marked off menu for that date. |
| forecast-voice-56 | Give me both ends of the Tea demand forecast for 2026-12-20. | On 2026-12-20, Tea is forecast to sell between 15 and 22 portions. |
| forecast-voice-57 | After “What is the dine-in order forecast for tomorrow?” — And the day after tomorrow? | The dine-in order forecast for the day after tomorrow (2026-12-15) is 32 orders. This estimate is based on the Chronos-2 median forecast from recent daily dine-in bill counts. |
| forecast-voice-58 | After “How many portions of Dosa will sell on 2026-12-19?” — And how many portions of Tea do we expect that same day? | On 2026-12-19, you can expect to sell 16 portions of Tea. |
| forecast-voice-59 | Tell me the customer order prediction for 2026-12-23. | Sorry, I can't provide a customer order prediction for 2026-12-23. Forecasts are only available for dates from 2026-12-14 to 2026-12-20. Please choose a date within that range if you need a prediction. |
| forecast-voice-60 | How many dine-in orders do you forecast for tomorrow? | There is no dine-in order forecast available for tomorrow yet. Please refresh to generate a forecast from your outlet’s dine-in sales. |
| forecast-voice-61 | How many tickets will we get tomorrow? | There is no ticket estimate available for tomorrow. The forecast does not provide a predicted order count for 2026-12-14. |
| forecast-voice-62 | Kal ki prep sheet mein kitne Dosa banane hain? | कल की prep sheet के हिसाब से 29 Dosa बनाने हैं। |
| forecast-voice-63 | कल मुझे कुल कितने पोर्शन तैयार करने चाहिए? | कल आपको कुल 43 पोर्शन तैयार करने चाहिए। इसमें 29 पोर्शन डोसा और 14 पोर्शन चाय के शामिल हैं। पनीर कल मेनू में नहीं है, इसलिए उसकी तैयारी ज़रूरी नहीं है। |

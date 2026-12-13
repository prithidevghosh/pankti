# Pankti · Tomorrow’s Prep

**How much should we cook tomorrow?** Make too few chapatis and the kitchen runs out mid-service. Make too many and the last batch goes to waste. Pankti uses an independent restaurant’s own dine-in bills to forecast demand **dish by dish for the next seven business days**. The owner chooses a date, adjusts the suggested portions and prints a sheet the kitchen can cook from.

**[Try the forecast on Pankti](https://pankti.xyz/#prep)** · After signing in to a new workspace, open **Tomorrow’s Prep → Open Jalgaon sample plan**. The built-in example works without API keys. [Run locally](#run-it-with-docker) · [Watch the restaurant demo (2:48)](https://www.youtube.com/watch?v=u4FQ8Gmn4iE)

![Jalgaon sample kitchen sheet showing typical sales beside editable prep quantities for chapati, bhakri, shev bhaji and jira rice.](docs/media/kitchen-prep-sheet.png)

In this sample, the forecast for bhakri is **2.82 portions on a typical day**. The kitchen sheet proposes **11 to cook** under its selected batch policy. Those numbers answer different questions. One estimates demand. The other lets the owner decide how much risk to take on running out. The owner can change that batch with a tap.

## From a spoken order to a kitchen plan

1. **Record service as it happens.** A cashier takes an order by voice. Issued dine-in bills feed each dish’s sales history. Marking a dish sold out helps Pankti account for days when the kitchen couldn’t offer it.
2. **Plan the next service.** Chronos-2 forecasts eligible dishes after at least seven recorded observations. Pick a day, compare **Smaller**, **Usual** and **Extra** batches, or ask the voice assistant about that date. For your own outlet, set its location and service hours in **Profile** and choose **Refresh prediction**. The sheet shows weather and calendar context when available.
3. **Close the loop.** Save the portions, print the sheet, then log how much was prepared and discarded. In the Jalgaon sample’s historical replay, choose your quantities first and reveal the recorded sales afterward.

**How well does it forecast?** We replayed the final seven services per outlet, using only earlier sales for each prediction. Across ten Delhi NCR **delivery** outlets, the mean absolute error was **0.32 portions per dish-day**. On Jalgaon’s **reconstructed dine-in** data, it was **0.85**. Both averages include zero-sale days. On days a dish sold, the forecast landed within the study’s narrow 85–105% band in 157 of 985 Delhi cases and 9 of 44 Jalgaon cases. These are historical benchmarks. [Per-date results and scoring](forecast/reports/restored-dish-forecast/README.md) · [Forecast model and data requirements](forecast/README.md)

## A shift with Pankti

[![Pankti. Your restaurant. Your voice. An illustrated view through the restaurant’s serving hatch.](docs/media/restaurant-masthead.jpg)](https://pankti.xyz/)

| At the restaurant | What Pankti does |
| --- | --- |
| **Before opening** · The menu is six printed pages. | Photograph the pages or dictate dishes and prices. Review the extracted dishes, portions and categories together. Duplicate rows are flagged. Teach a phrase like “college special” once and it expands into the right dishes at their current prices. |
| **Lunch rush** · “Three butter roti, one chole, extra onion. Ravi, clear table four.” | Keeps the food and serving request apart from the aside. The cashier can revise the draft by voice or hand, then issue an itemised bill with the shop’s GST and UPI QR. Record cash, UPI and money still due. |
| **At the back door** · The invoice says 5 kg of onions. The scale says 4.8. | Upload the supplier’s invoice as a photo or PDF. Read out what arrived as you weigh each item. Pankti matches the lines and flags the **200 g shortage** alongside the items that checked out. The vendor ledger tracks purchases, payments and outstanding dues. |
| **In the kitchen** · The last plate of rajma leaves the counter. | Link ingredients and batch yields to dishes. Issuing a bill deducts the mapped quantities for the portions sold. See daily usage, record deliveries and physical counts, or tell the menu that a dish has sold out for the day. |
| **At closing** · “Bill 0003 ka kitna baaki hai?” Then, “Isme 200 cash mile.” | The Overview conversation carries the bill into the next turn, records the payment and reports the balance. Ask about a supplier the same way. On screen, compare sales with money collected, see payments by hour and find the top dishes for a date range. |

### The counter also works over WhatsApp

A registered staff member can send a voice note from the floor. Pankti acknowledges the note, books an itemised order into the restaurant’s ledger and sends the **bill PDF back in the chat**. Staff can record how the customer paid. Supplier payments, stock receipts and physical counts can come in through staff voice notes, too. An unresolved sale waits for dish details before it contributes to sales.

### At 10 p.m., the owner gets a decision to make

On a connected restaurant account, Pankti checks empty ingredients at **10 p.m. IST** or when the owner selects **Check stock now**. It proposes quantities using the shop’s recipes and recent sales, with kitchen usage or delivery history as fallbacks. The owner receives a stock review PDF on their registered WhatsApp number. **Approve order** sends the purchase order PDF to the saved supplier. **Decline** closes the review. Stock changes when the delivery is recorded.

![Stock review, owner approval and supplier purchase order in the Pankti dashboard. Browser capture from a test restaurant with simulated WhatsApp receipts.](docs/media/restock-replay.gif)

*The dashboard replay above uses a test restaurant. On a connected sender, delivery and read statuses come from WhatsApp.* [Open the owner’s sample stock review](apps/web/public/whatsapp/owner-sample.pdf) · [Open the supplier’s sample purchase order](apps/web/public/whatsapp/vendor-sample.pdf)

## Try it yourself

**Try voice billing** · Create an account with sample details. In **Menu**, choose **Dictate dishes**, say “Tea, twenty rupees,” then review and save. In **Orders**, say “Two teas” and create the bill. With the default zero GST, the ticket should show **₹40**. Open **Overview** to see the sale. Browser recording needs microphone permission and HTTPS or localhost.

**Without provider keys** · Start the Docker workspace below, register a sample shop and open **Tomorrow’s Prep** to explore the Jalgaon example. To check persistence, edit the business name in **Profile**, save and reload. Voice interpretation, document extraction and live WhatsApp messaging need their respective integrations.

## Run it with Docker

Install Docker with Compose v2 and start the Docker engine. The first build downloads images and dependencies. The app starts without a `.env` file or API keys.

```sh
git clone https://github.com/prithidevghosh/pankti.git
cd pankti
docker compose up --build --wait
```

Open **[localhost:4180](http://localhost:4180)** on the host, or `http://<docker-host-ip>:4180` from another device on the same network. Choose **Create an account** and enter a sample name, business name and ten-digit Indian mobile number. The default judging workspace uses phone-number-only sign-in. Use sample data there. For real restaurant records, enable verified sign-in and HTTPS. [Authentication setup](docs/CREDENTIALS.md)

| Task | Command |
| --- | --- |
| Check startup and API health | `docker compose ps` and `curl http://localhost:4180/api/health` |
| See startup logs | `docker compose logs --tail=100 app mongo` |
| Change the host port | `PANKTI_PORT=4181 docker compose up --build --wait` |
| Stop and keep records | `docker compose down` |

Compose serves the web app and API together. MongoDB uses a persistent volume and stays on the internal network. If a second device cannot connect, check the host address and firewall rule for the published port.

## What runs where

| Part | Implementation |
| --- | --- |
| Website and API | React + Vite in [apps/web](apps/web). Express serves the compiled site and the restaurant-scoped API. MongoDB replica-set transactions keep bill and stock changes consistent. [Backend and schema](docs/BACKEND.md) |
| Voice and documents | Sarvam transcribes with automatic language detection and speaks replies in supported output languages. OpenAI interprets transcripts using the shop’s menu and ledger context, and reads photographed menus and supplier invoices. [Voice workflows and language coverage](docs/VOICE-WORKFLOWS.md) |
| Kitchen forecast | Chronos-2 runs on a Python CPU runtime. The sample plan is precomputed. Live predictions need eligible history and model weights. OpenWeather can supply local weather. [Forecast setup](forecast/README.md#run-locally) |
| WhatsApp | Meta Cloud API sends bills, stock reviews and purchase orders. A signed webhook receives staff notes, approval replies and delivery receipts. Live messaging needs an authorised sender and an eligible deployment. Business-initiated restock messages outside the recipient’s service window need approved document templates. [Sender, templates and scheduler setup](docs/WHATSAPP.md) |

For optional integrations, copy [.env.example](.env.example) to `.env` and add the relevant **server-side** values. Voice workflows use `SARVAM_API_KEY` and `OPENAI_API_KEY`. Local weather uses `OPENWEATHER_API_KEY`. After changing Compose settings, run `docker compose up -d --wait`. The public phone-only demo keeps outbound WhatsApp disabled.

## Develop and verify

1. Install Node.js **22.13 or newer** and run `npm ci` from the repository root.
2. Copy `.env.example` to `.env`. Start a MongoDB replica set on port **27117** using the [local database guide](docs/BACKEND.md#run-mongodb-locally).
3. Run `npm run api:dev` and `npm run web` in separate terminals. Open the Vite address. Vite proxies `/api` to Express on **4100**. The API watcher reloads server and environment changes.
4. For local forecast inference, install the [Python dependencies](forecast/README.md#run-locally) and set `PANKTI_FORECAST_PYTHON` to that environment’s Python executable. Docker includes the CPU runtime.

| What to verify | From the repository root |
| --- | --- |
| Web build and ledger regressions | `npm run build` and `npm test`. Server tests use a local MongoDB replica set. |
| Order interpretation and vendor corrections | `npm run eval:counter` and `npm run eval:vendor-edits` with an OpenAI key. Add WAV fixtures and a Sarvam key for [speech evaluations](docs/VOICE-WORKFLOWS.md#run-qa). |
| Follow-up questions and shop actions | `npm run eval:overview` runs against disposable restaurants with a configured language model. |
| Kitchen sheet in a browser | `npm run build` then `PANKTI_BROWSER_CHANNEL=chrome npm run qa:prep-browser` with Chrome and a test MongoDB replica set. |

One published evaluation checked **63 forecast conversations** against the same dated records the dashboard reads. All 63 matched the expected results in that run. It measures whether the assistant reads the right plan. Forecast error against actual sales is evaluated separately. [Voice evaluation](evals/reports/2026-12-13-forecast-voice.md) · [Forecast backtest](forecast/reports/restored-dish-forecast/README.md)

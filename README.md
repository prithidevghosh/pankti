# Pankti

**Your counter, your voice.** Pankti is a voice-first web workspace for independent restaurants in India. A cashier can say “दो समोसे, नहीं, एक समोसा और एक चाय,” review the corrected order and issue a bill. The same ledger lets the owner answer a question at closing time: how much did we sell, and how much is still due?

[![Watch Pankti’s demo film](docs/media/demo-cover.jpg)](https://www.youtube.com/watch?v=u4FQ8Gmn4iE)

[Watch the demo · 2 min 48 sec](https://www.youtube.com/watch?v=u4FQ8Gmn4iE) · [Open the website](https://pankti.xyz/)

## Try a first bill on the live website

Create an account with sample shop details. In **Menu**, select **Dictate dishes** and say “Tea, twenty rupees.” Review and save the dish. In **Orders**, select **Speak order** and say “Two teas.” Check the ₹40 ticket and select **Create bill**. Allow microphone access when the browser asks.

## Start Pankti with Docker

Install Docker with Compose v2 and start the Docker engine. The first build needs internet access to download images and packages. The website starts without an environment file, API keys or SMS setup.

```sh
git clone https://github.com/prithidevghosh/pankti.git
cd pankti
docker compose up --build --wait
```

| Where you are opening the website | Address |
| --- | --- |
| On the Docker host | [http://localhost:4180](http://localhost:4180) |
| On another computer on the same network | `http://<docker-host-ip>:4180` (use the Docker machine’s LAN address) |

Choose **Create an account**, enter a name, business name and a ten-digit Indian test mobile number, then open **Overview**. To try a saved change without keys, open **Profile**, change the business name, save and reload. You can sign back in with the same number.

Compose publishes the website and API together on port **4180**. MongoDB stays on the internal Docker network. The judging workspace accepts a registered phone number as sign-in, so use sample data on a trusted network. For real restaurant records, configure verified sign-in and HTTPS first. [Authentication setup](docs/CREDENTIALS.md)

| Common task | Command or next step |
| --- | --- |
| Check startup | `docker compose ps` · [API health](http://localhost:4180/api/health) returns `{"status":"ok"}` |
| Inspect a startup error | `docker compose logs --tail=100 app mongo` |
| Use another host port | `PANKTI_PORT=4181 docker compose up --build --wait`, then open port 4181 |
| Stop and keep records | `docker compose down`. The next start reuses the MongoDB volume. |
| Localhost works but another device cannot connect | Check the host IP and allow inbound TCP on the selected port from the judging network. |

## Tomorrow’s Prep

Open **Overview → Plan portions**. The interactive next-service kitchen sheet ranks up to seven regular dine-in dishes and gives a lean, balanced or buffered batch for each. Set ingredient costs, adjust portions, mark service-specific menu changes, save the plan and print it for the kitchen. After service, use **Kitchen log** to record prepared and discarded portions against the saved plan. The Jalgaon example labels these entries as practice.

The built-in example forecasts 2 April 2024 using the restaurant’s records through 1 April. **Historical replay** lets you compare blind prep decisions with recorded sales and see the held-out forecast error. The publication, importer, model and evaluation details are in the [forecast guide](forecast/README.md).

**Refresh prediction** in Tomorrow’s Prep runs the shop’s forecast on demand. It projects tomorrow’s service from dine-in bills issued through the click, including the current Indian business day so far. Each run requests weather for the shop’s service hours and checks the state calendar. The issued quantities for a partly completed day can change on the next refresh. Opening the page reads the saved result. There is no built-in recurring forecast schedule.

For a local Node server, install the [forecast dependencies](forecast/README.md) and set `PANKTI_FORECAST_PYTHON` to the environment’s Python executable in `.env`. Docker Compose includes the CPU runtime and persists downloaded model weights. A Node-only serverless deployment needs a Python-capable forecast worker to support live inference. To publish from the command line, supply the workspace ID and local service date:

```sh
npm run prep:publish -- --restaurant <workspace-id> --as-of YYYY-MM-DD --python /tmp/pankti-forecast-env/bin/python
```

At signup or in **Profile**, use the device location or enter the shop coordinates manually. Pankti looks up the state or union territory from the pin for the owner to confirm. Profile also accepts local opening and closing hours; the full local day is used if these are unspecified. In Orders, confirm **Dine-in** when issuing the bill. Takeaway, delivery and older unclassified bills are excluded from forecasting.

Set `OPENWEATHER_API_KEY` in the server environment for the free OpenWeather 5-day / 3-hour endpoint. Each forecast looks up the saved region's official holiday list and requests weather at the saved coordinates for the next service. Missing weather remains unknown. Earlier services reuse weather captured before those services; historical replays cannot substitute today's weather. The nationwide calendar snapshot covers 2026. The Jalgaon replay uses the Maharashtra 2024 notification. [OpenWeather pricing](https://openweathermap.org/price) · [Official India calendar](https://www.india.gov.in/calendar)

The job reads at most 84 calendar days, matches historic bill lines to current menu IDs, and applies the Indian business-date cutoff. It requires sales on at least 14 of the last 21 dates and a recorded sale in the last three days. When it succeeds, the restaurant sees its dated forecast on the next page load. A failed job preserves its previous snapshot. A restaurant without a published forecast sees the labeled case study. Each restaurant’s plans and outcome logs are stored separately.

The precomputed demo starts without model downloads or provider keys. To repeat browser verification against a test MongoDB replica set, build the web app and run `PANKTI_BROWSER_CHANNEL=chrome npm run qa:prep-browser`. The live-ledger check runs real CPU inference on bills issued through the API with `PANKTI_FORECAST_PYTHON=/tmp/pankti-forecast-env/bin/python PANKTI_BROWSER_CHANNEL=chrome node --test evals/prep-ledger.mjs`.

## A shift with Pankti

| At the restaurant | In the workspace |
| --- | --- |
| A customer changes their order mid-sentence. | **Orders** matches dishes to the menu, keeps cooking instructions and lets the cashier correct the draft by voice or by hand. The bill includes configured GST and the shop’s saved UPI QR. Staff record cash, UPI or a partial payment. |
| A delivery has a dozen items to check. | **Vendors** reads the supplier’s invoice. Speak the quantities actually received and review the mismatches line by line. Purchases, corrections and payments have their own ledger. |
| A dish sells out during lunch. | **Menu** accepts menu photos or dictation, lets staff review duplicates and prices, and marks a dish unavailable for the day. Save spoken shortcuts for regular combinations. |
| The owner wants to settle up. | **Overview** answers questions about sales, bills and vendor dues. Follow up about the same bill or supplier to record a payment. **Bank details** holds the shop’s payment QR. |

## Enable voice and invoice reading

For these optional workflows, copy `.env.example` to `.env` in the project root and fill in the relevant server-side keys. If you already have an environment file, edit it in place.

| Setting | Used for |
| --- | --- |
| `SARVAM_API_KEY` | Speech recognition and supported spoken replies |
| `OPENAI_API_KEY` | Interpreting transcripts, planning shop actions and reading menu or supplier invoice photos |

Run `docker compose up -d --wait` after editing the file. Use **localhost or HTTPS** and grant microphone permission when recording. Browsers restrict microphone capture on plain HTTP LAN addresses. Both providers are needed for the full voice workflow. [Voice workflow details](docs/VOICE-WORKFLOWS.md)

## Develop locally

The React website is in `apps/web`. In development, Vite proxies `/api` to Express on port 4100. In Docker, Express serves the compiled site and API from one origin. MongoDB 8 runs as a replica set for transactional bill and ledger updates. [API and database guide](docs/BACKEND.md)

1. Install Node.js 22.13 or newer and run `npm ci` from the project root.
2. Copy `.env.example` to `.env` for the default phone-only development workspace.
3. Start MongoDB on port **27117** and initialize its replica set using the [local database instructions](docs/BACKEND.md#run-mongodb-locally).
4. Run `npm run api` in one terminal and `npm run web` in another. Open the address printed by Vite.

| Verify a change | Command | Requires |
| --- | --- | --- |
| Build the website | `npm run build` | Node dependencies |
| Run server and ledger tests | `npm test` | Local MongoDB replica set |
| Grade how orders and vendor entries are interpreted | `npm run eval:counter` | OpenAI key |
| Grade spoken vendor corrections | `npm run eval:vendor-edits` | OpenAI key |
| Include speech recognition in the counter evaluation | `npm run eval:counter -- /path/to/recordings` | Both provider keys and WAV fixtures named for the cases in [the evaluation suite](evals/counter.mjs) |

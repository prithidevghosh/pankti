# Staff voice notes on WhatsApp

In **Profile → WhatsApp staff**, the owner adds each worker’s name and Indian WhatsApp number. Workers message the restaurant service on Pankti’s WhatsApp Business number. Each worker number belongs to one shop at a time. Removing access also prevents pending recordings from posting.

| Example voice note | Result |
| --- | --- |
| “Order two regular thalis.” | Creates an unpaid dine-in bill using the shop menu. |
| “Sold two regular thalis for ₹180 in cash.” | Creates a paid bill when the items, quantities, shop prices, tax and stated total agree. |
| “Paid Shree Dairy ₹700.” | Records a supplier payment in Vendors. |
| “Received five kilograms of rice.” | Adds stock in Inventory. Staff can also report usage or a physical count. |

Pankti sends a text receipt for a successful entry. A sale with only an amount stays in **Sales awaiting dish details** in Profile. The worker can reply to their original voice note with the dishes, quantities and payment method. The owner can dismiss the review. Unresolved sales do not contribute to revenue or dish rankings. For another unclear entry, Pankti asks the worker to send a complete voice note.

## Connect a Pankti number

1. In Meta for Developers, open the Pankti app and add WhatsApp. Under WhatsApp API Setup select the intended business phone number and copy its **phone number ID**. Configure a server access token authorized to send messages and download media for that number.
2. Set the server environment variables listed below. Use the Pankti app’s own secret from App Settings and choose a random webhook verification token. Pankti uses the existing Sarvam and OpenAI server credentials for speech and interpretation.
3. Deploy with verified owner sign-in and MongoDB transactions. Under WhatsApp Configuration set the callback to `https://YOUR-PANKTI-HOST/api/whatsapp/webhook`, enter the matching verification token and subscribe to the `messages` field on the intended WhatsApp Business Account. For a local test, expose only this callback through HTTPS. The public phone-only demo cannot run a live team channel.
4. Add a test worker in Profile. From that number, send one clearly itemized request. Check the receipt, the appropriate dashboard and the worker name in Profile. A configured status indicates that server settings are present. An actual receipt verifies provider access.

| Server variable | Value |
| --- | --- |
| WHATSAPP_PHONE_NUMBER_ID | Meta business phone number ID |
| WHATSAPP_ACCESS_TOKEN | Business access token with whatsapp_business_messaging permission |
| WHATSAPP_APP_SECRET | Meta app secret for checking signed inbound events |
| WHATSAPP_VERIFY_TOKEN | Private string matching the callback configuration |
| WHATSAPP_DISPLAY_NUMBER | Optional customer-facing Pankti business number shown in Profile |
| WHATSAPP_API_VERSION | Graph version enabled for this app |

## Delivery and storage

The signed callback stores an authorized voice message in MongoDB before acknowledging it. Local servers poll for work when the channel is configured. Vercel uses the staff-whatsapp queue and a separate worker. The worker downloads the private audio, checks staff membership again and commits the entry and its receipt together. A Meta redelivery or a retry sending the receipt cannot create a second ledger entry. Receipt delivery itself can repeat if Meta accepted a request but its response was lost. Audio is processed in memory. Completed inbox records expire after 30 days, while unresolved sale reviews remain available until closed. Domain records follow their existing retention.

[Meta WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/)

## Nightly inventory review

In **Profile → Restock supplier**, save the supplier's name and +91 WhatsApp number, confirm that the supplier accepts WhatsApp orders and enable the nightly review. Reviews go to the active phone account registered to the restaurant owner. Public phone-only demos cannot enable messaging.

At 10 p.m. IST, or when the owner selects **Inventory → Nightly restock → Check stock now**, Pankti calculates purchase quantities for empty ingredients. It uses recipe quantities and average sales per service day over the previous seven full days. When those are unavailable it uses recorded kitchen usage, a starter batch for linked dishes, recent deliveries, or the existing low-stock threshold. For an ingredient without direct history it can propose the median of at least three other ingredients in the same kitchen, category and unit, labelled provisional. The owner sees the basis for each quantity. Ingredients without enough evidence are listed separately and do not hold up the rest of the order. Only the approved quantities go to the supplier. An updated review invalidates the old buttons.

### Register the restock messages

The [Pankti template definitions](../shared/whatsapp-templates.json) contain the exact English (US) copy, footer and button order shown in Profile. In WhatsApp Manager, open **Message templates → Create template**, choose **Utility** and **English (US)**, and create each definition below. Copy its body and footer verbatim. Both have a document header and fixed text with no body variables.

| Definition | Name to register | Sample to upload | Quick replies, in order |
| --- | --- | --- | --- |
| `owner` | `pankti_stock_review` | [Owner stock review PDF](../apps/web/public/whatsapp/owner-sample.pdf) | Approve order, Decline |
| `vendor` | `pankti_purchase_order` | [Supplier purchase order PDF](../apps/web/public/whatsapp/vendor-sample.pdf) | None |

For Graph API registration, send each definition individually to `/{WABA_ID}/message_templates`. Replace its example header handle with the handle returned by Meta’s resumable upload of that sample PDF. The send API uploads the actual restaurant PDF separately when the job runs. [Meta registration reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/)

Set `WHATSAPP_RESTOCK_OWNER_TEMPLATE=pankti_stock_review` and `WHATSAPP_RESTOCK_VENDOR_TEMPLATE=pankti_purchase_order` once approved. The `staff` definition supplies the actual welcome text sent when a registered worker starts a conversation. This inbound flow uses a regular WhatsApp reply and requires no template submission. Adding someone in Profile grants access without sending a proactive invitation.

Set the two variables to the **approved names**, set WHATSAPP_RESTOCK_TEMPLATE_LANGUAGE to the approved locale (default en_US), and restart or redeploy the configured sender. These business-initiated messages require approved templates even when the recipient has never messaged the sender. Meta determines category, approval, delivery and applicable fees. [Meta template reference](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-hsm)

Restock shares the staff sender and signed webhook. When that individual recipient has sent a message within the service window, the owner receives an interactive PDF with approval buttons and the supplier receives a document after approval. Windows are tracked per sender and recipient from signed inbound messages, with a one-minute expiry margin. Outside the window, Pankti uses the configured approved template. The webhook learns the business account ID from Meta; alternatively configure `WHATSAPP_BUSINESS_ACCOUNT_ID`. With catalog access Pankti matches the configured name against approved translations, respecting an explicit language choice.

In **Inventory → Nightly restock**, **Check stock now** runs the same review immediately for the signed-in restaurant. It works with a configured sender and consenting supplier even if the automatic schedule is off. Reopening an unchanged pending review does not send another PDF. A changed pending review replaces the old approval buttons. A completed order stays closed for that day.

The standalone server checks every minute after 22:00 through midnight IST. Vercel calls GET /api/jobs/nightly-restock at 16:30 UTC with its CRON_SECRET bearer credential (set CRON_SECRET in the deployment). The HTTP job requires the secret in all environments. Keep the signed WhatsApp webhook subscribed to messages, including status notifications. Each restaurant and evening has one report. The registered owner has until the next evening's review to act. A decline creates no order. Approval sends a supplier PDF for the reviewed quantities and leaves stock, bills and vendor balances unchanged until a real delivery is recorded. A changed stock list requires another review. An unconfirmed provider outcome must be checked with the supplier before manual reordering.

### Test the two PDF attachments

From the repository root on the private server, run the command below with the restaurant ID. Choose `owner` for the registered owner's stock review or `vendor` for the consenting supplier saved in Profile. Start with `check` to verify the file and destination. Each explicit `send` sends one sample. The purchase order is marked as a sample and asks the supplier to skip fulfilment.

```sh
node --env-file=.env server/restock-sample-cli.mjs SHOP_ID owner check
node --env-file=.env server/restock-sample-cli.mjs SHOP_ID owner send
node --env-file=.env server/restock-sample-cli.mjs SHOP_ID owner status
```

Use the same commands with `vendor` for the other PDF. Each recipient should message the business number first to open their WhatsApp service window. The sample uses a document message within that window. An accepted response means Meta queued the message. The signed webhook updates the status to delivered, read or failed. Sample receipts expire after seven days. Production nightly approvals use the registered templates described above.

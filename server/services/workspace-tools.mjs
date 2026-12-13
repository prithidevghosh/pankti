// Register the same JSON handlers for the dashboard and the voice assistant.
// Only operations named here are callable. The caller supplies no URL or identity.
export const toolsForShop = {
  profile: [
    'GET /api/workspace',
    'Shop profile, location, service hours, GST, menu and pending bill.',
  ],
  menuAvailability: [
    'GET /api/menu/availability',
    'Live availability switches for every dish/variant on today’s menu. Includes total, availableCount, soldOutCount, available and soldOut lists. Future service exclusions are stored in forecast, not here. For a named dish choose section available or soldOut and match its name.',
  ],
  setMenuAvailability: [
    'PUT /api/menu/availability',
    'Change whether an identified prepared dish and portion is available to order today. Read menuAvailability for the exact dish ID. body {item,available}. A raw ingredient running out belongs in changeStock.',
  ],
  paymentSetup: [
    'local',
    'Actual saved UPI ID and payee. Bank balance, IFSC and account number are unavailable unless a bank integration supplies them.',
  ],
  inventory: [
    'GET /api/inventory',
    'Live kitchen stock, thresholds, version, movements and issues. For a remaining-quantity answer use the item’s localized spokenQuantity, including when suggesting a similar item. Use exact quantity and unit for arithmetic, edits or an explicit request for full precision. Distinct ingredients with similar names require clarification.',
  ],
  history: [
    'local',
    'Search paged historical bills, stock movements or vendor invoices. query {dataset:bills|stock|invoices,search?,from?,to?,offset?}.',
  ],
  vendors: [
    'GET /api/vendors',
    'Vendor balances, purchases, payments, corrections and running ledger. Money fields in this read tool are already formatted in rupees.',
  ],
  invoices: [
    'GET /api/vendor-invoices',
    'Recent supplier bills with line quantities and delivery checks.',
  ],
  sales: [
    'GET /api/analytics',
    'Sales and collection totals, orders and item performance. query {date:YYYY-MM-DD,days:"1"|"7"|"14"|"30"}.',
  ],
  bill: ['GET /api/bills/:id', 'Full receipt, line items and payment history. params {id}.'],
  recipe: [
    'GET /api/menu/:id/recipe',
    'Ingredient quantities, portions and active kitchen batch for a menu item ID. params {id}.',
  ],
  phrases: ['GET /api/phrases', 'Saved order shorthand and the linked menu items.'],
  forecast: [
    'GET /api/prep/forecast',
    'Selected Tomorrow’s Prep sheet for this signed-in outlet. query {date:YYYY-MM-DD, measure}. Default date tomorrow. Choose overview for a general daily kitchen forecast. Choose savings only when the entire request asks for the net money saved on one date; it speaks the amount immediately. Choose savingsDetails for why, breakdowns or multi-part requests. Both compare forecast prep with usual prep. Choose measure demand for quantities expected to SELL (बिकने का अनुमान), cook for quantities to PREPARE or saved portions (बनाने हैं) and future service exclusions (dishes.offMenu), orders for dine-in bill counts, or details for mixed questions and provenance. Use for predicted order counts, dish demand, dated prep advice and why follow-ups. orderCount is dine-in tickets; dishes contain portions. Order and dish estimates come from the published seven-day Chronos-2 run. For what to cook, use plannedPortions and totalPlannedPortions. For best and worst sellers use mostExpected and leastExpected. If orderCount is null, no ticket estimate is available. Use section dishes and match for a particular dish.',
  ],
  dailyUsage: [
    'GET /api/inventory/usage',
    'Ingredient deductions by sale date, other kitchen usage, and bills with incomplete recipe or stock deductions. query {date:YYYY-MM-DD}.',
  ],
  prep: [
    'GET /api/prep/next',
    'Inspect the active prep sheet, its source, saved decisions and lock before editing. For the owner’s own demand or prep advice, use forecast. If the sheet is an example, use prepExample only when asked about the example.',
  ],
  prepExample: [
    'GET /api/prep/example',
    'Inspect dish quantities and rankings from the bundled demo when the user asks specifically about the example. Never use example quantities to answer what the owner should prepare.',
  ],
  weather: ['GET /api/prep/weather', 'Shop weather and regional calendar for tomorrow.'],
  kitchenLogs: ['GET /api/prep/log', 'Saved prep plans and recorded kitchen outcomes.'],
  staff: ['GET /api/staff', 'Team members, WhatsApp status and outstanding sales reviews.'],
  pendingUsage: [
    'GET /api/inventory/orders/pending',
    'Orders with unresolved stock usage. Optional query {before:orderNumber}.',
  ],
  orderUsage: [
    'GET /api/inventory/orders/:number',
    'Preview the exact stock adjustment for a bill number.',
  ],
  invoiceLines: [
    'POST /api/inventory/bill/:id/lines',
    'Read the verified quantities to receive from this vendor bill. params {id}.',
  ],
  receiveInvoiceStock: [
    'local',
    'Receive all checked line items from an existing vendor bill into stock. Read invoices and confirm which bill the owner means. params {id}. Uses actual bill lines, including recorded delivery discrepancies.',
  ],
  changeStock: [
    'POST /api/inventory/entries',
    'Record a receipt, usage or stock count. Read inventory first. body {version,mode:"receive"|"use"|"count",lines:[{name,quantity,unit,threshold?}]}. Count means amount left.',
  ],
  applyUsage: [
    'POST /api/inventory/orders/:number',
    'Apply the reviewed stock difference. params {number}, body {revision} from orderUsage.',
  ],
  savePrep: [
    'PUT /api/prep/next',
    'Edit the current prep sheet only. Read prep first. Its date and version are supplied by the server. body {portions?:{dish:quantity},costs?:{dish:paise},policy?,service?:{event,excluded}}. Existing choices are preserved for omitted dishes.',
  ],
  refreshPrep: [
    'POST /api/prep/refresh',
    'Rerun the live forecast only on an explicit refresh request.',
  ],
  saveOutcome: [
    'PUT /api/prep/log',
    'Save a kitchen outcome using the exact structure from kitchenLogs. body {date,version,prepared:{dish:quantity},discarded:{dish:quantity}} for every planned dish.',
  ],
  saveRecipe: [
    'PUT /api/menu/:id/recipe/batch',
    'Confirm a measured kitchen batch. body {revision,batch:{portions,lines}} using the current recipe draft and only requested edits.',
  ],
  profileSettings: [
    'PUT /api/profile',
    'Update profile, hours or stored shop location. Read current profile first. body {name,businessName,city,gstBps?,serviceHours?,location?}.',
  ],
  setRecipient: [
    'local',
    'Change the UPI recipient. body {address,payee}. Requires owner readback confirmation.',
  ],
  addStaff: [
    'POST /api/staff',
    'Grant WhatsApp access. body {name,phone} with Indian +91 number. Requires owner confirmation.',
  ],
  removeStaff: [
    'DELETE /api/staff/:phone',
    'Remove team access. params {phone}. Requires owner confirmation.',
  ],
  dismissReview: [
    'POST /api/staff/reviews/:id/dismiss',
    'Dismiss an identified staff sales review. params {id}.',
  ],
};

export function dashboardBridge(app) {
  const handlers = new Map();
  const api = {};
  for (const method of ['get', 'post', 'put', 'delete']) {
    api[method] = (path, ...middleware) => {
      if (middleware.length === 1) handlers.set(method.toUpperCase() + ' ' + path, middleware[0]);
      return app[method](path, ...middleware);
    };
  }
  return {
    api,
    async invoke(key, req) {
      const handler = handlers.get(key);
      if (!handler) throw Error('Dashboard operation unavailable');
      let result;
      const res = {
        json(data) {
          result = data;
        },
        status() {
          return res;
        },
      };
      await handler(req, res);
      return result;
    },
  };
}

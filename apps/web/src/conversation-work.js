const groups = [
  ['Reading the forecast','forecast', ['forecast','prep','prepExample','refreshPrep','savePrep','saveOutcome','kitchenLogs']],
  ['Checking the menu','menu', ['menuAvailability','setMenuAvailability','menuAdd','menuEdit']],
  ['Checking kitchen stock','stock', ['inventory','changeStock','dailyUsage','pendingUsage','orderUsage','receiveInvoiceStock','applyUsage','inventoryCount','stockQuantity']],
  ['Checking the recipe','menu',['recipe','saveRecipe']],
  ['Checking vendors','vendors',['vendors','vendor','vendorPurchases','vendorPaid','vendorDue','vendorBalances','vendorMismatches']],
  ['Checking the invoice','vendors',['invoices','invoiceLines','invoiceCheck']],
  ['Checking the weather','weather',['weather']],
  ['Reading the sales book','sales',['sales','bill','billedSales','collections','unpaidCount','billCount','partialCount','paidCount','paidValue','outstanding','topDish','unitsSold','orders','cashOrders','upiOrders','peakSalesDay','peakCollectionDay','largestReceipt','billBalance','billPayment','order']],
  ['Checking payment details','sales',['paymentSetup','setRecipient','upi','payee']],
  ['Reading shop history','sales',['history']],
  ['Checking order shortcuts','menu',['phrases','phraseSave','phraseDelete']],
  ['Checking your team','team',['staff','addStaff','removeStaff','dismissReview']],
  ['Checking shop details','shop',['profile','profileSettings','businessName','ownerName','city','phone','gst','profileEdit']],
];
export const conversationWork = new Map(groups.flatMap(([label,icon,ops])=>ops.map(op=>[op,{label,icon}])));

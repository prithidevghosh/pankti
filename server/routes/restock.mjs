import { z } from 'zod';
import { indiaPhone } from '../phone-auth.mjs';
import { httpError } from '../errors.mjs';

export function registerRestock(app, service, requireRestaurant, publicDemo) {
  const path = '/api/inventory/restock';
  app.get(path, async (req, res) => {
    const id = requireRestaurant(req).id;
    if (publicDemo)
      return res.json({
        publicDemo: true,
        connected: false,
        enabled: false,
        vendor: { name: '', phone: '' },
        last: null,
      });
    res.json(await service.settings(id));
  });
  app.put('/api/profile/restock', async (req, res) => {
    if (publicDemo)
      throw httpError(403, 'Supplier messaging requires a private workspace or verified sign-in.');
    const settings = z
      .object({
        enabled: z.boolean(),
        vendor: z.object({
          name: z.string().trim().min(1).max(96),
          phone: z.string().regex(indiaPhone),
        }),
        vendorConsent: z.boolean(),
      })
      .parse(req.body);
    if (settings.enabled && !settings.vendorConsent)
      throw httpError(422, 'Confirm the supplier accepts WhatsApp orders.');
    const id = requireRestaurant(req).id;
    await service.configure(id, settings);
    res.json(await service.settings(id));
  });
  app.post(path + '/check', async (req, res) => {
    if (publicDemo)
      throw httpError(403, 'Supplier messaging requires a private workspace or verified sign-in.');
    const id = requireRestaurant(req).id;
    await service.checkNow(id);
    res.json(await service.settings(id));
  });
  app.post(path + '/retry', async (req, res) => {
    if (publicDemo)
      throw httpError(403, 'Supplier messaging requires a private workspace or verified sign-in.');
    const id = requireRestaurant(req).id;
    await service.retry(id);
    res.json(await service.settings(id));
  });
}

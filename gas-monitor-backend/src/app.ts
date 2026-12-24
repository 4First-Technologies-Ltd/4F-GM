import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';

import authRoutes from './routes/auth';
import vendorRoutes from './routes/vendor';
import vendorBranchesRoutes from './routes/vendorBranches';
import vendorBillingRoutes from './routes/vendorBilling';
import listingAlertsRoutes from './routes/listingAlerts';
import servicesRoutes from './routes/services';
import vendorServicesRoutes from './routes/vendorServices';
import vendorTeamRoutes, { accessRouter as vendorAccessRoutes } from './routes/vendorTeam';
import vendorSupportRoutes from './routes/vendorSupport';
import bankAccountRoutes from './routes/bankAccount';
import staffRoutes from './routes/staff';
import staffInviteRoutes from './routes/staffInvite';
import companyRoutes from './routes/company';
import riderRoutes from './routes/rider';
import ordersRoutes from './routes/orders';
import cylindersRoutes from './routes/cylinders';
import addressesRoutes from './routes/addresses';
import analyticsRoutes from './routes/analytics';
import contactRoutes from './routes/contact';
import deviceRoutes from './routes/device';
import devicesRoutes from './routes/devices';
import internalMqttRoutes from './routes/internalMqtt';
import marketplaceRoutes from './routes/marketplace';
import savedRoutes from './routes/saved';
import deliveryRoutes from './routes/delivery';
import geocodeRoutes from './routes/geocode';
import deliveryNegotiationRoutes from './routes/deliveryNegotiation';
import { paystackWebhookHandler } from './routes/ordersWebhook';
import { payfonteWebhookHandler } from './routes/payfonteWebhook';
import { sentryWebhookHandler } from './routes/internalSentryWebhook';
import { Sentry } from './lib/sentry';
import { contactLimiter, guestOrderLimiter } from './lib/security';

import adminAuthRoutes from './routes/admin/auth';
import adminAdminUsersRoutes from './routes/admin/adminUsers';
import adminBriefingRoutes from './routes/admin/briefing';
import adminLogsRoutes from './routes/admin/logs';
import adminWaitlistRoutes from './routes/admin/waitlist';
import adminUsageRoutes from './routes/admin/usage';
import eventsRoutes from './routes/events';
import { recordHttpError } from './lib/serverLog';
import adminAnalyticsRoutes from './routes/admin/analytics';
import adminAuditRoutes from './routes/admin/audit';
import adminCrmRoutes from './routes/admin/crm';
import adminCustomersRoutes from './routes/admin/customers';
import adminMarketingRoutes from './routes/admin/marketing';
import adminAutomationRoutes from './routes/admin/automations';
import marketingPublicRoutes from './routes/marketing';
import newsletterRoutes from './routes/newsletter';
import appVersionRoutes from './routes/appVersion';
import toursRoutes from './routes/tours';
import adminToursRoutes from './routes/admin/tours';
import helpRoutes from './routes/help';
import adminHelpRoutes from './routes/admin/help';
import adminListingsRoutes from './routes/admin/listings';
import adminOrdersRoutes from './routes/admin/orders';
import adminDispatchRoutes from './routes/admin/dispatch';
import adminRidersRoutes from './routes/admin/riders';
import adminCompaniesRoutes from './routes/admin/companies';
import adminSettingsRoutes from './routes/admin/settings';
import adminSubscriptionsRoutes from './routes/admin/subscriptions';
import adminServicesRoutes from './routes/admin/services';
import adminMerchandisingRoutes from './routes/admin/merchandising';
import adminPayoutsRoutes from './routes/admin/payouts';
import adminRiderPayoutsRoutes from './routes/admin/riderPayouts';
import adminSupportRoutes from './routes/admin/support';
import adminStatsRoutes from './routes/admin/stats';
import adminUsersRoutes from './routes/admin/users';
import adminVendorsRoutes from './routes/admin/vendors';
import adminBroadcastsRoutes from './routes/admin/broadcasts';
import adminDeliveryPricingRoutes from './routes/admin/deliveryPricing';
import adminGrowthRoutes from './routes/admin/growth';
import adminLeadsRoutes from './routes/admin/leads';
import outreachRoutes from './routes/outreach';
import notificationsRoutes from './routes/notifications';
import testersRoutes from './routes/testers';
import adminBugsRoutes from './routes/admin/bugs';
import adminDataIntelRoutes from './routes/admin/dataIntel';
import adminSafetyRoutes from './routes/admin/safety';
import adminCylindersRoutes from './routes/admin/cylinders';
import adminDeviceRecordsRoutes from './routes/admin/deviceRecords';
import adminMarketRoutes from './routes/admin/market';
import adminForecastsRoutes from './routes/admin/forecasts';
import safetyRoutes from './routes/safety';
import adminBranchStaffRoutes from './routes/admin/branchStaff';
import adminSmoisRoutes from './routes/admin/smois';
import adminSmoisInsightsRoutes from './routes/admin/smoisInsights';
import adminSmoisCommunityRoutes from './routes/admin/smoisCommunity';
import adminSmoisAiRoutes from './routes/admin/smoisAi';
import adminUserActivityRoutes from './routes/admin/userActivity';
import adminSignInErrorsRoutes from './routes/admin/signInErrors';
import { userActivityMiddleware } from './lib/userActivity';

const corsOrigins = (process.env.CORS_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export function createApp() {
  const app = express();

  // Behind Render's proxy: without this every client shares the proxy's IP,
  // which breaks per-IP rate limits and records the wrong IP in the audit log.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.use(helmet());

  // Credentialed CORS must never reflect arbitrary origins in production.
  if (process.env.NODE_ENV === 'production' && corsOrigins.length === 0) {
    throw new Error('CORS_ORIGINS must be set in production');
  }
  app.use(
    cors({
      origin: corsOrigins.length > 0 ? corsOrigins : true,
      credentials: true
    })
  );
  app.use(cookieParser());

  // Paystack webhook needs the raw request body for HMAC verification —
  // must be registered before the global express.json() body parser.
  app.post('/api/orders/webhook', express.raw({ type: 'application/json' }), paystackWebhookHandler);
  app.post('/api/orders/webhook/payfonte', express.raw({ type: 'application/json' }), payfonteWebhookHandler);

  // Sentry's issue-alert webhook — same raw-body-for-signature-verification need as above.
  app.post('/api/internal/sentry-webhook', express.raw({ type: 'application/json' }), sentryWebhookHandler);

  app.use(express.json());

  app.get('/health', (_req, res) => res.json({ ok: true }));

  // Records who did what (customers, vendors, managers, riders, companies) after a
  // request succeeds. Must come before the routes it watches; see lib/userActivity.ts.
  app.use(userActivityMiddleware);

  // Consumer / vendor API — paths unchanged from gas-monitor-web so the
  // mobile app only needs to repoint API_BASE_URL.
  app.use('/api/contact', contactLimiter);
  app.use('/api/orders/guest', guestOrderLimiter);
  app.use('/api/auth', authRoutes);
  app.use('/api/vendor/branches', vendorBranchesRoutes);
  app.use('/api/vendor/team', vendorTeamRoutes);
  app.use('/api/vendor/access', vendorAccessRoutes);
  app.use('/api/vendor/support', vendorSupportRoutes);
  app.use('/api/vendor/billing', vendorBillingRoutes);
  app.use('/api/alerts', listingAlertsRoutes);
  app.use('/api/safety', safetyRoutes);
  app.use('/api/services', servicesRoutes);
  app.use('/api/vendor/services', vendorServicesRoutes);
  app.use('/api/vendor', vendorRoutes);
  // Public: an invited manager sets up their account here. Must precede the gated /api/staff.
  app.use('/api/staff/invite', staffInviteRoutes);
  app.use('/api/staff', staffRoutes);
  app.use('/api/company', companyRoutes);
  app.use('/api/rider', riderRoutes);
  app.use('/api/bank', bankAccountRoutes);
  app.use('/api/orders', ordersRoutes);
  // Open bidding, customer side: /api/orders/:id/negotiation, /fare, /offers/*, /topups.
  app.use('/api/orders', deliveryNegotiationRoutes);
  app.use('/api/cylinders', cylindersRoutes);
  app.use('/api/addresses', addressesRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/contact', contactRoutes);
  app.use('/api/events', eventsRoutes);
  app.use('/api/marketing', marketingPublicRoutes);
  app.use('/api/outreach', outreachRoutes);
  app.use('/api/newsletter', newsletterRoutes);
  // Mobile version gate: public, no token needed.
  app.use('/api/app-version', appVersionRoutes);
  app.use('/api/tours', toursRoutes);
  app.use('/api/help', helpRoutes);
  // A signed-in user's inbox and push token.
  app.use('/api/notifications', notificationsRoutes);
  // Beta-tester bug tracker: invited testers sign in with an emailed code.
  app.use('/api/testers', testersRoutes);
  app.use('/api/device', deviceRoutes);
  app.use('/api/devices', devicesRoutes);
  // Called by the MQTT broker over the internal network only; off unless MQTT_AUTH_TOKEN is set.
  app.use('/internal/mqtt', internalMqttRoutes);
  app.use('/api/marketplace', marketplaceRoutes);
  // A signed-in user's saved marketplace listings.
  app.use('/api/saved', savedRoutes);
  app.use('/api/delivery', deliveryRoutes);
  app.use('/api/geocode', geocodeRoutes);

  // Admin API — namespaced under /api/admin to avoid colliding with the
  // consumer routes above (e.g. GET /api/orders vs admin's "all orders" list).
  app.use('/api/admin/auth', adminAuthRoutes);
  app.use('/api/admin/admin-users', adminAdminUsersRoutes);
  app.use('/api/admin/analytics', adminAnalyticsRoutes);
  app.use('/api/admin/audit/users', adminUserActivityRoutes);
  app.use('/api/admin/audit', adminAuditRoutes);
  app.use('/api/admin/sign-in-errors', adminSignInErrorsRoutes);
  app.use('/api/admin/briefing', adminBriefingRoutes);
  app.use('/api/admin/logs', adminLogsRoutes);
  app.use('/api/admin/waitlist', adminWaitlistRoutes);
  app.use('/api/admin/usage', adminUsageRoutes);
  app.use('/api/admin/crm', adminCrmRoutes);
  app.use('/api/admin/customers', adminCustomersRoutes);
  app.use('/api/admin/marketing/automations', adminAutomationRoutes);
  app.use('/api/admin/marketing', adminMarketingRoutes);
  app.use('/api/admin/listings', adminListingsRoutes);
  app.use('/api/admin/orders', adminOrdersRoutes);
  app.use('/api/admin/dispatch', adminDispatchRoutes);
  app.use('/api/admin/payouts', adminPayoutsRoutes);
  app.use('/api/admin/rider-payouts', adminRiderPayoutsRoutes);
  app.use('/api/admin/riders', adminRidersRoutes);
  app.use('/api/admin/companies', adminCompaniesRoutes);
  app.use('/api/admin/support', adminSupportRoutes);
  app.use('/api/admin/settings', adminSettingsRoutes);
  app.use('/api/admin/subscriptions', adminSubscriptionsRoutes);
  app.use('/api/admin/services', adminServicesRoutes);
  app.use('/api/admin/merchandising', adminMerchandisingRoutes);
  app.use('/api/admin/tours', adminToursRoutes);
  app.use('/api/admin/help', adminHelpRoutes);
  app.use('/api/admin/stats', adminStatsRoutes);
  app.use('/api/admin/users', adminUsersRoutes);
  app.use('/api/admin/vendors', adminVendorsRoutes);
  app.use('/api/admin/broadcasts', adminBroadcastsRoutes);
  app.use('/api/admin/delivery-pricing', adminDeliveryPricingRoutes);
  app.use('/api/admin/growth', adminGrowthRoutes);
  app.use('/api/admin/leads', adminLeadsRoutes);
  app.use('/api/admin/branch-staff', adminBranchStaffRoutes);
  app.use('/api/admin/bugs', adminBugsRoutes);
  app.use('/api/admin/data', adminDataIntelRoutes);
  app.use('/api/admin/safety', adminSafetyRoutes);
  app.use('/api/admin/cylinders', adminCylindersRoutes);
  app.use('/api/admin/device-records', adminDeviceRecordsRoutes);
  app.use('/api/admin/market', adminMarketRoutes);
  app.use('/api/admin/forecasts', adminForecastsRoutes);
  app.use('/api/admin/smois', adminSmoisRoutes);
  app.use('/api/admin/smois', adminSmoisInsightsRoutes);
  app.use('/api/admin/smois', adminSmoisCommunityRoutes);
  app.use('/api/admin/smois', adminSmoisAiRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    recordHttpError(err, req, 500);
    console.error(err);
    Sentry.captureException(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

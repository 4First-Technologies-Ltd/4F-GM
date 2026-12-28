import 'dotenv/config';
import { initSentry, Sentry } from './lib/sentry';
import { installServerLogCapture, pruneServerLogs } from './lib/serverLog';

initSentry();
installServerLogCapture();

import { createApp } from './app';
import { resumeCampaigns } from './lib/marketing';
import { startRetentionScheduler } from './lib/retention';
import { startVendorEscalation } from './lib/vendorEscalation';
import { startOrderAlerts } from './lib/orderAlerts';
import { startTicketSlaAlerts } from './lib/ticketSla';
import { startOpsBriefingScheduler } from './lib/opsBriefing';
import { startOrderReconciler } from './lib/orderPayment';
import { startDispatchWatcher } from './lib/dispatchWatcher';
import { startNegotiationWatcher } from './lib/deliveryNegotiation';
import { startSubscriptionBilling } from './lib/subscriptions';
import { startListingAlerts } from './lib/listingAlerts';
import { startServicePayments } from './lib/services';
import { startAutomations } from './lib/automations';
import { startDataCollector } from './lib/dataCollector';
import { startForecasts } from './lib/forecasts';
import { startPayoutReconciler } from './lib/payoutReconcile';

process.on('uncaughtException', (err) => {
  console.error('uncaught exception', err);
  Sentry.captureException(err);
});

process.on('unhandledRejection', (reason) => {
  console.error('unhandled rejection', reason);
  Sentry.captureException(reason);
});

const PORT = Number(process.env.PORT ?? 3000);

const app = createApp();

app.listen(PORT, () => {
  console.log(`gas-monitor-backend listening on port ${PORT}`);
  // A deploy mid-send must not strand a campaign.
  const prune = () => pruneServerLogs().catch(() => undefined);
  void prune();
  setInterval(prune, 6 * 60 * 60 * 1000).unref();
  startOpsBriefingScheduler();
  startOrderReconciler();
  startDispatchWatcher();
  startNegotiationWatcher();
  startRetentionScheduler();
  startVendorEscalation();
  startOrderAlerts();
  startTicketSlaAlerts();
  startSubscriptionBilling();
  startListingAlerts();
  startServicePayments();
  startAutomations();
  startDataCollector();
  startForecasts();
  startPayoutReconciler();
  resumeCampaigns().catch((err) => console.error('[marketing] resume failed', err));
});

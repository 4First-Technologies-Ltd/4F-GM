-- Vendor escalation (reminder → urgent → auto-cancel), per-order ops alerts and the
-- support first-response alert (ported from GoBuyMe's escalation/orderAlert/ticketSla jobs).
ALTER TABLE "orders" ADD COLUMN "vendorRemindedAt" TIMESTAMP(3);
ALTER TABLE "orders" ADD COLUMN "vendorUrgedAt" TIMESTAMP(3);

ALTER TABLE "platform_settings" ADD COLUMN "vendorReminderAfterMin" INTEGER NOT NULL DEFAULT 5;
ALTER TABLE "platform_settings" ADD COLUMN "vendorUrgentAfterMin" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "platform_settings" ADD COLUMN "vendorAutoCancelAfterMin" INTEGER NOT NULL DEFAULT 30;

ALTER TABLE "tickets" ADD COLUMN "slaAlertedAt" TIMESTAMP(3);

CREATE TABLE "order_alerts" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_alerts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "order_alerts_orderId_kind_key" ON "order_alerts"("orderId", "kind");
ALTER TABLE "order_alerts" ADD CONSTRAINT "order_alerts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

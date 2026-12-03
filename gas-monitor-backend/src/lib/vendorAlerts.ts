import { sendSms } from './sms';
import { sendWhatsappTemplate } from './whatsapp';
import { nigerianMobile } from './phone';

/**
 * The urgent "order still waiting" alert outside the app: WhatsApp first (cheaper),
 * SMS when WhatsApp is not configured or fails. The branch phone is tried first, then
 * the business phone; each number gets one message. Both channels are off until their
 * env vars are set (lib/sms.ts, lib/whatsapp.ts), so this does nothing by default.
 * Only the business name and order reference are sent: never customer details.
 */
export async function alertVendorUrgently(input: {
  phones: (string | null | undefined)[];
  businessName: string;
  orderRef: string;
  minutesWaiting: number;
}): Promise<{ whatsapp: number; sms: number }> {
  const numbers = [...new Set(input.phones.map(nigerianMobile).filter((n): n is string => !!n))];
  const out = { whatsapp: 0, sms: 0 };
  for (const n of numbers) {
    if (await sendWhatsappTemplate(n, 'urgent_order_alert', [input.businessName, input.orderRef, String(input.minutesWaiting)])) {
      out.whatsapp++;
      continue;
    }
    const text = `4FG: order ${input.orderRef} for ${input.businessName} has waited ${input.minutesWaiting} min for you to accept it. Open the 4FG app to accept or reject.`;
    if (await sendSms(n, text)) out.sms++;
  }
  return out;
}

import { maskPhone, nigerianMobile } from './phone';

/**
 * WhatsApp Business Cloud API (Meta), as in GoBuyMe. A business-initiated message
 * outside a 24-hour conversation must use an approved template: create
 * `urgent_order_alert` (body: "{{1}}: order {{2}} has been waiting {{3}} minutes for you
 * to accept it. Open the 4FG app to accept or reject it.") in Meta Business Manager.
 * Off unless WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID are set. Never throws.
 */
export const whatsappConfigured = () => !!(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

export async function sendWhatsappTemplate(to: string, template: string, params: string[]): Promise<boolean> {
  const number = nigerianMobile(to);
  if (!number || !whatsappConfigured()) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/v20.0/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}` },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: number,
        type: 'template',
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en' },
          components: params.length ? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text })) }] : undefined
        }
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      console.warn('[whatsapp] refused', { to: maskPhone(number), template, status: res.status, message: body.error?.message });
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[whatsapp] send failed', { to: maskPhone(number), template, err: (err as Error).message });
    return false;
  }
}

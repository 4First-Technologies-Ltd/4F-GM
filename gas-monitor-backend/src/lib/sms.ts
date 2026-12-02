import { maskPhone, nigerianMobile } from './phone';

/**
 * SMS through Termii (GoBuyMe's sms.service). Off unless TERMII_API_KEY and
 * TERMII_SENDER_ID are set. Never throws; resolves whether Termii accepted it.
 *
 * Route: 'generic' is cheaper but is not delivered to numbers on the NCC
 * Do-Not-Disturb list; 'dnd' is the transactional route (needs DND enabled on the
 * Termii account) and is what codes and urgent order alerts should use.
 */
const TERMII_BASE = process.env.TERMII_BASE_URL ?? 'https://api.ng.termii.com/api';

export const smsConfigured = () => !!(process.env.TERMII_API_KEY && process.env.TERMII_SENDER_ID);

export async function sendSms(to: string, body: string, channel: 'generic' | 'dnd' = 'dnd'): Promise<boolean> {
  const number = nigerianMobile(to);
  if (!number || !smsConfigured()) return false;
  try {
    const res = await fetch(`${TERMII_BASE}/sms/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: number,
        from: process.env.TERMII_SENDER_ID,
        sms: body,
        type: 'plain',
        channel,
        api_key: process.env.TERMII_API_KEY
      }),
      signal: AbortSignal.timeout(10_000)
    });
    const data = (await res.json().catch(() => ({}))) as { code?: string; message?: string };
    if (!res.ok || (data.code && data.code !== 'ok')) {
      // Termii's reason (no units, bad sender id…) is in the body; the number is masked.
      console.warn('[sms] Termii refused', { to: maskPhone(number), status: res.status, message: data.message });
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[sms] send failed', { to: maskPhone(number), err: (err as Error).message });
    return false;
  }
}

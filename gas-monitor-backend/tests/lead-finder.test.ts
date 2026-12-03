import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/prisma', () => ({ prisma: {} }));

const { extractContacts, scoreProspect, matchVendor, buildDrafts, cleanPhone, cityFromQuery } = await import('../src/lib/prospecting/rules');
const { isPrivateAddress, assertPublic } = await import('../src/lib/prospecting/enrich');
const { fromGoogle } = await import('../src/lib/prospecting/places');
const { skipReason, smsPages, composeSms, messageProblem, suppressionKey, personalise } = await import('../src/lib/leadBroadcast');

const NOW = new Date('2026-12-02T12:00:00Z');

describe('lead finder rules', () => {
  it('reads emails, phones, WhatsApp, socials and a contact page from HTML', () => {
    const html = `<a href="mailto:sales@brightgas.ng">Email</a> Call 0803 123 4567 or
      <a href="https://wa.me/2348031234567">WhatsApp</a> <a href="https://instagram.com/brightgas">IG</a>
      <a href="/contact-us">Contact</a> We deliver LPG refills to your doorstep. <img src="logo@2x.png"> info@example.com`;
    const c = extractContacts(html, 'https://brightgas.ng/');
    expect(c.emails).toEqual(['sales@brightgas.ng']);
    expect(c.phones).toContain('+234 803 123 4567');
    expect(c.whatsapp).toBe('+234 803 123 4567');
    expect(c.instagram).toBe('https://instagram.com/brightgas');
    expect(c.contactPage).toBe('https://brightgas.ng/contact-us');
    expect(c.mentionsDelivery).toBe(true);
    expect(c.mentionsLpg).toBe(true);
  });

  it('scores gas businesses with contacts highest, closed ones zero, nothing guessed', () => {
    const base = { name: 'Bright LPG Plant', types: [], city: 'Ikeja', rating: 4.5, reviewCount: 40, phone: '+234 803 123 4567', emails: ['a@b.ng'], whatsapp: null, website: 'https://x.ng', businessStatus: 'OPERATIONAL', mentionsDelivery: true, mentionsLpg: false };
    expect(scoreProspect(base, { city: 'Ikeja' }).score).toBe(100);
    expect(scoreProspect({ ...base, businessStatus: 'CLOSED_PERMANENTLY' }, { city: null }).score).toBe(0);
    const bare = scoreProspect({ ...base, name: 'Shop', rating: null, reviewCount: null, phone: null, emails: [], website: null, mentionsDelivery: false }, { city: null });
    expect(bare.score).toBe(0);
  });

  it('sets aside businesses already on 4FG by phone or name', () => {
    const vendors = [{ id: 'v1', businessName: 'Bright Gas Ltd', city: 'Ikeja', phone: '08031234567' }];
    expect(matchVendor({ name: 'Other', city: null, phone: '+234 803 123 4567' }, vendors)).toBe('v1');
    expect(matchVendor({ name: 'Bright Gas Nigeria Limited', city: 'Ikeja', phone: null }, vendors)).toBe('v1');
    expect(matchVendor({ name: 'Bright', city: 'Abuja', phone: null }, vendors)).toBeNull();
  });

  it('drafts say where we found them and how to decline', () => {
    const d = buildDrafts({ name: 'Bright', city: 'Ikeja' }, 'Ada');
    expect(d.whatsapp).toContain('Google Maps');
    expect(d.whatsapp).toContain('STOP');
    expect(d.email).toContain('no thanks');
  });

  it('small helpers', () => {
    expect(cleanPhone('0803-123-4567')).toBe('+234 803 123 4567');
    expect(cleanPhone('12345')).toBeNull();
    expect(cityFromQuery('gas plants in Ikeja')).toBe('Ikeja');
    expect(fromGoogle({ id: 'p1' }).name).toBe('Unnamed business');
  });
});

describe('website reading is limited to the public internet', () => {
  it('flags private, loopback and metadata addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
  });

  it('refuses odd schemes, ports, credentials and local hosts', async () => {
    for (const u of ['file:///etc/passwd', 'http://localhost/', 'http://127.0.0.1/', 'http://a:b@x.ng/', 'http://x.ng:8080/', 'http://intranet/']) {
      await expect(assertPublic(new URL(u))).rejects.toThrow();
    }
  });
});

describe('lead broadcasts', () => {
  const lead = { stage: 'NEW', phone: '0803 123 4567', email: 'a@b.ng', optedOutAt: null, lastOutreachAt: null, convertedUserId: null } as const;
  const ctx = { suppressed: new Set<string>(), now: NOW, capHours: 168 };

  it('skips opted-out, won/lost, recently messaged, suppressed and unreachable leads', () => {
    expect(skipReason(lead, 'SMS', ctx)).toBeNull();
    expect(skipReason({ ...lead, optedOutAt: NOW }, 'SMS', ctx)).toBe('Opted out');
    expect(skipReason({ ...lead, stage: 'WON' }, 'EMAIL', ctx)).toBe('Won or lost');
    expect(skipReason({ ...lead, lastOutreachAt: new Date(NOW.getTime() - 3_600_000) }, 'SMS', ctx)).toBe('Messaged recently');
    expect(skipReason({ ...lead, phone: '01 234 5678' }, 'SMS', ctx)).toBe('No mobile number');
    expect(skipReason(lead, 'SMS', { ...ctx, suppressed: new Set([suppressionKey('SMS', '+2348031234567')]) })).toBe('Opted out');
    expect(skipReason(lead, 'EMAIL', { ...ctx, suppressed: new Set(['EMAIL:a@b.ng']) })).toBe('Opted out');
  });

  it('every SMS carries the stop link and stays within two pages', () => {
    const text = composeSms('Hi {name}, sell gas on 4FG.', { name: 'Bright Gas', contactName: null }, 'abc123XYZ0');
    expect(text).toContain('Hi Bright Gas');
    expect(text).toContain('/api/outreach/stop/abc123XYZ0');
    expect(smsPages('a'.repeat(160))).toBe(1);
    expect(smsPages('a'.repeat(161))).toBe(2);
    expect(messageProblem('SMS', 'x'.repeat(239))).toBeNull();
    expect(messageProblem('SMS', 'x'.repeat(300))).toMatch(/under 240/);
    expect(messageProblem('SMS', '€'.repeat(200))).toMatch(/pages/);
    expect(messageProblem('EMAIL', 'Hello', '')).toMatch(/subject/);
    expect(personalise('{contact} at {name}', { name: 'B', contactName: 'Ada' })).toBe('Ada at B');
  });
});

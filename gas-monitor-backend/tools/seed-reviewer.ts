/**
 * Create (or refresh) the app-store reviewer accounts and their demo store.
 *
 *   npm run reviewer:seed                 # dry run: shows the database and what it would do
 *   npm run reviewer:seed -- --confirm    # writes, and prints the passwords ONCE
 *
 * Accounts (emails come from REVIEWER_EMAILS, in this order, or the defaults below):
 *   1. customer   reviewer@4fgmonitor.com       a consumer with a saved address
 *   2. vendor     reviewer-vendor@4fgmonitor.com an APPROVED vendor "4FG Demo Gas (App Review)"
 *                                                with a main branch and two in-stock listings
 *   3. rider      reviewer-rider@4fgmonitor.com  an APPROVED rider
 *
 * Every account is email-verified, has accepted the current Terms and Privacy Policy and is
 * marked 18+, so a reviewer signs straight in. Running it again resets the passwords and puts
 * the demo listings back in stock; it never touches any other account.
 *
 * Then set REVIEWER_EMAILS on the server to the same three emails (lower case). That hides the
 * demo store from real customers and its jobs from real riders (src/lib/reviewAccess.ts), and
 * paste the review notes from docs/APP_STORE_REVIEW.md into App Store Connect / Play Console.
 *
 * The demo listing is priced at ₦100/kg so a reviewer who goes through checkout pays a few
 * naira. Refund any reviewer payment by hand from the Paystack dashboard.
 */
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { LEGAL_VERSION } from '../src/lib/legal';

const DEFAULT_EMAILS = ['reviewer@4fgmonitor.com', 'reviewer-vendor@4fgmonitor.com', 'reviewer-rider@4fgmonitor.com'];
const DEMO_STORE = '4FG Demo Gas (App Review)';
const DEMO_RC = 'RC0000001';

const confirm = process.argv.includes('--confirm');
const emails = (process.env.REVIEWER_EMAILS ?? '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const [customerEmail, vendorEmail, riderEmail] = emails.length >= 3 ? emails : DEFAULT_EMAILS;

const password = () => `4fg-${randomBytes(6).toString('base64url')}`;

async function main() {
  const db = process.env.DATABASE_URL?.replace(/\/\/[^@]*@/, '//***@') ?? '(DATABASE_URL not set)';
  console.log(`Database: ${db}`);
  console.log(`Customer: ${customerEmail}\nVendor:   ${vendorEmail}\nRider:    ${riderEmail}`);
  if (!confirm) {
    console.log('\nDry run. Nothing was written. Add --confirm to create or refresh these accounts.');
    return;
  }

  const prisma = new PrismaClient();
  const now = new Date();
  const creds: { role: string; email: string; password: string }[] = [];

  async function account(email: string, name: string, role: 'CONSUMER' | 'VENDOR' | 'RIDER') {
    const pass = password();
    const hash = await bcrypt.hash(pass, 10);
    const user = await prisma.user.upsert({
      where: { email },
      create: { email, name, role, password: hash, passwordSet: true, emailVerified: true, ageConfirmedAt: now },
      update: { name, password: hash, passwordSet: true, emailVerified: true, isSuspended: false, suspendedReason: null, suspendedAt: null }
    });
    await prisma.legalAcceptance.createMany({
      data: (['TERMS', 'PRIVACY'] as const).map((document) => ({ userId: user.id, document, version: LEGAL_VERSION })),
      skipDuplicates: true
    });
    creds.push({ role, email, password: pass });
    return user;
  }

  const customer = await account(customerEmail, 'App Reviewer', 'CONSUMER');
  if ((await prisma.address.count({ where: { userId: customer.id } })) === 0) {
    await prisma.address.create({
      data: { userId: customer.id, label: 'Home', fullAddress: '12 Admiralty Way, Lekki Phase 1, Lagos', isDefault: true }
    });
  }

  const vendorUser = await account(vendorEmail, 'Demo Vendor', 'VENDOR');
  const vendor = await prisma.vendorProfile.upsert({
    where: { userId: vendorUser.id },
    create: {
      userId: vendorUser.id,
      businessName: DEMO_STORE,
      businessAddress: '1 Demo Street, Victoria Island, Lagos',
      state: 'Lagos',
      city: 'Victoria Island',
      phone: '08000000000',
      lat: 6.4281,
      lng: 3.4219,
      bio: 'A demo store for app review. Only the reviewer accounts can see it.',
      rcNumber: DEMO_RC,
      status: 'APPROVED'
    },
    update: { businessName: DEMO_STORE, status: 'APPROVED' }
  });
  let branch = await prisma.branch.findFirst({ where: { vendorId: vendor.id, isMain: true } });
  branch ??= await prisma.branch.create({
    data: {
      vendorId: vendor.id,
      name: 'Main branch',
      isMain: true,
      address: '1 Demo Street, Victoria Island',
      state: 'Lagos',
      city: 'Victoria Island',
      phone: '08000000000',
      lat: 6.4281,
      lng: 3.4219
    }
  });
  // Always orderable: no hours, not paused, not closed.
  await prisma.branch.update({ where: { id: branch.id }, data: { isActive: true, acceptingOrders: true, openingHours: {} } });

  const listings = [
    { gasType: 'COOKING' as const, customName: 'Cooking gas refill (demo)', cylinderSizes: ['3kg', '6kg', '12.5kg'], sellsLoose: true },
    { gasType: 'INDUSTRIAL' as const, customName: 'Industrial gas (demo)', cylinderSizes: ['25kg', '50kg'], sellsLoose: false }
  ];
  for (const l of listings) {
    const existing = await prisma.gasListing.findFirst({ where: { vendorId: vendor.id, customName: l.customName } });
    const data = { ...l, pricePerKg: 100, inStock: true, branchId: branch.id };
    if (existing) await prisma.gasListing.update({ where: { id: existing.id }, data });
    else await prisma.gasListing.create({ data: { ...data, vendorId: vendor.id } });
  }

  const riderUser = await account(riderEmail, 'Demo Rider', 'RIDER');
  await prisma.riderProfile.upsert({
    where: { userId: riderUser.id },
    create: { userId: riderUser.id, phone: '08000000001', vehicleType: 'Motorcycle', plateNumber: 'DEMO-001', status: 'APPROVED' },
    update: { status: 'APPROVED' }
  });

  await prisma.$disconnect();

  console.log('\nDone. Passwords (shown once; paste them into the store review notes):');
  for (const c of creds) console.log(`  ${c.role.padEnd(8)} ${c.email}  ${c.password}`);
  console.log(`\nNow set on the server:\n  REVIEWER_EMAILS=${[customerEmail, vendorEmail, riderEmail].join(',')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

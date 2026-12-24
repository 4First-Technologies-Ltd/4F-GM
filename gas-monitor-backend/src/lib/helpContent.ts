/**
 * First set of help articles. Inserted once per slug (lib/help.ts `ensureHelpSeeded`); after that
 * the admin owns the wording. Facts here come from how the system actually behaves. Numbers that are
 * placeholders (fees, rider share, thresholds) are deliberately not quoted: say "set by 4FG".
 *
 * Body format: blank line = new paragraph, "## " heading, "- " bullet, "1. " step, **bold**.
 * `screen` ties an article to an app screen so its ? button can open it (same ids as the tours).
 */
export type HelpSeedAudience = 'ALL' | 'CONSUMER' | 'VENDOR' | 'STAFF' | 'RIDER' | 'COMPANY';

export interface HelpSeed {
  slug: string;
  audience: HelpSeedAudience;
  category: string;
  title: string;
  summary: string;
  body: string;
  screen?: string;
  keywords?: string[];
  sortOrder?: number;
}

export const HELP_SEED: HelpSeed[] = [
  // ───────────────────────────── Everyone ─────────────────────────────
  {
    slug: 'contact-support',
    audience: 'ALL',
    category: 'Getting help',
    title: 'How to reach 4FG support',
    summary: 'Open a support ticket from the app or website and follow the reply there.',
    keywords: ['help', 'support', 'ticket', 'complaint', 'problem', 'contact', 'talk to someone'],
    body: `If this help centre does not answer your question, tell us and a person will reply.

## Customers
- Open **Contact us** on the website, or the support option on your account screen in the app.
- Choose the closest category (payment, order, account, safety and so on), describe what happened and, if it is about an order, name the order.
- We reply by email and in the app. Open the ticket to follow the conversation.

## Businesses (vendors and their staff)
- Open **4FG Support** from the menu. Everyone on your team with the support permission sees the same tickets, because they belong to the business.
- You can attach an order to the ticket so we see the details straight away.

## Tips
- Never put your password, a payment card number or a delivery PIN in a message.
- If there is a gas leak or fire, **do not wait for a reply**. Follow the safety steps and call the emergency number (see "Gas leak or fire: what to do").`
  },
  {
    slug: 'update-the-app',
    audience: 'ALL',
    category: 'Getting help',
    title: 'The app says I must update',
    summary: 'Why an update is sometimes required and how to get it.',
    keywords: ['update', 'version', 'blocked', 'old version', 'store', 'upgrade app'],
    body: `Sometimes a new feature or a fix needs the latest version of the app. When your version is too old the app shows an **Update** screen and nothing else until you update.

## What to do
1. Tap **Update**. It opens the Play Store or App Store page for 4FG Monitor.
2. Install the update, then open the app again.

If the app only **suggests** an update (you can dismiss it), you can keep using it, but some newer screens may be missing until you update.

If the update screen shows and the store has no update for you yet, wait a little and try again, or contact support.`
  },
  {
    slug: 'switch-roles',
    audience: 'ALL',
    category: 'Your account',
    title: 'Using one account as a customer, vendor or rider',
    summary: 'One sign-in can hold several roles. Switch between them from your account screen.',
    keywords: ['role', 'switch', 'become vendor', 'become rider', 'multi', 'both', 'customer and vendor'],
    body: `One account can be a customer and also a vendor, a rider, a logistics company or a member of a business team.

## Add a role
- On the website open **Become a vendor / rider**. In the app open the Vendor or Rider tab on sign-in or your account screen and follow **Become**.
- Fill in the details for that role. Vendors and riders are approved by 4FG before the public can see them.

## Switch between roles
- Use the **role switcher** (the sidebar footer on the website, or **Switch role** on your account screen in the app).
- Switching only changes what you see. It does not give you anything you were not approved for.
- If a role is rejected you cannot switch into it. A role waiting for approval can be opened.

You keep one password and one set of sign-in methods for all roles.`
  },
  {
    slug: 'sign-in-problems',
    audience: 'ALL',
    category: 'Your account',
    title: 'I cannot sign in',
    summary: 'Wrong password, forgotten password, Google or Apple sign-in, and suspended accounts.',
    keywords: ['login', 'password', 'forgot', 'google', 'apple', 'locked', 'suspended', 'cannot sign in'],
    body: `## Forgot your password
1. On the sign-in screen choose **Forgot password**.
2. Enter your email. We send a six-digit code.
3. Enter the code and choose a new password.

If you signed up with **Google or Apple** and never set a password, the same steps let you set a first password.

## Check these first
- Use the same sign-in method you used to create the account. If you signed up with Google, use **Continue with Google**.
- Several wrong passwords in a row make us slow you down for a few minutes. Wait and try again.
- Sign in on the tab for your kind of account: **Rider** (riders and logistics companies), **Vendor** (vendors and business staff), or Consumer.

## If it says your account is suspended
The message shows the reason. Contact support from the website's Contact page to appeal or ask what is needed.

## You are signed out unexpectedly
You stay signed in for up to 90 days without opening the app. You are signed out sooner only if you sign out, change your password, or the account is suspended or deleted.`
  },
  {
    slug: 'privacy-and-data',
    audience: 'ALL',
    category: 'Your account',
    title: 'Your data: download it, change consents, delete your account',
    summary: 'Where to download your data, switch marketing off and delete the account.',
    keywords: ['privacy', 'data', 'delete account', 'download my data', 'marketing', 'unsubscribe', 'ndpa'],
    body: `## Download my data
Open **Privacy & data** (app) or **Settings** (website) and choose **Download my data**. You get a file with your details, orders, addresses and activity. Secrets are left out and bank numbers are masked.

## Marketing and analytics
In the same place you can switch marketing messages and usage analytics on or off at any time. Order and security messages are still sent.

## Delete your account
Choose **Delete account**. We show what will happen and what is kept, then you type the word shown, tick that you understand and confirm with your password (or with Google/Apple if you have no password).
- Deleting is permanent. You can never sign in again with that account.
- Orders, earnings and payouts are kept as financial records, but without your personal details.
- It is **refused** while something is still open: an unfinished order as a customer, paid orders still to deliver (vendor), a delivery in progress (rider) or earnings not yet paid out (vendor). The screen tells you which one.`
  },
  {
    slug: 'gas-leak-or-fire',
    audience: 'ALL',
    category: 'Safety',
    title: 'Gas leak or fire: what to do',
    summary: 'Immediate steps if you smell gas or see a fire, and how to report it to 4FG afterwards.',
    keywords: ['leak', 'smell gas', 'fire', 'explosion', 'emergency', 'safety', 'danger'],
    screen: 'consumer.safety',
    body: `**Your safety comes before anything in the app.**

## If you smell gas
1. Do not light anything. Do not switch any electrical switch or appliance on or off, and do not use a phone indoors near the smell.
2. If it is safe to reach, close the cylinder valve.
3. Open doors and windows to let the gas out.
4. Get everyone, including pets, out of the building and away from it.
5. From a safe distance call the emergency number (112) or your local fire service.

## If there is a fire
Leave immediately and call the emergency number. Do not go back for belongings. Do not try to move a cylinder that is on fire or hot.

## Afterwards: tell us
Open **Report a safety concern** on your account screen (app) or in the website dashboard menu. Describe what happened and when. A 4FG team member inspects serious reports and tells you what was found and done. A report is a request for help; it does not replace calling the emergency services.`
  },

  // ───────────────────────────── Customers ─────────────────────────────
  {
    slug: 'consumer-getting-started',
    audience: 'CONSUMER',
    category: 'Getting started',
    title: 'Getting started as a customer',
    summary: 'Create an account, share your location and order your first refill.',
    keywords: ['start', 'new', 'sign up', 'register', 'first order', 'begin'],
    screen: 'consumer.home',
    body: `## Create an account
Sign up with email and password, or with Google or Apple. You confirm you are 18 or older and accept the Terms. Optional questions (your kind of household, your state) help us improve and can be skipped.

## Share your location
The first time you open the app it asks for your location. This is only used to **sort suppliers nearest first**. If you say no you can pick your state by hand. You can change it later from the Suppliers screen (**Change**).

## Order your first refill
1. Open **Suppliers**.
2. Pick a supplier, choose a cylinder size (or loose gas) and a quantity.
3. Enter your delivery address, check the total and pay.
4. Keep your **delivery PIN**. A rider asks for it when the gas arrives.

You can also order as a guest at checkout, but an account lets you track orders, save addresses and items, and use promo codes and referrals.`
  },
  {
    slug: 'find-a-supplier',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'Finding the right supplier',
    summary: 'Search, filters, sorting, what "verified" means and why a supplier may be missing.',
    keywords: ['search', 'filter', 'sort', 'nearest', 'verified', 'open now', 'supplier', 'cheapest', 'marketplace'],
    body: `## Search and filter
Type a product, brand, seller or place in the search box. Filters narrow by category, gas type, accessory type, brand, price, cylinder size, in stock, **open now**, distance, state, minimum rating and verified suppliers. On the website the filters are in the address bar, so you can share a filtered page.

## Sorting
Suppliers are sorted **nearest first** when you share your location (or choose a state). You can also sort by price, rating, most reviewed or newest.

## What "verified" means
The business has given us its CAC RC number. It is not a quality guarantee; read the ratings too.

## A supplier I expected is not there
- The supplier may be waiting for approval, suspended, or the branch may be closed. Closed or suspended branches are not shown.
- A branch only shows products that were added **for that branch**.
- The filters may be hiding it. Clear them, especially **Open now** and distance.
- A branch that is **paused or closed for the day** still appears but cannot take orders until it opens.`
  },
  {
    slug: 'place-an-order',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'How to place and pay for an order',
    summary: 'Sizes, loose gas, the cart, delivery address and paying with a gateway.',
    keywords: ['order', 'buy', 'checkout', 'pay', 'cart', 'address', 'refill', 'cylinder size', 'quantity'],
    screen: 'consumer.cart',
    body: `## Choose what to buy
- **By size:** pick a cylinder size. Price is the supplier's price per kg times the weight.
- **Loose gas (if the supplier sells it):** pay by **weight** (0.5 to 100 kg) or by **amount**. By amount you get exactly the kilograms your money buys at the supplier's rate.
- **Accessories** (regulators, hoses, burners and so on) have a fixed price each.

## The cart
You can add several items to one cart. A cart can only hold items from **one supplier branch**, because one rider brings one delivery. Adding from another supplier asks if you want to replace the cart.

## Delivery
Enter your delivery address. If you use **Use my location**, the delivery fare is worked out from the distance. Without a precise point the fare is based on the address text, or a standard fare.

## Pay
Choose the payment option shown (more than one may be offered) and complete payment in the page that opens. Do not close the app until it returns to the order. If you did, see "I paid but my order still says pending".

## Before it is accepted
A paid order waits for the supplier to accept. If the branch is closed or paused you are told before you pay.`
  },
  {
    slug: 'loose-gas',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'Buying loose gas by weight or amount',
    summary: 'How loose gas ordering works and how the kilograms are calculated.',
    keywords: ['loose gas', 'by weight', 'by amount', 'kg', 'naira', 'refill amount'],
    body: `Some suppliers sell gas without a fixed cylinder size. When they do you see **Loose** as an option.

## Two ways to order
- **By weight:** you choose the kilograms (from 0.5 to 100 kg, in steps of 0.1). You pay the supplier's price per kg times your weight.
- **By amount:** you choose how much money to spend on gas. You get the kilograms that amount buys at the supplier's price, rounded down to the nearest 0.01 kg.

## What you pay
The gas price plus the delivery fee. The order shows the exact weight, for example "4.16 kg (loose)".

If a supplier does not offer loose gas the option is not shown, and the server refuses a loose order for that listing.`
  },
  {
    slug: 'cylinder-swap',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'Cylinder swap: exchanging your empty for a full one',
    summary: 'Hand over an empty cylinder of the same size and receive a full one. No deposit.',
    keywords: ['swap', 'exchange', 'empty cylinder', 'return cylinder', 'deposit', 'no empty'],
    body: `Some suppliers offer a **swap**. You give the rider your **empty cylinder of the same size** and receive a full one.

## How it works
1. Choose a size marked **(swap)** and tick the swap terms. The swap price can be lower than a normal refill.
2. Keep your empty cylinder ready at the door.
3. When the rider arrives they check the empty. You give them your **delivery PIN** only once you have the full cylinder and handed over the empty.

## Rules
- **Same size and brand.** The empty should match what you ordered.
- **No deposit** is charged.
- The cylinder you receive is the supplier's cylinder.

## If you have no empty cylinder
The rider can report that there is no empty at the door. The order is then **cancelled**: the gas is refunded, but **the delivery fee is kept** because the trip was made. A support ticket is opened and the refund is processed by a person.`
  },
  {
    slug: 'delivery-pin',
    audience: 'CONSUMER',
    category: 'Delivery',
    title: 'Your delivery PIN',
    summary: 'The 4-digit PIN that proves you received the order. Where to find it and when to share it.',
    keywords: ['pin', 'delivery code', 'otp', '4 digit', 'rider asks', 'wrong pin', 'locked'],
    screen: 'consumer.order',
    body: `Every order has a **4-digit delivery PIN**. Only you can see it.

## Where to find it
- On your order in the app (**Orders**) and on the website under Orders.
- On the payment success screen after you pay, and in the payment confirmation email.

## When to give it
Give the PIN to the rider **only when the gas (and any swap or accessories) is in your hands**. The rider enters it to mark the order delivered. Do not send it by message or tell it to anyone before delivery.

## If the rider enters it wrong
After 5 wrong tries the order is locked for 15 minutes. Check the digits with the rider and try again after the lock ends. If the rider did not come, do not share the PIN. Contact support.`
  },
  {
    slug: 'order-statuses',
    audience: 'CONSUMER',
    category: 'Delivery',
    title: 'What each order status means',
    summary: 'From payment to delivery: what is happening at each stage and what you can do.',
    keywords: ['status', 'pending', 'confirmed', 'accepted', 'out for delivery', 'delivered', 'cancelled', 'where is my order'],
    screen: 'consumer.order',
    body: `## The stages
- **Pending:** the order is created but not paid. Unpaid orders are cancelled automatically after about an hour.
- **Confirmed:** payment received. The supplier has been told and must accept.
- **Accepted:** the supplier accepted it. It is now offered to riders nearby and one will take the job.
- **Rider assigned:** a rider took the job and is heading to the supplier.
- **Out for delivery:** the rider picked up your gas. You can chat with them and open their position in your maps app.
- **Delivered:** you gave the PIN. You can now rate the supplier and rider.
- **Cancelled:** the order stopped. If it was paid, a refund ticket was opened.

## It seems slow
- A supplier that does not respond gets reminders and the order is cancelled and refunded if nobody accepts in time.
- If no rider has taken the job for a while, 4FG nudges nearby riders automatically.

If an order has been stuck for a long time, open support from the order and we will look at it.`
  },
  {
    slug: 'order-cancelled-refund',
    audience: 'CONSUMER',
    category: 'Payments',
    title: 'My order was cancelled: how do I get my money back?',
    summary: 'Refunds after a cancellation are handled by a person through a support ticket.',
    keywords: ['refund', 'cancelled', 'money back', 'charged', 'declined', 'rejected', 'payment not completed'],
    body: `## Cancelled after you paid
Refunds are **not automatic**. When a paid order is cancelled (the supplier rejected it, nobody accepted in time, or a swap failed) we open a **high-priority payment ticket** for it. A team member refunds the payment to the method you used, and you get a message when it is done. You do not need to open a second ticket, but you can reply on it.

## What is refunded
- The gas and accessories you paid for.
- The delivery fee is also refunded if the delivery never started. It is **kept** if a rider already made the trip (for example a swap with no empty cylinder).
- If you paid a fare top-up and then the order was cancelled, the top-up is listed on the refund as well.

## "Payment not completed"
This is an order that was never paid and expired after about an hour. Nothing was charged. If your bank did debit you and the payment arrives late, the order is revived and you will see it confirmed.

If your money left your account and there is no order, open a ticket with the date, amount and bank reference.`
  },
  {
    slug: 'paid-but-pending',
    audience: 'CONSUMER',
    category: 'Payments',
    title: 'I paid but my order still says pending',
    summary: 'What to do when payment went through but the order has not updated.',
    keywords: ['paid', 'pending', 'closed the app', 'not confirmed', 'debited', 'payment stuck'],
    body: `Do not pay again.

## What usually happened
You paid but left the payment page before it returned to the app, or the bank was slow. We check unpaid orders with the payment provider every few minutes and confirm the ones that were paid.

## What to do
1. Wait about 5 to 10 minutes, then pull to refresh **Orders**.
2. Open the order to see whether it has updated.
3. Still pending after 30 minutes? Open a support ticket from the order with the amount and the time you paid.

An order that is not paid within about an hour is cancelled. If your payment arrives after that, the order is revived and confirmed.`
  },
  {
    slug: 'delivery-fare-and-bidding',
    audience: 'CONSUMER',
    category: 'Delivery',
    title: 'Choosing your delivery fare and your rider',
    summary: 'When fare bidding is on you can offer your own fare, let riders name theirs and choose.',
    keywords: ['delivery fee', 'fare', 'offer', 'bid', 'rider price', 'counter', 'top up', 'pay difference', 'first rider'],
    body: `Delivery is priced by distance. Where **fare bidding** is switched on you also have a say in the price.

## At checkout
- **Offer your fare:** start from the minimum or the recommended fare, or type your own up to the maximum shown. Keep **First rider who accepts my fare gets the job** on if you want the quickest match.
- **Let riders name their price:** you pay the minimum now and riders suggest their price after the supplier accepts. Only signed-in customers can use this.

## Choosing a rider
After the supplier accepts, riders may accept your fare or ask for more. You see each offer with the rider's first name, vehicle, rating, deliveries done and distance. You can **Choose**, **Counter** with a lower figure, or **Decline**. The offer window is limited, shown by a countdown.

## If the agreed fare is higher
You pay only the **difference** (a top-up) in the time shown. The rider is held for you meanwhile. If you do not pay in time the job returns to riders. A free-delivery credit covers the whole fare, so there is nothing extra to pay.

Delivery fees already paid are not refunded when a rider has been agreed and the trip is made.`
  },
  {
    slug: 'promo-referral-credits',
    audience: 'CONSUMER',
    category: 'Payments',
    title: 'Promo codes, referrals and free delivery',
    summary: 'How to use a promo code, invite friends and earn free deliveries.',
    keywords: ['promo', 'coupon', 'discount', 'code', 'referral', 'invite', 'free delivery', 'credit'],
    body: `## Promo codes
Enter the code on the checkout or cart screen and the discount is shown before you pay. Codes can have a minimum order, an end date, a use limit, or apply only to a first order. A code used on an order that is cancelled before payment does not count against you. Promo codes need a signed-in account.

## Invite friends
Open **Invite** to find your code and link. A friend who signs up with it and pays for their first order gets a **free delivery**. You earn one free delivery for **every 10 invited customers who have paid** for an order.

## Using a free delivery
Tick **Use free delivery** at checkout. It covers the whole delivery fare. If that order expires unpaid or is cancelled after payment, the credit is given back.

The charge never drops below a small minimum, even with discounts.`
  },
  {
    slug: 'chat-and-tracking',
    audience: 'CONSUMER',
    category: 'Delivery',
    title: 'Talking to your rider and following the delivery',
    summary: 'Chat opens when a rider has your order. Tracking shows only while it is out for delivery.',
    keywords: ['chat', 'message rider', 'track', 'where is rider', 'map', 'call rider'],
    body: `## Chat
Once a rider has taken your order, **Chat** opens on the order. Use it to give directions or say where to meet. Messages are removed after a while.

## Tracking
While your order is **out for delivery** you can see the rider's last known position, and open it in your maps app. If the position is old, the rider's phone may be offline. There is no live map inside the app.

## Calling
If the rider's number is shown after they take the job, you can call. Your own number is shown to the rider only once they have the job.

Never share your delivery PIN in chat.`
  },
  {
    slug: 'rate-and-review',
    audience: 'CONSUMER',
    category: 'After delivery',
    title: 'Rating your supplier, rider and products',
    summary: 'Leave one review per order within 30 days of delivery.',
    keywords: ['review', 'rating', 'stars', 'feedback', 'rate rider', 'rate supplier'],
    body: `After an order is delivered you can rate it, **once**, within **30 days**.

- Rate the **supplier** from 1 to 5 stars (required).
- Rate the **rider** (optional).
- Add a short comment if you wish.
- For accessories you can also rate each product you received.

Other customers see your first name only. You can see ratings on supplier cards and pages. Reviews that break our rules can be hidden by 4FG.`
  },
  {
    slug: 'saved-items-and-alerts',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'Saved items and stock or price alerts',
    summary: 'Save products for later and get told when they are back in stock or cheaper.',
    keywords: ['save', 'saved', 'wishlist', 'alert', 'back in stock', 'price drop', 'notify me'],
    body: `## Save for later
Open a product and choose **Save & continue shopping**. Saved items are in **Saved**. Items from suppliers that are closed or suspended drop out of the list and come back if the supplier does. You can save up to 200.

## Alerts
- **Back in stock:** on an out-of-stock product, ask to be told when it returns.
- **Price drop:** ask to be told when the price falls below what it is now.

You get a notification (and a push message if enabled). Each alert is sent once. Ask again to re-arm it. You can have up to 50 open alerts.`
  },
  {
    slug: 'book-a-service',
    audience: 'CONSUMER',
    category: 'Services',
    title: 'Booking a service provider (installation, repair, leak check)',
    summary: 'You pay the call-out fee in the app and the work on site. Finish with your PIN.',
    keywords: ['service', 'installation', 'repair', 'leak check', 'technician', 'call-out fee', 'book', 'appointment'],
    body: `Open **Services** to find installers and repairers near you.

## How a booking works
1. Choose a provider and a service, enter the address and when you want the visit.
2. Pay the **call-out fee** in the app. This confirms the booking.
3. The provider **accepts** (or declines, in which case you are refunded by a person via a ticket).
4. The provider visits. The **work itself is agreed and paid for on site**, not in the app.
5. When the job is finished, give the provider your **4-digit completion PIN** so the booking closes.

## Cancelling
You can cancel before the provider accepts. After that, contact support. Unpaid bookings expire after about an hour.

Phone numbers are shared only after the provider accepts.`
  },
  {
    slug: 'buy-accessories',
    audience: 'CONSUMER',
    category: 'Ordering',
    title: 'Buying accessories (regulators, hoses, burners, cookers)',
    summary: 'Accessories are ordered like gas, with a fixed price and stock counted for you.',
    keywords: ['accessory', 'regulator', 'hose', 'burner', 'cooker', 'valve', 'stock'],
    body: `Accessories appear under **Accessories** in Suppliers (and Marketplace on the website).

- Each item has a **fixed price** per unit, a brand, photos and details.
- Choose the quantity. It cannot be more than what is in stock.
- You can mix accessories and gas from the **same supplier branch** in one cart.
- Stock is taken when your payment is confirmed and put back if a paid order is cancelled.

You can rate accessories after delivery, and use **Buy again** on a past order to refill your cart at today's prices (unavailable items are skipped).`
  },
  {
    slug: 'consumer-update-address',
    audience: 'CONSUMER',
    category: 'Your account',
    title: 'Saved addresses and your delivery location',
    summary: 'Save addresses, use your current location and get a more accurate delivery fare.',
    keywords: ['address', 'saved address', 'location', 'gps', 'pin on map', 'delivery location'],
    body: `## Saved addresses
Add addresses on your profile and pick one at checkout. Use **Use my location** so the address gets a precise point on the map. The delivery fare and the rider's route are better with a point than with text alone.

## Why distance matters
The delivery fare is worked out from the road distance between the supplier branch and your address. A farther address costs more, and very far addresses may be refused.

## Privacy
Your position is used to price and sort for that request. We do not keep your browsing position.`
  },

  // ───────────────────────────── Vendors ─────────────────────────────
  {
    slug: 'vendor-getting-started',
    audience: 'VENDOR',
    category: 'Getting started',
    title: 'Getting started as a vendor',
    summary: 'Sign up, add your RC number and map pin, set up listings and wait for approval.',
    keywords: ['vendor', 'sign up', 'register', 'approval', 'pending', 'rc number', 'cac', 'start selling'],
    screen: 'vendor.home',
    body: `## Sign up
1. Choose **Vendor** when you register and say what you sell: **gas**, **accessories**, **services**, or a mix.
2. Enter your business details and your **CAC RC number**. It cannot be used by two businesses.
3. Set your shop's **map pin** (find the address, use your location or move the map). Delivery fares and "nearest supplier" start from this pin.
4. Add other branches now or later.

## While you wait for approval
You can use the whole app and add products, but **customers cannot see you until 4FG approves you**. Admins cannot approve a vendor without an RC number. A banner on your dashboard tells you your status.

## Then
- Add your first products (see "Adding gas and accessories").
- Set your **payout account** under your profile.
- Check your opening hours so orders arrive when you can serve them.

The **Getting started** list on your home screen ticks off what is left.`
  },
  {
    slug: 'vendor-not-visible',
    audience: 'VENDOR',
    category: 'Getting started',
    title: 'Why customers cannot see my products or branch',
    summary: 'The conditions that must all be true for your products to appear on the marketplace.',
    keywords: ['not showing', 'not visible', 'missing', 'branch not showing', 'cannot see my listing', 'marketplace', 'hidden', 'customers cannot find'],
    sortOrder: 15,
    body: `Customers do not see a branch directly. They see **products listed for that branch**. A branch appears only through its products.

## All of these must be true
- Your business is **approved** by 4FG (a pending business stays hidden, even though you can add products).
- Your account is not **suspended**.
- If your business only sells accessories or services, your **subscription is active** (trial or paid). When it ends, you disappear until it is renewed. Gas vendors on commission are not affected.
- The **branch is open** (not closed) and **not suspended** by 4FG.
- The product was **added for that branch**.

## Common cause: branch has no products
Products are copied **per branch**. Adding a product without choosing branches puts it on your **main branch only**. To sell at another branch, edit the product or add it again and tick that branch under **Sell at**. Each branch has its own stock and price.

## Other things that look like "hidden"
- **Orders paused or outside opening hours:** the product is still shown but marked closed and cannot be ordered.
- **Accessories** do not show in very old app versions.
- **Customer filters** like Open now or distance can hide a branch. It may be far from the customer.
- **Services** appear under Services, not the gas marketplace, and only for open branches.

If everything above is right and you are still missing, contact support with your business name and the branch.`
  },
  {
    slug: 'vendor-listings',
    audience: 'VENDOR',
    category: 'Products',
    title: 'Adding gas and accessories',
    summary: 'Prices, cylinder sizes, loose gas, swap, accessories, photos and selling at several branches.',
    keywords: ['listing', 'add product', 'price per kg', 'cylinder size', 'stock', 'photo', 'accessory', 'edit price', 'branches'],
    screen: 'vendor.listings',
    body: `## Gas
- Set the **price per kg**. Every size is priced as price per kg times its weight.
- Choose **cylinder sizes**: tap common sizes (3, 6, 12.5, 25, 50 kg) or type any weight from 0.5 to 1,000 kg (up to 30 sizes). Sizes are saved as "12.5 kg".
- Tick **I sell loose gas** if customers may buy by weight or amount.
- Tick **I offer cylinder swap** to allow swaps (see "Cylinder swap for vendors"). Set how much per kg a swap takes off.
- Mark **in stock** or out of stock.

## Accessories
Choose a category, brand and a **fixed price**. Give a stock count if you want us to count it (it goes down when an order is paid), or leave it blank. Add up to 5 extra photos and specs.

## Several branches
Under **Sell at**, tick every branch that sells the product. Each branch gets its own copy with its own stock and price. When you change a price, tick **Also change it at the other branches** to repeat it. Stock stays separate.

## Photos
Use JPG, PNG or WebP up to 5 MB. Your logo and product photos are public.

Your plan limits how many products you can have.`
  },
  {
    slug: 'vendor-branches',
    audience: 'VENDOR',
    category: 'Branches',
    title: 'Managing branches',
    summary: 'Add, edit, close and reopen branches, set the map pin and understand suspension.',
    keywords: ['branch', 'add branch', 'close branch', 'main branch', 'map pin', 'suspended', 'reopen', 'location'],
    screen: 'vendor.branches',
    body: `A branch is a location that sells, with its own address, phone, products and orders. Your business, plan and bank account stay one.

## Add or edit
Open **Branches** to add a branch or edit one. Set a **map pin** at street level, because delivery fares and riders use it. A branch without a pin shows "No map pin yet". How many branches you can have depends on your plan.

## Main branch
Exactly one branch is **main**. You can make another branch main. The main branch cannot be closed.

## Close and reopen
**Close** takes a branch off the marketplace. You see a full warning with the number of open orders, products and staff affected first. A branch cannot be closed while it has orders in progress. **Reopen** brings it back with its products. Branches are never deleted, because past orders refer to them.

## Suspended by 4FG
If a branch is **suspended** it is hidden and cannot sell, and you cannot reopen it yourself. Contact support to find out why.

## Opening hours and pausing
See "Opening hours and pausing orders".`
  },
  {
    slug: 'vendor-hours-and-pause',
    audience: 'VENDOR',
    category: 'Branches',
    title: 'Opening hours and pausing orders',
    summary: 'Set when each branch takes orders, or pause them with one switch.',
    keywords: ['opening hours', 'pause orders', 'closed', 'open now', 'hours', 'accepting orders'],
    body: `## Opening hours
For each branch set the opening and closing time for each day (Lagos time). A day you leave out means open all day, and a branch with no hours set is always open. Closing after midnight is allowed (open 18:00, close 02:00).

## Pause orders
The **Orders** switch pauses a branch immediately and always wins over the hours. Paused branches stay visible but customers cannot place an order and are told so before paying. Branch managers with the right permission can pause too.

## Why it matters
Customers see "Open now" and can filter by it. Orders are refused outside your hours, so you are never charged with an order you cannot serve.`
  },
  {
    slug: 'vendor-orders',
    audience: 'VENDOR',
    category: 'Orders',
    title: 'Receiving, accepting and rejecting orders',
    summary: 'What to do when an order is paid, how riders collect it and what happens if you do not respond.',
    keywords: ['accept order', 'reject order', 'new order', 'rider', 'pickup', 'no response', 'auto cancel', 'reminder'],
    body: `## When an order arrives
You and staff with order permission are notified when a customer **pays**. Open the order and choose **Accept** or **Reject**.

- **Accept:** the order goes straight into the **rider pool**. Riders choose their own jobs; you do not assign riders. Have the order ready for pickup.
- **Reject:** the order is cancelled and a **refund ticket** is opened for the customer. Use it only when you really cannot serve it.

## If you do not respond
You get a reminder, then an urgent alert (by email, and WhatsApp or SMS if set up), and then the order is **cancelled automatically** and refunded. The timings are set by 4FG.

## Handover
When the rider arrives they collect the order. For a **swap**, the rider brings back the customer's empty cylinder. The customer's PIN is for the rider, not for you.

## What you see about the customer
Owners see the customer's name and delivery address. Staff see the address but not the customer's name or email.`
  },
  {
    slug: 'vendor-swap',
    audience: 'VENDOR',
    category: 'Products',
    title: 'Cylinder swap for vendors',
    summary: 'Offering like-for-like swaps with your own cylinders, and what happens when no empty is returned.',
    keywords: ['swap', 'exchange', 'empty cylinder', 'return', 'no deposit', 'not returned'],
    body: `Swap means the customer returns an **empty cylinder of the same size** and gets a full one from you. It is your own cylinder, like for like, and **there is no deposit**, so the handover at the door is your only protection.

## Turn it on
Tick **I offer cylinder swap** on the gas listing, set the **discount per kg** (0 means the same price as a refill) and make sure the product has cylinder sizes. Every size you list can be swapped. Loose gas and accessories cannot.

## What the rider does
The rider must confirm they **collected the empty** before the order can be completed.

## If there is no empty
The rider reports it and the order is cancelled: the gas is refunded to the customer, the **delivery fee is kept**, and the rider brings the full cylinder back to you.

Orders show the size as "12.5 kg (swap)".`
  },
  {
    slug: 'vendor-earnings-payouts',
    audience: 'VENDOR',
    category: 'Money',
    title: 'Earnings, commission and payouts',
    summary: 'How much you earn on each order, when you are paid and how to set your bank account.',
    keywords: ['earnings', 'commission', 'payout', 'bank account', 'paid out', 'money', 'when will i be paid'],
    screen: 'vendor.earnings',
    body: `## What you earn
When an order is **delivered** it creates an earning for you: the **gas price** (not the delivery fee) minus the commission of your plan. The delivery fee goes to the rider and platform. A business that only sells accessories or services on a **subscription** keeps the full price instead of paying commission.

Discounts and promo codes are paid by 4FG; they do not reduce what you earn.

## How you are paid
- Where possible your share is **paid into your bank account at checkout** and shows as **Settled at checkout**.
- Otherwise it joins your **awaiting payout** and 4FG pays it out by bank transfer.
- Your Earnings screen shows paid at checkout, paid out, awaiting payout and commission, with each delivered order.

## Set your bank account
Open your profile and **Payout account**. Pick the bank and enter the account number; the name is looked up from the bank and cannot be typed. Changing it needs your password. You cannot change it while a payout is in progress.

## Not seeing an order
Only **delivered** orders appear. Cancelled orders do not earn.`
  },
  {
    slug: 'vendor-subscription',
    audience: 'VENDOR',
    category: 'Money',
    title: 'Subscriptions for accessory and service businesses',
    summary: 'Free trial, paying by card, renewals and what happens if a payment fails.',
    keywords: ['subscription', 'billing', 'trial', 'plan', 'renew', 'card', 'past due', 'expired'],
    body: `Businesses that sell **only accessories and/or services** pay a **subscription** instead of commission, and keep the full price of what they sell. Anyone who sells gas pays commission instead (accessories and services they add ride on the same commission).

## Start
Open **Billing**. You get **one free trial** per business, with no card. Choose a plan and pay by card to continue. Your card is saved securely for renewals.

## Renewals
We remind you 3 days before the period ends and charge the saved card on the renewal date. You can change plan (it applies from the next renewal), cancel (you keep access to the end of the period), or remove the card.

## If a payment fails
You enter a short grace period. We retry once a day. If it is not paid by the end, your business is **hidden from the marketplace** until you pay. Paying early extends from the current end date.

Your plan also sets how many branches and products you can have.`
  },
  {
    slug: 'vendor-team',
    audience: 'VENDOR',
    category: 'Team',
    title: 'Adding staff and choosing what they can do',
    summary: 'Invite staff by email, give them a role, limit them to some branches and review their activity.',
    keywords: ['staff', 'team', 'role', 'permission', 'invite', 'manager', 'branch manager', 'employee', 'revoke'],
    screen: 'vendor.team',
    body: `Open **Team** to invite as many people as you need.

## Invite
1. Enter their email and pick a **role**.
2. Choose **every branch** or only certain branches.
3. They get an email with a one-time link to set their name and password. The link expires after 14 days; you can resend it.

## Roles and permissions
Roles are sets of permissions: view or respond to orders, update stock, edit products, change prices, pause branches, set opening hours, handle services, see earnings and reviews, and use the business support inbox. We provide starter roles (Branch manager, Store keeper, Sales, Accountant, Support) that you can edit or copy, and you can create your own.

## What staff can never do
Only the **owner** manages staff and roles, the bank account, billing and plan, the business profile, the logo, adding or closing branches, deleting products or deleting the account. Staff never see the customer's name or email. They do see the delivery address.

## Changes apply at once
Edits and removing a person take effect on their next action. The **Activity** tab shows who did what, by person.`
  },
  {
    slug: 'vendor-services',
    audience: 'VENDOR',
    category: 'Services',
    title: 'Offering services and handling bookings',
    summary: 'List services with a call-out fee and work a booking from request to completion.',
    keywords: ['services', 'call-out fee', 'booking', 'installation', 'repair', 'complete job', 'pin'],
    body: `## List a service
Pick a category (installation, leak check, cylinder, regulator or cooker repair, maintenance), write a description, set the **call-out fee** (at least ₦500), say what work costs on site, and choose the areas you cover and which branches offer it (or the whole business).

## A booking
1. The customer pays the **call-out fee** in the app.
2. You **Accept** or **Decline** (declining refunds the customer through a ticket).
3. **Start** when you arrive.
4. Agree the work price with the customer on site and be paid directly.
5. **Complete** by entering the customer's **4-digit PIN**.

4FG keeps a percentage of the call-out fee only. You earn the rest, paid out like other earnings. Customer phone numbers appear once you accept.`
  },
  {
    slug: 'vendor-support-inbox',
    audience: 'VENDOR',
    category: 'Getting help',
    title: 'Using the business support inbox',
    summary: 'Ask 4FG for help about your business, an order or a payout.',
    keywords: ['support', 'ticket', 'business support', 'help', 'payout issue', 'order problem'],
    body: `Open **4FG Support** from your menu to message us as a business.

- Start a ticket with a subject, a category and a message. You can attach one of your orders.
- Everyone on your team with the support permission sees every ticket of the business.
- Replies from 4FG arrive in the app and by email. Reply on the ticket; a resolved ticket reopens when you write.
- You can open up to 10 new tickets an hour.

Platform refund tickets for customers do not appear here.`
  },

  // ───────────────────────────── Business staff ─────────────────────────────
  {
    slug: 'staff-getting-started',
    audience: 'STAFF',
    category: 'Getting started',
    title: 'Getting started as business staff',
    summary: 'Accept your invite, see what your role allows and switch between businesses.',
    keywords: ['staff', 'invite', 'accept invite', 'role', 'branch manager', 'switch business', 'permissions'],
    screen: 'manager.home',
    body: `## Accept your invite
Open the link in the invite email, choose your name and a password. If you already have a 4FG account the business is added to it. Then sign in on the **Vendor** tab.

## What you see
Your home shows the business, your **role**, your **branches** and your **permissions**. The menu only shows what your role allows (orders, products, services, branches, earnings, reviews, support). Pages outside your role say you do not have access.

## Limits you will notice
- You only see data for **your branches**, unless your role covers every branch.
- You do not see the customer's name or email, only the delivery address.
- Only the owner changes the business profile, bank details, plan, adding or closing branches and staff.

## More than one business
If you work for several businesses use **Switch business** on your home screen.

Ask your owner to change your role if you need something you cannot do.`
  },
  {
    slug: 'staff-orders-stock',
    audience: 'STAFF',
    category: 'Daily work',
    title: 'Accepting orders and updating stock as staff',
    summary: 'What you can do with orders, stock, prices and pausing, depending on your role.',
    keywords: ['stock', 'in stock', 'out of stock', 'accept order', 'price change', 'pause', 'hours'],
    screen: 'manager.stock',
    body: `## Orders
With **view** permission you see your branches' orders. With **respond** permission you can **Accept** or **Reject** paid orders. Accepting puts the order in the rider pool; riders choose jobs, you do not assign them. Rejecting cancels the order and refunds the customer, so use it carefully.

## Stock and prices
- **Stock** permission lets you switch products in or out of stock and set quantities.
- **Prices** permission lets you change a price (and optionally the same product at other branches you cover).
- **Products** permission is needed to edit details. Adding a product needs both products and prices.

## Pause and hours
With the branch permissions you can **pause orders** or **edit opening hours** for your branches.

If a button is missing, your role does not allow it. Ask the owner.`
  },

  // ───────────────────────────── Riders ─────────────────────────────
  {
    slug: 'rider-getting-started',
    audience: 'RIDER',
    category: 'Getting started',
    title: 'Getting started as a rider',
    summary: 'Sign up, get approved, add your bank account and go online.',
    keywords: ['rider', 'sign up', 'approval', 'vehicle', 'bank account', 'start', 'pending'],
    screen: 'rider.home',
    body: `## Sign up
Choose **Rider** and fill in your details and vehicle. You can use the app while approval is pending, but you will see **no jobs until you are approved**.

If you were invited by a logistics company, sign up with the **same email** they invited. You are approved through them once your email is verified.

## Before your first job
1. Add your **bank account** under your profile so your pay can be sent.
2. Check your phone number and allow location.
3. Tap **Online** on your home screen.

## Your getting-started list
Your home screen lists what is left: vehicle, bank account and going online for the first time.`
  },
  {
    slug: 'rider-job-pool',
    audience: 'RIDER',
    category: 'Daily work',
    title: 'Going online and taking jobs from the pool',
    summary: 'How jobs reach you, how many you can hold and how to give one back.',
    keywords: ['online', 'job pool', 'take job', 'accept job', 'release job', 'no jobs', 'one job at a time'],
    screen: 'rider.home',
    body: `## Go online
Switch **Online** on. While you are offline you see no jobs. Keep location on, because jobs are shown by distance and your position is used to alert you to nearby ones.

## The pool
Jobs appear when a supplier has accepted an order and nobody has taken it yet. You see the pickup, distance to it, the trip and **what you earn**. The customer's name and number appear only after you take it.

## Take a job
Tap **Take job**. You can hold **one active job at a time**. If someone else takes it first you are told it was taken.

## Give it back
Before pickup you can use **Give job back**; it returns to the pool. After pickup you cannot, and an admin can hand it to another rider if needed.

## No jobs showing?
- You are offline, not yet approved, or your company is not approved.
- There may be no orders waiting near you. Stay online; we alert idle riders near a waiting order.
- You cannot see orders from your own business.`
  },
  {
    slug: 'rider-fares',
    audience: 'RIDER',
    category: 'Daily work',
    title: 'Fares, asking for more and customer counters',
    summary: 'How negotiated delivery fares work from the rider side.',
    keywords: ['fare', 'ask for more', 'counter', 'offer', 'negotiate', 'earn', 'top-up', 'bid'],
    body: `Where fare bidding is on, a job shows **what you earn** and the customer's fare.

## What you can do
- **Take job for ₦X** (or **Accept ₦X**): you accept the customer's fare. If the customer chose first-come, you get the job immediately.
- **Ask for more:** offer a higher price, up to the maximum shown. It has a countdown and limited rounds, and you can **Withdraw** it.
- **Customer counter:** if the customer suggests another price you can **Accept** or **Decline**.

## When the fare goes up
The customer pays the extra. You see **"customer is paying the difference"** with a countdown, and you cannot pick up until it is paid. If they do not pay in time the job goes back to the pool. Directions, calls and **Give job back** stay available.

You earn a share of the delivery fare set by 4FG.`
  },
  {
    slug: 'rider-delivery',
    audience: 'RIDER',
    category: 'Daily work',
    title: 'Pickup, delivery and the customer PIN',
    summary: 'Collect the order, deliver it and finish with the customer’s 4-digit PIN.',
    keywords: ['pickup', 'deliver', 'pin', 'delivered', 'wrong pin', 'locked', 'swap', 'empty cylinder', 'no empty'],
    screen: 'rider.delivery',
    body: `## Pickup
Go to the supplier (directions open in your maps app) and collect the order, then mark **Picked up**. For platform orders the pickup address is shown.

## Deliver
Chat or call the customer if needed. Hand over the order, then ask the customer for their **4-digit PIN** and enter it to finish. Only the customer sees the PIN.

- After 5 wrong tries the order locks for 15 minutes.
- Never complete an order without handing it over.

## Swap orders
If the order is a **swap**, you must collect the customer's **empty cylinder** of the same size and tick that you collected it before the PIN is accepted. If the customer has **no empty**, choose **Customer has no empty cylinder**: the order is cancelled, the customer is refunded the gas, and you return the full cylinder to the supplier.

## Position sharing
While a delivery is out your position is shared with the customer about every 30 seconds. It stops when you go offline.`
  },
  {
    slug: 'rider-earnings',
    audience: 'RIDER',
    category: 'Money',
    title: 'Rider earnings and getting paid',
    summary: 'What you earn per delivery, when it is recorded and how it reaches your bank.',
    keywords: ['earnings', 'pay', 'paid', 'bank account', 'transfer', 'payout', 'share', 'money'],
    screen: 'rider.earnings',
    body: `## What you earn
For each **delivered** order you earn a **share of the delivery fee** (the share is set by 4FG). For a negotiated fare you earn on the agreed fare. The Earnings screen shows each delivery.

## Getting paid
When payouts are switched on, your pay is sent by **bank transfer** to the account you saved, once the order is delivered. If you have no bank account yet the earning waits as **Pending** and is sent when you add one. If a transfer fails, 4FG retries it.

## Add your bank account
Open your profile and **Payout account**. The name is looked up from the bank. Changing it needs your password.

## When there is no earning
Cancelled orders and failed swaps do not earn.`
  },

  // ───────────────────────────── Logistics companies ─────────────────────────────
  {
    slug: 'company-fleet',
    audience: 'COMPANY',
    category: 'Fleet',
    title: 'Running your fleet as a logistics company',
    summary: 'Approval, inviting riders, what you can see and what stays with riders.',
    keywords: ['logistics company', 'fleet', 'invite riders', 'approval', 'remove rider', 'deliveries', 'company'],
    screen: 'company.home',
    body: `## Approval
You sign up as **Rider > Logistics Company** and can set up your profile straight away. **4FG approves the company once.** Until then you cannot invite or remove riders, and your riders cannot take jobs.

## Invite riders
Enter the rider's email under **Riders**. They get an email and must sign up as a rider with **that same email**. Once their email is verified they join your fleet and are approved through you.

## What you control
- Your riders choose their own jobs from the pool. **A company does not assign orders.**
- If 4FG rejects your company, your whole fleet goes off the road at once. Approving again brings them back. Deliveries already out are not cancelled.
- Removing a rider sends a company-approved rider back to pending. An independently approved rider keeps working.

## What you can see
**Deliveries** shows each rider, supplier and delivery address, but never the customer's email or phone.

Company earnings and payouts are not available yet.`
  }
];

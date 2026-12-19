# Smart Fashion Wishlist & Price Tracker

**[Open the live demo](https://wishlist-price-tracker-demo.nasta-butok.workers.dev)** (no sign-up; runs in your browser with 50 products and prices from December 2026)

![The wishlist: how many prices are down this week, then large product photos with a price graph under each](docs/demo-wishlist.jpg)

![A product page: a large photo, the price now and before, and the price graph with the target](docs/demo-product.jpg)

A personal, mobile-first web app (installable PWA) for someone with hundreds of products on wishlists in several online shops. It keeps every wishlist in one place, tracks prices over time, finds the same item in other shops, shows what it really costs delivered to the Czech Republic, and emails when a price is worth acting on.

Built in four stages (MVPs). The original brief is in `SPEC.md`, with the scope of each stage.

## What it does

### MVP 1: Manual price tracker (November 2026)
*Where is this item cheapest right now?*
- Products with several shops each: shop, link, price, date the price was read ("2 days ago"). Shops are cheapest first, the cheapest highlighted.
- Discount codes per shop or for all shops (percent or fixed, minimum order, valid until); the best single code is applied.
- Paste a product link and the name, brand, colour, sizes, price and photo are filled in (pages with standard product data, such as Zalando and Answear). Photos from the phone or gallery.
- Import page: paste many links at once. On a product, paste another shop's link to add that shop; a match that differs in brand, name or colour is marked "uncertain".
- Prices in another currency are converted to CZK at the Czech National Bank's daily rate.
- Target price per product with an "at target" label. Separate profiles per person.

### MVP 2: Wishlist sync (December 2026)
*What is on my wishlists, and what did it cost before?*
- Chrome extension (`extension/`) that sends a whole wishlist with one click: **Zalando**, **Answear** and **Shopbop** ("My Hearts"). It reads brand, name, price, usual price, photo, and on Zalando and Answear also colour and your size, from the wishlist cards, so the shops are not asked for each product. Only products on the wishlist itself are sent, never "recently viewed" or suggestions.
- Sending again records today's prices (price history and trend chart) and lists products no longer on the wishlist; they are removed only when you click Remove.
- Labels for **sold out** (never counted as cheapest), **last piece** and **sale −X %** (the shop's own usual price).
- **Daily check**: once a day, while Chrome is open, the extension opens each wishlist in a background tab and saves today's prices.
- Shopbop's dollar prices count as changed only when the dollar price changes, not when the exchange rate moves.

### MVP 3: Compare across shops (December 2026)
*Is it cheaper somewhere else?*
- **Same item?** page: suggests products in your list that are the same item at two shops (brand, model name, colours that do not clash); confirmed pairs become one product with both shops' prices and history.
- **Compare prices** on every product: all shops that have it, cheapest first. Zalando and Answear are searched directly; many more shops (Farfetch, Mytheresa, Tory Burch, Sportofino…) come from **Google Shopping** for the Czech Republic.
- Only the same version counts as a match: another size, material or bag style of the same model line (Romy Small, Romy Suede, Romy Bauletto against a Romy Tote) is listed under "Similar" with the reason; other colours are listed apart; "colour not stated" when a title gives none.
- A shop found via Google opens the shop's own product page, not Google's.
- **Delivered price to the Czech Republic**: the list is sorted by price + delivery, and for shops outside the EU an estimate of customs duty (€3 per item up to €150 since July 2026, about 12 % above), 21 % import VAT and the courier's fee. The **Delivery** page shows and corrects each shop's details.

### MVP 4: Organise and alert (December 2026)
*Tell me when it matters.*
- **Wishlist** page: opens with how many prices are down this week, then large photos with a small price graph each, grouped by category; shop and category filters, filters such as on sale, cheaper in the last 2 days, last piece, at target, and sorting.
- **Target-price email** when a shop you can buy from reaches your target.
- **Watch list** (★, up to 10 products): compared across all shops automatically, with an email when another shop's delivered price beats yours or reaches the target.
- **Weekly email**: products 20 % or more cheaper than a week before, and products newly on sale by 20 % or more.
- **Search budget**, so the free Google Shopping plan (250 searches a month) lasts: one search per Compare click, results saved for 7 days, 150 a month for the watch list, a counter on the **Alerts** page.

## Run
Requires Node 22.5+ (uses built-in `node:sqlite`, no npm install needed).

    npm start        # http://localhost:3000 (PORT, DB_PATH env vars optional)
    npm test         # 107 automated tests

On a phone on the same Wi-Fi open `http://<computer-ip>:3000` and use "Add to Home Screen".

### Start automatically on a Mac
The app can run as a login service (launchd agent), so it starts when you log in and restarts if it stops. The service file is `~/Library/LaunchAgents/local.price-tracker.plist` (it runs `node --no-warnings --env-file-if-exists=.env src/server.js` in this folder); its output goes to `~/Library/Logs/price-tracker.log`. Because this folder is in Downloads, macOS asks once to let `node` access the Downloads folder.

    launchctl kickstart -k gui/$(id -u)/local.price-tracker   # restart (after a code change or a new .env)
    launchctl bootout gui/$(id -u)/local.price-tracker        # stop it until the next login
    launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.price-tracker.plist   # start it again

While the service runs, `npm start` cannot also use port 3000. To remove auto-start for good, stop it and delete the .plist file.

### Browser extension
Install and use it as described in `extension/README.md`. When the app runs somewhere other than localhost, add its address to `host_permissions` in the manifest.

### Keys (optional, in `.env`)
Copy `.env.example` to `.env`, put the keys after the `=`, and restart the app. `.env` stays on your computer and is never committed. Without keys the app works, just without these two features.

- `SERPAPI_KEY`: Google Shopping in Compare prices and the watch list, through [SerpApi](https://serpapi.com) (free: 250 searches a month). How searches are spent:
  - A Compare prices click uses at most 1 search. Its result is saved for 7 days (also across restarts), so opening it again is free. "Refresh (1 search)" searches again; when nothing exact was found, "Search harder (up to 3 searches)" tries a second wording and Google's own product page.
  - Clicking a shop found via Google looks up its own page once (1 search), then the link is kept; "add to item" saves that link.
  - The watch list has its own 150 searches a month: checks are spaced to fit (daily with few starred products, about every 2 days with 10), an item where no other shop was found 3 times in a row is checked weekly, and checks pause while fewer than 40 searches are left on the plan.
- `RESEND_API_KEY`: emails through [Resend](https://resend.com) (free: 3,000 a month). Create the account with the address you want alerts at: without your own domain, Resend only delivers to that address. Save the same address under "Email me at" on any product. Links in emails point to `APP_URL` (default http://localhost:3000).

## Public demo
`npm run build:demo` builds a static demo into `dist/`: the same pages and the same price, matching and delivery logic, running entirely in the visitor's browser. It shows 50 real products with prices recorded in December 2026 (`demo/mine/`, made by `demo/export-mine.mjs`). It has no server, keys or emails; a visitor's changes stay in their own browser until Reset. Product photos belong to their shops and brands; `node demo/build.mjs` builds the same demo with made-up products and free Unsplash photos instead.

It is hosted on Cloudflare as static files (`wrangler.jsonc`): connect the repository under Workers & Pages with build command `npm run build:demo` and deploy command `npx wrangler deploy`.

## Email rules
- **Target price**: emailed once when a shop you can buy from is at or below the target; again only if it falls further, or after it went back above. Sold-out shops never count.
- **Watch list**: emailed when another shop's delivered price is more than 3 % below what you can buy it for now, or reaches your target; the same offer is never emailed twice.
- **Weekly email** (switch on the Alerts page): the first one comes a week after it starts; a week with nothing new sends nothing; each sale is mentioned once.

## Known limits
- Runs on your own computer. Profiles are a name, not a login: anyone who types the same name sees that profile. Add real authentication before hosting it publicly.
- Wishlists: only Zalando, Answear and Shopbop can be imported. The daily check needs Chrome open and you signed in to the shops. Shopbop cards show no colour or size.
- Reading a pasted link may fail on shops that block automated requests; then fill in by hand. Shops needing a login (Zalando Lounge, BestSecret) cannot be read.
- Shops searched directly: Zalando and Answear only. AboutYou, Mytheresa, Net-a-Porter and SSENSE forbid automated search in their robots.txt, and Farfetch, Net-a-Porter, SSENSE and LuisaViaRoma block it; those come only via Google Shopping. "Open on Lyst" opens Lyst in your own browser (its terms do not allow automated reading).
- Matching reads product titles, not photos: a result titled only "Romy tote" in another colour can still be listed; check the photo when it says "colour not stated".
- Delivery fees are filled in only where a shop's own page confirmed them; others show "delivery ?" until you enter them. Customs is an estimate with one clothing rate. Delivery country is the Czech Republic only.
- Only the single best discount code is applied (no stacking).
- Alerts are emails; no push notifications.

## Next (ideas, not built)
- Use it away from home: hosting and a real login.
- More shops' wishlists.
- Customs duty per product type (shoes, bags), and a choice of delivery country.
- Delivery fees for more shops.

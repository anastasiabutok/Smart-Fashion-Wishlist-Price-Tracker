# Price Tracker (MVP 1)

Mobile-first web app (installable PWA) that compares one item across shops, applies your best discount code and sorts shops from cheapest. Spec: `SPEC.md`.

## Run
Requires Node 22.5+ (uses built-in `node:sqlite`, no npm install needed).

    npm start        # http://localhost:3000 (PORT, DB_PATH env vars optional)
    npm test

On a phone on the same Wi-Fi open `http://<computer-ip>:3000` and use "Add to Home Screen".

### Start automatically on a Mac
The app can run as a login service (launchd agent), so it starts when you log in and restarts if it stops. The service file is `~/Library/LaunchAgents/local.price-tracker.plist` (it runs `node --no-warnings --env-file-if-exists=.env src/server.js` in this folder); its output goes to `~/Library/Logs/price-tracker.log`. Because this folder is in Downloads, macOS asks once to let `node` access the Downloads folder.

    launchctl kickstart -k gui/$(id -u)/local.price-tracker   # restart (after a code change or a new .env)
    launchctl bootout gui/$(id -u)/local.price-tracker        # stop it until the next login
    launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.price-tracker.plist   # start it again

While the service runs, `npm start` cannot also use port 3000. To remove auto-start for good, stop it and delete the .plist file.

### More shops in "Compare prices" (Google Shopping)
Zalando and Answear are searched directly. Many more shops (Farfetch, Mytheresa, Vitkac…) come from Google Shopping for the Czech Republic through [SerpApi](https://serpapi.com) (free: 250 searches a month; one search per "Compare prices" click, two when the first finds nothing). Create a free SerpApi account, copy `.env.example` to `.env` and put your key after `SERPAPI_KEY=`, then restart `npm start`. `.env` stays on your computer and is never committed. Without a key the app works as before. Google often gives only a link to its own product page; clicking such a shop in Compare prices opens the shop's own page instead (the app looks it up on Google's page for that product: one search per product, only when clicked), and "add to item" saves the shop's link.

### Target-price emails (Resend)
On a product, set a target price and your email ("Email me at" is shared by all your targets). When a shop you can buy from is at or below the target after a wishlist send, a price update or adding a shop, the app emails you once; it emails again only if the price falls further, or after it went back above the target. Sold-out shops never count. Emails go through [Resend](https://resend.com) (free: 3,000 a month): create a free account with the email address you want alerts at, create an API key, put it after `RESEND_API_KEY=` in `.env`, and restart the app. Without your own domain, Resend only delivers to your account's own address, so use that address in the app. Without a key the target and its "at target" label still work, just no emails.

### Watch list and weekly email (Alerts page)
- Star up to 10 products ("☆ Watch other shops" on a product). While the app runs, each is compared across all shops every 2 days (a few per hour, one or two Google searches each). You get an email when another shop's delivered price is more than 3 % below what you can buy it for now, or reaches your target; the same offer is not emailed twice. Checks stop while fewer than 40 Google searches are left that month, so you keep some for your own clicks. Clicking Compare prices on a starred product counts as its check. The Items page has filters "★ Watched in other shops" and "Cheaper in another shop".
- Weekly email (on by default, switch off on the Alerts page): products at least 20 % cheaper than a week before, and products newly on sale by 20 % or more (each sale once). The first one comes a week after it starts; a week with nothing new sends nothing.
- Both need the email address and the Resend key (see above); results show in the app without them. Links in the emails point to `APP_URL` (default http://localhost:3000).

## Known limits (MVP 1)
- Paste a product link and the app tries to fill in name, brand, colour, sizes, price and photo (works on pages that expose standard product data, e.g. Zalando; may fail on shops that block automated requests, then fill in by hand). Shops needing a login (Zalando Lounge, BestSecret) cannot be read this way.
- Whole wishlist: install the browser extension in `extension/` (see its README), open your wishlist, click it. On Zalando, Answear and Shopbop (My Hearts) the extension reads brand, name, price and photo (on Zalando and Answear also colour and your chosen size) from the wishlist cards; Shopbop's dollar prices are converted to CZK and count as changed only when the dollar price changes, so the shop is not asked for each product. Only products on the wishlist itself are sent (cards with a "remove from wishlist" button); recently viewed or suggested products never are, and a page without a wishlist sends nothing. Sending again updates the price of products already in your list (this builds the price history). Afterwards the extension lists products from that shop's wishlist that are no longer on it and removes them only if you click Remove; shops you added by hand for comparison, and wishlist products the shop shows as unavailable, are never offered. When the app runs somewhere other than localhost, add its address to `host_permissions` in the manifest.
- Import page: paste many links at once, each becomes an item.
- On an item, paste a link from another shop to add it as a source; the price is read, and the match is flagged "uncertain" if brand, name or colour differ. Search links per shop are provided (Google site search), the app does not search shops by itself.
- Daily price check: the extension opens each wishlist you sent before once a day in a background tab (Chrome must be open and you signed in to the shop) and saves today's prices, which also sends target-price emails. It removes nothing on its own. Other shops' prices are entered by hand or added from Compare prices; no push notifications yet.
- Profiles are a name, not a login: anyone who types the same name sees that profile. Add real auth before hosting it publicly.
- A link priced in another currency (e.g. Shopbop in USD) is converted to CZK once, when added, at the Czech National Bank's daily rate. Shipping, customs and card fees are not included. If no rate is available the price is left for you to enter by hand. Prices typed by hand are treated as CZK.
- Only the single best discount code is applied (no stacking).
- Same item at two shops: the app suggests products that may be the same item (same brand, a shared model name such as "Perry" or "Brooklyn 39", colours that do not clash) on a "Same item?" page linked from Items. "Same item" combines them into one product with both shops' prices and history; "Not the same" hides the pair for good. Nothing is combined without your click.
- Compare prices: every product has a "Compare prices" button. It lists all shops that have the item, cheapest first: the shops already on the product plus what one search on Zalando and Answear finds (brand + model name; a different model number such as Brooklyn 26 vs 39, or a clashing colour, is not a match). The same model in other colours is listed apart. "add to item" saves a found shop's price on the product. The list is sorted by the price delivered to the Czech Republic: the shop's delivery fee (Google's figure for that offer, the shop's own rule, or what you entered) and, for shops outside the EU, an estimate of customs duty (€3 per item up to €150 since July 2026, about 12 % above), 21 % import VAT and the courier's clearance fee. "delivery ?" means the fee is not known; enter it on the Delivery page, which also lists what the app knows per shop with a link to the shop's delivery page.
- Other shops: the app only searches Zalando and Answear itself. AboutYou, Mytheresa, Net-a-Porter and SSENSE forbid automated search in their robots.txt, and Farfetch, Net-a-Porter, SSENSE and LuisaViaRoma block the app. "Open on Lyst" opens Lyst, which lists the item at many of those shops, in your own browser; paste a cheaper shop's link into the link field. Lyst's terms do not allow the app to read Lyst automatically; that needs the official Lyst API (requested). A pasted link from any shop is added under its web address; when a shop blocks reading the page, type the price in "Add a shop", where the link is filled in.

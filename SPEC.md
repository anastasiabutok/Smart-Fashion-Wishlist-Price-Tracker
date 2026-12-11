# Price Tracker: spec

Source: Anastasia's PRD "Smart Fashion Wishlist & Price Tracker". This file is the build brief for Claude Code: the original MVP 1 brief, then the scope of each later stage. What is built today is described in `README.md`.

## Goal
Save time. Finding the best price costs the user up to 10 hours a week. The app answers "where is this item cheapest right now?" for any item she finds, keeps her wishlists from several shops in one place, and tells her when a price is worth acting on.

## Rules
- Code and UI labels in English (Czech UI text possibly later).
- Prices are compared in CZK. Other currencies are converted at the Czech National Bank's daily rate; no rate means no price, never a guess.
- Code rules: skipped when expired, minimum order not met, or shop does not match.
- Worked example: 6,138 CZK with a 22% code (min order 1,499) is 4,787.64 CZK.
- Respect the shops: no reading of pages a shop's robots.txt or terms forbid, no working around blocks; when a shop says "slow down", stop.
- Nothing is removed or combined without the user's click. Keys stay in the private `.env` and are never shown or committed.

## MVP 1: manual price tracker (done, November 2026)
The original brief:
1. Add an item: pasted link, typed name, or (later) shared screenshot.
2. Each item has several shop sources: shop, URL, price, currency, date the price was read.
3. Shops have a type: `public` (server can look up, e.g. Zalando, Answear, AboutYou) or `gated` (needs her login, e.g. Zalando Lounge, BestSecret). Gated shops show "not checked yet" until a price is typed in.
4. Discount codes: shop (or all), % or fixed amount, minimum order, valid from/to, can be combined (v1: only the best single code is applied).
5. Final price after the best valid code per source. Sources sorted from cheapest final price upward. Cheapest highlighted.
6. Each price shows its age ("2 days ago").
7. Product card: photo, price, trend over time, available sizes, list of shops with prices (sorted cheapest first).
8. Optional target price per item, set by hand (no global rule). Badge "at or below target".
9. Mobile first, installable (PWA). Separate profiles per user (her mother may use it).

Out of scope for MVP 1 (later stages took up most of it): push notifications, wishlist sync, browser extension, automatic price checks, screenshot reading.

## MVP 2: wishlist sync (done, December 2026)
- A browser extension sends a whole wishlist (Zalando, Answear, Shopbop) from the wishlist cards, without opening each product page. Only products on the wishlist, never "recently viewed".
- Sending again records today's prices (history) and offers to remove products no longer on the wishlist.
- Stock and sale from the cards: sold out (never the cheapest), last piece, the shop's usual price.
- Once a day the extension sends the wishlists again in a background tab.

## MVP 3: compare across shops (done, December 2026)
- Suggest when two products in the list are the same item at two shops; combine only on confirmation.
- "Compare prices" lists every shop that has the item, cheapest first: Zalando and Answear searched directly, many more shops through Google Shopping (SerpApi) for the Czech Republic.
- Only the same item counts: same brand, model name and number, colour that does not clash, and the same version (size, material, bag style); the rest is shown as similar or other colours.
- Total cost, not just the price (noted by Anastasia Butok on 2026-12-07): delivery fee, and for shops outside the EU customs duty, import VAT and the courier's fee; sorted by that total. Shops' fees only where their own delivery page confirmed them; customs is an estimate.

## MVP 4: organise and alert (done, December 2026)
- Items page grouped by category and shop, with filters (on sale, cheaper in the last 2 days, last piece, at target, watched) and sorting.
- Email alerts (Resend): target price reached; a watched item cheaper at another shop; a weekly email of 20 % drops and new sales.
- Watch list of up to 10 products compared automatically.
- Stay within the free Google Shopping plan (250 searches a month): one search per click, results kept 7 days, a monthly budget of 150 for the watch list.

## Next (ideas, not started)
- Use it away from home: hosting and real authentication (profiles are only names today).
- More shops' wishlists.
- Delivery to a chosen country (setting in the profile, default Czech Republic); customs duty per product type (shoes, bags) instead of one clothing rate; delivery fees for more shops.
- Screenshot reading; push notifications.

## Open risk (from the start) and what was learned
Whether the same item can be matched reliably across shops, and whether public shop pages can be read at all.
- Matching works from brand, model name, number, style code, colour and version; uncertain matches are marked and the user confirms. It reads titles, not photos, so a title without a colour can still be the wrong colour.
- Many shops cannot be read directly (robots.txt or blocking); Google Shopping covers them, within a monthly search budget.

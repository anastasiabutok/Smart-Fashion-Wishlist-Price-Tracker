# Browser extension (desktop Chrome)

Sends the products on your shop wishlist to the Price Tracker app.

Install: Chrome > Extensions > turn on Developer mode > Load unpacked > choose this `extension` folder. After a code change, click the reload arrow on its card.
Use: open your wishlist in the shop (you are logged in there), click the extension, enter the app address and your profile name once, click "Send products on this page".

Only products on the wishlist itself are sent: a product card counts only if it has the shop's "remove from wishlist" button. Products you only viewed ("recently viewed") or that the shop suggests are never sent, and a page without a wishlist sends nothing.

The extension reads brand, name, colour, current price, your chosen size and the photo from the wishlist cards, so the app does not open each product page (shops block that after a few pages). Your shop password never leaves the browser. Card layouts are in `collect.js`; Zalando, Answear and Shopbop ("My Hearts", shopbop.com/my-hearts) have been checked against real wishlist pages. Shopbop prices are in dollars and converted to CZK at the Czech National Bank's rate; a price counts as changed only when the dollar price changes. Shopbop cards show no colour or size. Wishlist products the shop shows as unavailable without a product page cannot be imported.

Sending again: products already in the app get today's price (price history and trend). Then the extension lists products from this shop's wishlist that are in the app but no longer on the wishlist, and removes them only when you click Remove. Shops you added by hand to compare prices, and unavailable wishlist products, are never offered for removal.

Daily check: once you have sent a wishlist with the button, the extension remembers its address and, once a day while Chrome is open, opens it in a background tab, reads it the same way, saves today's prices in the app (this also sends target-price emails) and closes the tab. If Chrome was closed, or the app was not running, it checks within an hour of the next chance. It never removes anything: products no longer on the wishlist are only counted in the popup, so open the wishlist and click Send to review them. If far fewer products than usual load, that count is skipped. Turn it off with "Check my wishlists every day" in the popup; "Check now" runs it at once. You need to stay signed in to the shop in Chrome.

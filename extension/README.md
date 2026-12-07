# Browser extension (desktop Chrome)

Sends the products on your shop wishlist to the Price Tracker app.

Install: Chrome > Extensions > turn on Developer mode > Load unpacked > choose this `extension` folder. After a code change, click the reload arrow on its card.
Use: open your wishlist in the shop (you are logged in there), click the extension, enter the app address and your profile name once, click "Send products on this page".

Only products on the wishlist itself are sent: a product card counts only if it has the shop's "remove from wishlist" button. Products you only viewed ("recently viewed") or that the shop suggests are never sent, and a page without a wishlist sends nothing.

The extension reads brand, name, colour, current price, your chosen size and the photo from the wishlist cards, so the app does not open each product page (shops block that after a few pages). Your shop password never leaves the browser. Card layouts are in `collect.js`; Zalando and Answear have been checked against real wishlist pages. Wishlist products the shop shows as unavailable without a product page cannot be imported.

Sending again: products already in the app get today's price (price history and trend). Then the extension lists products from this shop's wishlist that are in the app but no longer on the wishlist, and removes them only when you click Remove. Shops you added by hand to compare prices, and unavailable wishlist products, are never offered for removal.

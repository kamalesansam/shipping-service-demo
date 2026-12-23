# Shipping service demo

**Goal.** Show, in under a minute and without private data, how a service takes a shop order to the courier and the printers, and what it does when messages repeat, are faked or fail.

**Phone, 390 px.** The page opens on Parcels. At rest: what this is and what to try, four tabs, a pincode and a courier to choose, Place order. Then one card per webhook with its steps waiting, a card for the printed pages, and the parcel list. Pressing Place order fills in the steps.

**Laptop, 1280 px.** The fields and the button share one row. The three cards stand side by side, with the parcel list under them.

**States.** Steps: waiting, working, done, done earlier, failed, not needed, not reached. Orders: shipped, not served, waiting for a retry. Parcels: none yet, printing, printed, not finished. Reprints: asked twice, sent, failed. Webhooks: none yet, 200, 401, 500. Rates: two prices, not served, courier not answering. Offline does not apply: the page makes no requests after it loads.

**Motion.** None but the 1 px button hover. The steps change as text, for about 4 s.

**Budget.** Script under 15 KB gzipped, no images on the page.

**Acceptance.**
1. A visitor can place an order and follow both webhooks to a printed label and sticker, with a mouse, a finger or a keyboard alone.
2. The same webhooks sent again ship and print nothing (tested).
3. A changed body or a wrong signature is refused, by a real HMAC-SHA256 check with a visible sample key (tested).
4. A pincode the courier does not serve is saved, and the shop is told to stop. After four kinds of courier failure, a retry does only what is missing (tested).
5. Checkout rates come back for a served pincode, none for one that is not served, and a 503 while the courier is silent (tested).
6. The page says what works, what is simulated, what was rebuilt, and which parts are off by default in the real service.
7. No employer, store, courier, price, pincode or endpoint from the real service anywhere in the repository.
8. No sideways scroll from 320 to 1280 px; targets at least 44 px; no console errors.

**Out of scope.** Sign-in, saving, unpaid and cash orders, cancelled orders, a courier's own label format, real printing.

**Decisions taken.**
- The second message starts when the first run ends. In the real service the two can overlap.
- The visitor presses the button that sends a failed webhook again. A real store does it by itself.
- Sample pincodes start with 0, which no real pincode does.

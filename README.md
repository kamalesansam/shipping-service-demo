# Shipping service demo

Place a shop order and follow it to a courier's label. Then repeat a message, fake one, or take the courier offline.

**Live:** https://kamalesansam.github.io/shipping-service-demo/

A shop sends a signed message, called a webhook, when an order is paid. A service checks it, asks the courier for a shipment, books the pickup and prints the label. This demo shows how a private service for a Shopify store does that. The layout and the rules follow it. The code was written again for this demo, and the prices, pincodes, addresses and key are invented.

- **Working:** the HMAC-SHA256 signature check, one shipment and one print per order however often a webhook comes, retries that do only what is missing, reprints, the pickup day and the checkout rates (`src/logic.js`, tested).
- **Simulated:** the shop, the courier and the printers. A real shop sends a failed webhook again by itself. Here you press a button.
- **Off by default in the real service:** by default it only prints, once another app has shipped the order. Making the shipment itself, which this demo shows, is an option. So is the Express rate.

Try this: set the courier to "Ships, but its reply is lost" and place an order. Then send the webhook again. The service finds the shipment that was already made and does not make a second one.

Built with AI coding agents under my review.

```bash
npm test     # signatures, repeats, retries, printing and rates
npm start    # http://localhost:5191
```

Plain HTML, CSS and JavaScript. No build step, no dependencies, no requests after the page loads. Fonts: Poppins and Open Sans (SIL Open Font License).

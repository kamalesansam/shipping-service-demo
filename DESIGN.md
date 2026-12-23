# DESIGN.md: shipping service demo

**The rule for this page.** By Sam's decision of 23 Dec 2026, his work demos follow the layout, type, colours and spacing of the private project they stand for, and are exempt from the one-look-per-project rule. This one follows the office page where staff watch parcels, and the service's own admin view. Its mark, names, data and code are its own.

## Colour
`--page` #f7f6f3, `--ink` #383f43 for text, lines and chosen states, `--action` #ff9900 the one main button of each tab only, `--card` #fdfdfc cards and fields. Lines and quiet text are mixes of ink and page. Ink on page 9.9:1, ink on action 5.0:1.

## Type
Poppins 700 for headings, order numbers and prices, Open Sans 400 and 600 for the rest: 45 KB, self-hosted, OFL. Text 15 px, fields 16 px, small 13 px, headings 17 and 22 px. No figure on the page ticks, so Poppins may carry static numbers.

## Layout
Spacing 4, 8, 12, 16, 24, 48. Page 1360 px at most. Four tabs. Parcels: the order form, one card per webhook and one for the printed pages, then the parcel list with a large order number and a cell for each page. Shipments, Webhooks and Checkout rates use the same rows. Under 1100 px the pages card takes its own row, under 960 px list rows stack, under 640 px everything is one column. Square corners. No shadows.

## State marks
Every state has a mark and a word side by side, and no colour: an empty box for waiting, a heavy outline for working, a solid box for done, a bar for failed.

## Kept different on purpose
- The order form and the step cards are the demo's own. The real service has no such screen.
- Focus is a 3 px ink outline, field borders are darker and targets are 44 px, so the demo meets WCAG AA.

## Motion
Buttons move 1 px on hover. Steps change as text, 0.4 s apart, about 4 s in all. On a phone the page scrolls to the steps when an order is placed. Reduced motion: buttons stay still and the scroll is instant.

## Accessibility
Tabs follow the ARIA tab pattern with arrow keys. Every action works from the keyboard. The start and the outcome of an order, a reprint, a refusal and the rates are announced once; the single steps are not. When a list redraws, focus stays on the same button. If that button is gone, focus moves to the heading above it or to the open tab. A reprint needs a second press, and a double click counts as one.

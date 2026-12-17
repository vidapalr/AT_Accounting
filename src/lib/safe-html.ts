/**
 * Author: Ravi Shanker Vidapalapati
 * Created (17 Dec 2026, review D17 "security alerts"): the cleaning of a Word document's HTML before it is shown in a
 * preview, moved out of document-preview.ts unchanged so it can be tested on its own. sanitize-html was updated from
 * 2.18.2 to 2.19.0 (and launder from 1.7.2 to 1.7.3) for the alerts of 17 Dec 2026; the tests in
 * tests/safe-html.test.mjs check that scripts, event handlers, styles, links and non-image data stay out.
 */
import sanitizeHtml from "sanitize-html";

export function cleanWordHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      "p", "br", "strong", "b", "em", "i",
      "u", "s", "h1", "h2", "h3", "h4",
      "ul", "ol", "li", "table", "thead",
      "tbody", "tr", "td", "th", "blockquote",
      "div", "span", "img",
    ],
    allowedAttributes: {
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan"],
    },
    allowedSchemes: [],
    allowedSchemesByTag: {
      img: ["data"],
    },
    allowedStyles: {},
  });
}

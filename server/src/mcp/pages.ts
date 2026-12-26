// The connector's few pages (oauth.ts), written by the server: no script, nothing loaded, and never shown inside another site.

import { randomToken } from '../crypto.ts';

/** HTML that is safe to put in a page as it is. Only `html` makes it. */
export class Html {
  constructor(readonly text: string) {}
}

const escape = (value: string): string => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A template whose values are escaped, except HTML made the same way. */
export function html(parts: TemplateStringsArray, ...values: (string | number | Html | Html[])[]): Html {
  const show = (value: string | number | Html | Html[]): string => (Array.isArray(value) ? value.map((v) => v.text).join('') : value instanceof Html ? value.text : escape(String(value)));
  return new Html(parts.reduce((out, part, i) => out + show(values[i - 1]!) + part));
}

const STYLE = `
:root { color-scheme: light dark; }
body { font: 16px/1.5 system-ui, sans-serif; margin: 0; display: grid; place-items: center; min-height: 100vh; background: Canvas; color: CanvasText; }
main { box-sizing: border-box; width: 100%; max-width: 30rem; padding: 1.5rem; }
h1 { font-size: 1.4rem; line-height: 1.25; }
ul { padding-left: 1.2rem; } li { margin: .4rem 0; }
.buttons { display: flex; flex-wrap: wrap; gap: .6rem; margin: 1.2rem 0; }
button, .button { font: inherit; padding: .5rem 1.1rem; border: 1px solid GrayText; border-radius: 6px; background: transparent; color: inherit; text-decoration: none; cursor: pointer; }
.primary { background: #1a5fb4; border-color: #1a5fb4; color: #fff; }
:focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
.note { font-size: .875rem; }`;

export function page(title: string, body: Html, status = 200, options: { formAction?: string } = {}): Response {
  const nonce = randomToken(16);
  const text = html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} - Golem Docs</title><style nonce="${nonce}">${new Html(STYLE)}</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`.text;
  return new Response(text, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': `default-src 'none'; style-src 'nonce-${nonce}'; form-action ${options.formAction ?? "'self'"}; base-uri 'none'; frame-ancestors 'none'`,
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      // Not no-referrer: a form would then be sent with `Origin: null` and refused.
      'referrer-policy': 'same-origin',
      'x-robots-tag': 'noindex',
    },
  });
}

# zoho-turnstile

Drop-in Cloudflare Turnstile spam protection for Zoho Form HTML exports.

```html
<script src="https://unpkg.com/zoho-turnstile@1.1.0/zoho-turnstile.js"></script>
<script>
  document.addEventListener('DOMContentLoaded', function () {
    ZohoTurnstile.init({ siteKey: 'YOUR_SITE_KEY' });
  });
</script>
```

## Install

**CDN (recommended)**
```html
<script src="https://unpkg.com/zoho-turnstile@1.1.0/zoho-turnstile.js"></script>
```

**npm**
```bash
npm install zoho-turnstile
```

## Documentation

Full setup guide, options reference, Worker deployment and troubleshooting:  
👉 [dev.to/sillycoder/adding-cloudflare-turnstile-to-zoho-form-html-exports-2129](https://dev.to/sillycoder/adding-cloudflare-turnstile-to-zoho-form-html-exports-2129)

## Quick start

Add to your Zoho form export's `index.html`:

```html
<head>
  <link href="css/form.css" rel="stylesheet">
  <script src="js/validation.js"></script>
  <script src="https://unpkg.com/zoho-turnstile@1.1.0/zoho-turnstile.js"></script>
</head>

<!-- your Zoho form HTML -->

<script>
  var zf_MandArray = [...];
  var zf_FieldArray = [...];
  var isSalesIQIntegrationEnabled = false;
  var salesIQFieldsArray = [];

  document.addEventListener('DOMContentLoaded', function () {
    ZohoTurnstile.init({
      siteKey: 'YOUR_SITE_KEY'
    });
  });
</script>
```

> The `DOMContentLoaded` wrapper ensures the library has fully executed before `init` is called, regardless of the host environment (e.g. Shopify, WordPress).

## Options

| Option | Type | Required | Default | Description |
|--------|------|----------|---------|-------------|
| `siteKey` | string | ✅ | — | Cloudflare Turnstile Site Key |
| `verifyUrl` | string | — | `null` | Cloudflare Worker URL for server-side verification |
| `theme` | string | — | `'light'` | `'light'` \| `'dark'` \| `'auto'` |
| `size` | string | — | `'normal'` | `'normal'` \| `'compact'` \| `'flexible'` |
| `errorMessage` | string | — | `'Please complete the security check...'` | Blocked submission message |
| `widgetErrorMessage` | string | — | `'The security check could not load...'` | Shown when Turnstile itself errors |
| `containerId` | string | — | `null` | Custom element ID to render widget into |
| `onSuccess` | function | — | `null` | Fired when token is issued |
| `onError` | function | — | `null` | Fired on Turnstile error (receives the error code) |
| `onExpire` | function | — | `null` | Fired when token expires |
| `showStatus` | boolean | — | `true` | Show a success or error box above the form when the page loads with `?zf_status=` |
| `redirectBack` | boolean | — | `false` | Client-only mode: tell Zoho to send visitors back to this page with `?zf_status=success` (fills `zf_redirect_url` if empty) |
| `successMessage` | string | — | `'Thank you. Your message has been sent.'` | Text of the success box |
| `statusMessages` | object | — | see source | Error box text per `zf_error` code: `missing_token`, `token_invalid`, `submission_failed`, `invalid_request`, `server_misconfigured`, `unknown` |
| `friendlyErrors` | boolean | — | `true` | Replace Zoho's "Invalid value" with clear field messages |
| `requiredMessage` | string | — | `'{label} is required.'` | Message for an empty required field |
| `invalidMessages` | object | — | see source | Message per Zoho field type (`c2` number, `c3` currency, `c4` date, `c5` email, `c6` URL, `c7` phone, `c9` month/year) |

## Methods

```js
ZohoTurnstile.init(options)   // initialise
ZohoTurnstile.reset()         // reset the widget
ZohoTurnstile.getToken()      // get current token string
```

## Modes

**Client-only** — blocks submissions with no token. No backend required.

```js
document.addEventListener('DOMContentLoaded', function () {
  ZohoTurnstile.init({ siteKey: 'YOUR_SITE_KEY' });
});
```

**Full verification** — verifies token server-side via a Cloudflare Worker before forwarding to Zoho.

```js
document.addEventListener('DOMContentLoaded', function () {
  ZohoTurnstile.init({
    siteKey:   'YOUR_SITE_KEY',
    verifyUrl: 'https://your-worker.workers.dev'
  });
});
```

With `verifyUrl` set, the library points the form's `action` at the Worker. The Worker ([`worker.js`](worker.js)) checks the token with Cloudflare, then forwards the submission to Zoho and redirects back with `?zf_status=success` or `?zf_status=error&zf_error=<reason>`.

Worker variables (Settings → Variables and Secrets):

| Name | Type | Value |
|------|------|-------|
| `ZOHO_FORM_URL` | Text | The `htmlRecords/submit` URL from your Zoho export |
| `TURNSTILE_SECRET_KEY` | Secret | Your Turnstile Secret Key |
| `ALLOWED_HOSTNAMES` | Text (optional) | Comma-separated hostnames the token must come from |

> Zoho's own submit URL still accepts direct posts. A bot that already knows that URL can skip the Worker. Turnstile stops bots that use your page.

See the [full documentation](https://dev.to/sillycoder/adding-cloudflare-turnstile-to-zoho-form-html-exports-2129) for step-by-step Worker setup.

## Styling

The library adds `.zt-status`, `.zt-status--success`, `.zt-status--error` and `#zt-error`. Override them in your own CSS. [`demo/`](demo/) shows a full restyle of a Zoho export (put your own form's submit URL in its `action`).

## Testing

Use Cloudflare's official test keys during development:

| Behaviour | Site Key |
|-----------|----------|
| Always passes | `1x00000000000000000000AA` |
| Always blocks | `2x00000000000000000000AB` |
| Forces interactive challenge | `3x00000000000000000000FF` |

> Your production sitekey is registered to a specific domain and will fail on `localhost` or `file://`. Use the test keys above during local development.

## License

MIT © [SillyCoder]
/**
 * worker.js — Cloudflare Worker for zoho-turnstile "full verification" mode.
 *
 * Flow: browser form POST → this Worker → Turnstile siteverify → Zoho Forms.
 * The visitor is then redirected back to the form page with
 *   ?zf_status=success                 or
 *   ?zf_status=error&zf_error=<reason>
 *
 * Environment variables (Worker → Settings → Variables and Secrets):
 *   ZOHO_FORM_URL         (Text)   the htmlRecords/submit URL from your Zoho export
 *   TURNSTILE_SECRET_KEY  (Secret) your Turnstile Secret Key
 *   ALLOWED_HOSTNAMES     (Text, optional) comma-separated hostnames the token
 *                          must have been issued on, e.g. "example.com,www.example.com"
 *
 * @license MIT
 */

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const FIELD_NAME = 'cf-turnstile-response';

export default {
    async fetch(request, env) {
        if (request.method !== 'POST') {
            return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
        }

        const referer = request.headers.get('Referer');

        if (!env.ZOHO_FORM_URL || !env.TURNSTILE_SECRET_KEY) {
            console.error('Missing ZOHO_FORM_URL or TURNSTILE_SECRET_KEY');
            return redirect(referer, 'error', 'server_misconfigured', 500);
        }

        let formData;
        try {
            formData = await request.formData();
        } catch (err) {
            return redirect(referer, 'error', 'invalid_request', 400);
        }

        const token = formData.get(FIELD_NAME);
        if (!token) {
            return redirect(referer, 'error', 'missing_token', 400);
        }

        const verified = await verifyTurnstile(
            token,
            request.headers.get('CF-Connecting-IP'),
            env
        );
        if (!verified) {
            return redirect(referer, 'error', 'token_invalid', 403);
        }

        // Don't pass the Turnstile token on to Zoho.
        formData.delete(FIELD_NAME);

        try {
            const res = await fetch(env.ZOHO_FORM_URL, {
                method: 'POST',
                body: formData,
                redirect: 'follow',
            });
            if (!res.ok) {
                console.error('Zoho responded with HTTP ' + res.status);
                return redirect(referer, 'error', 'submission_failed', 502);
            }
        } catch (err) {
            console.error('Zoho request failed: ' + err);
            return redirect(referer, 'error', 'submission_failed', 502);
        }

        return redirect(referer, 'success', null, 200);
    },
};

async function verifyTurnstile(token, ip, env) {
    try {
        const body = { secret: env.TURNSTILE_SECRET_KEY, response: token };
        if (ip) body.remoteip = ip;

        const res = await fetch(SITEVERIFY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const data = await res.json();
        if (data.success !== true) {
            console.warn('Turnstile rejected token: ' + JSON.stringify(data['error-codes'] || []));
            return false;
        }

        if (env.ALLOWED_HOSTNAMES) {
            const allowed = env.ALLOWED_HOSTNAMES.split(',').map((h) => h.trim().toLowerCase());
            if (!allowed.includes(String(data.hostname || '').toLowerCase())) {
                console.warn('Token issued on unexpected hostname: ' + data.hostname);
                return false;
            }
        }
        return true;
    } catch (err) {
        console.error('Turnstile verification failed: ' + err);
        return false;
    }
}

/**
 * Send the visitor back to the form page with a status in the query string.
 * Without a usable Referer (privacy settings, direct POST) fall back to JSON.
 */
function redirect(referer, status, reason, fallbackStatus) {
    let url;
    try {
        url = referer ? new URL(referer) : null;
    } catch (err) {
        url = null;
    }

    if (!url) {
        const payload = { status };
        if (reason) payload.error = reason;
        return new Response(JSON.stringify(payload), {
            status: fallbackStatus,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    url.searchParams.set('zf_status', status);
    if (reason) url.searchParams.set('zf_error', reason);
    else url.searchParams.delete('zf_error');
    return Response.redirect(url.toString(), 302);
}

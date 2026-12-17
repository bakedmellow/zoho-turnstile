/**
 * zoho-turnstile.js
 * =================
 * Drop-in Cloudflare Turnstile protection for Zoho Form HTML exports.
 *
 * Usage:
 *   <script src="zoho-turnstile.js"></script>
 *   <script>
 *     document.addEventListener('DOMContentLoaded', function () {
 *       ZohoTurnstile.init({
 *         siteKey:   'YOUR_CLOUDFLARE_SITE_KEY',
 *         verifyUrl: 'https://your-worker.workers.dev', // optional but recommended
 *         theme:     'light',                           // 'light' | 'dark' | 'auto'
 *         size:      'normal',                          // 'normal' | 'compact' | 'flexible'
 *       });
 *     });
 *   </script>
 *
 * @version 1.1.0
 * @license MIT
 */

(function (global) {
    'use strict';

    // ── Constants ──────────────────────────────────────────────────────────────
    var TURNSTILE_CDN = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    var WIDGET_ID = 'zt-widget-wrap';
    var ERROR_ID = 'zt-error';
    var FIELD_NAME = 'cf-turnstile-response';
    var STATUS_ID = 'zt-status';

    // ── Default config ─────────────────────────────────────────────────────────
    var defaults = {
        siteKey: '',
        verifyUrl: null,
        theme: 'light',
        size: 'normal',
        errorMessage: 'Please complete the security check before submitting.',
        widgetErrorMessage: 'The security check could not load. Please refresh the page and try again.',
        containerId: null,   // optional — override where widget is injected
        onSuccess: null,     // callback(token) when Turnstile issues a token
        onError: null,       // callback(errorCode) on Turnstile error
        onExpire: null,      // callback() when token expires

        // Same-page result message (reads ?zf_status=success|error&zf_error=...)
        showStatus: true,
        redirectBack: false, // client-only mode: ask Zoho to send visitors back to this page
        successMessage: 'Thank you. Your message has been sent.',
        statusMessages: {
            missing_token: 'The security check was not completed. Please complete it and try again.',
            token_invalid: 'The security check expired or failed. Please complete it again and resubmit.',
            submission_failed: 'Your message could not be delivered. Please try again in a few minutes.',
            invalid_request: 'Something went wrong with the form. Please refresh the page and try again.',
            server_misconfigured: 'The form is not set up correctly. Please contact us another way.',
            unknown: 'Something went wrong. Please try again.',
        },

        // Replace Zoho's generic "Invalid value" with clear field messages
        friendlyErrors: true,
        requiredMessage: '{label} is required.',
        invalidMessages: {
            c2: 'Enter a whole number for {label}.',
            c3: 'Enter a valid amount for {label}.',
            c4: 'Enter a valid date for {label}.',
            c5: 'Enter a valid email address, like name@example.com.',
            c6: 'Enter a valid web address, like https://example.com.',
            c7: 'Enter a valid phone number, using digits only.',
            c9: 'Enter a valid month and year for {label}.',
        },
        invalidMessage: 'Check {label}. The value is not valid.',
    };

    // ── Internal state ─────────────────────────────────────────────────────────
    var cfg = {};
    var form = null;
    var _widgetId;
    var _submitting = false;

    // ── Public API ─────────────────────────────────────────────────────────────
    var ZohoTurnstile = {

        /**
         * Initialise the library. Call once after the DOM is ready.
         * @param {Object} options — see defaults above
         */
        init: function (options) {
            cfg = _merge(defaults, options || {});

            if (!cfg.siteKey) {
                _warn('siteKey is required. Turnstile will not be loaded.');
                return;
            }

            _domReady(function () {
                form = _findForm();
                if (!form) {
                    _warn('No Zoho form found on the page (looked for <form name="form" id="form">).');
                    return;
                }

                if (cfg.verifyUrl) _pointFormAtWorker();
                else if (cfg.redirectBack) _setRedirectBack();

                _injectStyles();
                if (cfg.showStatus) _showStatusFromUrl();
                if (!_injectWidget()) return;
                _patchSubmit();
                _loadTurnstileScript();
            });
        },

        /**
         * Manually reset the Turnstile widget (e.g. after a failed server response).
         */
        reset: function () {
            _submitting = false;
            if (global.turnstile && _widgetId !== undefined) {
                global.turnstile.reset(_widgetId);
            }
        },

        /**
         * Returns the current token value, or empty string if not yet issued.
         */
        getToken: function () {
            if (global.turnstile && _widgetId !== undefined) {
                var t = global.turnstile.getResponse(_widgetId);
                if (t) return String(t).trim();
            }
            var input = form && form.querySelector('input[name="' + FIELD_NAME + '"]');
            return input ? input.value.trim() : '';
        },
    };

    // ── Private ────────────────────────────────────────────────────────────────

    function _loadTurnstileScript() {
        if (global.turnstile) {
            _renderWidget();
            return;
        }
        var s = document.createElement('script');
        s.src = TURNSTILE_CDN + '?render=explicit';
        s.async = true;
        s.defer = true;
        s.onload = function () {
            _renderWidget();
        };
        s.onerror = function () {
            _showError(cfg.widgetErrorMessage);
            _warn('Could not load the Turnstile script from ' + TURNSTILE_CDN);
        };
        document.head.appendChild(s);
    }

    function _renderWidget() {
        var container = document.getElementById(WIDGET_ID);
        if (!container) return;

        _widgetId = global.turnstile.render(container, {
            sitekey: cfg.siteKey,
            theme: cfg.theme,
            size: cfg.size,
            callback: function (token) {
                _hideError();
                if (typeof cfg.onSuccess === 'function') cfg.onSuccess(token);
            },
            'error-callback': function (code) {
                _submitting = false;
                _showError(cfg.widgetErrorMessage);
                _warn('Turnstile error' + (code ? ' ' + code : ''));
                if (typeof cfg.onError === 'function') cfg.onError(code);
                return true; // handled — stops Turnstile logging it again
            },
            'expired-callback': function () {
                _submitting = false;
                if (typeof cfg.onExpire === 'function') cfg.onExpire();
            },
        });
    }

    function _injectWidget() {
        var wrap = _buildWidgetMarkup();

        // 1. Custom container, if provided
        if (cfg.containerId) {
            var custom = document.getElementById(cfg.containerId);
            if (custom) { custom.appendChild(wrap); return true; }
            _warn('containerId "' + cfg.containerId + '" not found. Falling back to the form footer.');
        }

        // 2. Default: inject above the Zoho footer
        var footer = form.querySelector('.zf-fmFooter') || form.querySelector('[class*="fmFooter"]');
        if (!footer) {
            _warn('Could not find .zf-fmFooter to inject widget. Use containerId option to specify a target.');
            return false;
        }
        footer.parentNode.insertBefore(wrap, footer);
        return true;
    }

    function _buildWidgetMarkup() {
        var outer = document.createElement('div');
        outer.style.cssText = 'display:flex;flex-direction:column;align-items:center;padding:8px 0 0 0;';

        var container = document.createElement('div');
        container.id = WIDGET_ID;
        outer.appendChild(container);

        var err = document.createElement('p');
        err.id = ERROR_ID;
        err.setAttribute('role', 'alert');
        err.textContent = cfg.errorMessage;
        outer.appendChild(err);

        return outer;
    }

    function _pointFormAtWorker() {
        // Full verification: the form must post to the Worker, which verifies
        // the token server-side and forwards the submission to Zoho.
        var target = String(cfg.verifyUrl).replace(/\/+$/, '');
        var current = (form.getAttribute('action') || '').replace(/\/+$/, '');
        if (current !== target) {
            if (current) {
                _warn('Form action changed from ' + current + ' to verifyUrl (' + target + '). ' +
                    'Set ZOHO_FORM_URL in your Worker to the original Zoho URL.');
            }
            form.setAttribute('action', target);
        }
        form.setAttribute('method', 'POST');
    }

    function _patchSubmit() {
        // Wrap the existing Zoho onsubmit handler
        var original = form.onsubmit;

        form.onsubmit = function (e) {
            // 0. Block double-clicks while a submission is already on its way
            if (_submitting) {
                e && e.preventDefault();
                return false;
            }

            // 1. Run original Zoho field validation first, so people fix
            //    their fields before being asked about the security check
            if (typeof original === 'function') {
                var ok = original.call(form, e);
                if (ok === false) {
                    if (cfg.friendlyErrors) _improveFieldErrors();
                    e && e.preventDefault();
                    return false;
                }
            }

            // 2. Check Turnstile token is present
            if (!_checkToken()) {
                e && e.preventDefault();
                return false;
            }
            _syncTokenField();

            _clearStatus();
            _submitting = true;
            return true;
        };
    }

    function _syncTokenField() {
        // Make sure the token travels with the form, even when the widget is
        // rendered outside it (containerId).
        var token = ZohoTurnstile.getToken();
        var input = form.querySelector('input[name="' + FIELD_NAME + '"]');
        if (!input) {
            input = document.createElement('input');
            input.type = 'hidden';
            input.name = FIELD_NAME;
            form.appendChild(input);
        }
        input.value = token;
    }

    function _checkToken() {
        if (!ZohoTurnstile.getToken()) {
            _showError();
            return false;
        }
        _hideError();
        return true;
    }

    // ── Same-page status message ──────────────────────────────────────────────

    function _setRedirectBack() {
        var field = form.querySelector('input[name="zf_redirect_url"]');
        if (!field) {
            field = document.createElement('input');
            field.type = 'hidden';
            field.name = 'zf_redirect_url';
            form.appendChild(field);
        }
        if (field.value) return; // respect a URL the site owner set
        var url = _currentUrlWithout(['zf_status', 'zf_error']);
        url += (url.indexOf('?') === -1 ? '?' : '&') + 'zf_status=success';
        field.value = url;
    }

    function _showStatusFromUrl() {
        var params = _queryParams();
        var status = params.zf_status;
        if (status !== 'success' && status !== 'error') return;

        var msg = status === 'success'
            ? cfg.successMessage
            : (cfg.statusMessages[params.zf_error] || cfg.statusMessages.unknown);
        _renderStatus(status, msg);

        // Clean the URL so a refresh doesn't show the message again
        if (global.history && global.history.replaceState) {
            global.history.replaceState(null, '', _currentUrlWithout(['zf_status', 'zf_error']));
        }
    }

    function _renderStatus(status, msg) {
        _clearStatus();
        var box = document.createElement('div');
        box.id = STATUS_ID;
        box.className = 'zt-status zt-status--' + status;
        box.setAttribute('role', status === 'success' ? 'status' : 'alert');
        box.setAttribute('tabindex', '-1');
        box.textContent = msg;
        form.parentNode.insertBefore(box, form);
        if (box.scrollIntoView) box.scrollIntoView({ block: 'center' });
        if (box.focus) box.focus({ preventScroll: true });
    }

    function _clearStatus() {
        var old = document.getElementById(STATUS_ID);
        if (old) old.parentNode.removeChild(old);
    }

    function _queryParams() {
        var out = {};
        var q = (global.location && global.location.search || '').replace(/^\?/, '');
        if (!q) return out;
        q.split('&').forEach(function (pair) {
            var i = pair.indexOf('=');
            var k = decodeURIComponent((i === -1 ? pair : pair.slice(0, i)).replace(/\+/g, ' '));
            var v = i === -1 ? '' : decodeURIComponent(pair.slice(i + 1).replace(/\+/g, ' '));
            out[k] = v;
        });
        return out;
    }

    function _currentUrlWithout(keys) {
        var loc = global.location;
        var kept = (loc.search || '').replace(/^\?/, '').split('&').filter(function (pair) {
            if (!pair) return false;
            var k = decodeURIComponent(pair.split('=')[0]);
            return keys.indexOf(k) === -1;
        });
        return loc.origin + loc.pathname + (kept.length ? '?' + kept.join('&') : '') + (loc.hash || '');
    }

    // ── Friendly field errors ─────────────────────────────────────────────────

    function _improveFieldErrors() {
        var errs = form.querySelectorAll('.zf-errorMessage');
        for (var i = 0; i < errs.length; i++) {
            var p = errs[i];
            if (p.style.display === 'none') continue;
            var name = p.id.replace(/_error$/, '');
            var input = form.querySelector('[name="' + name + '"]') ||
                form.querySelector('[compname="' + name + '"]') ||
                form.querySelector('[name^="' + name + '_"]');
            if (!input) continue;

            var label = _fieldLabel(p);
            var empty = !String(input.value || '').replace(/^\s+|\s+$/g, '');
            var type = input.getAttribute('checktype');
            var msg = empty
                ? cfg.requiredMessage
                : (cfg.invalidMessages[type] || cfg.invalidMessage);
            p.textContent = msg.replace('{label}', label);

            if (input.focus) input.focus();
        }
    }

    function _fieldLabel(errorEl) {
        var wrap = errorEl.closest ? errorEl.closest('.zf-tempFrmWrapper') : null;
        var lbl = wrap && wrap.querySelector('.zf-labelName');
        if (!lbl) return 'This field';
        var text = '';
        for (var i = 0; i < lbl.childNodes.length; i++) {
            if (lbl.childNodes[i].nodeType === 3) text += lbl.childNodes[i].nodeValue;
        }
        text = text.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
        return text || 'This field';
    }

    function _showError(msg) {
        var el = document.getElementById(ERROR_ID);
        if (el) {
            el.textContent = msg || cfg.errorMessage;
            el.style.display = 'block';
        }
    }

    function _hideError() {
        var el = document.getElementById(ERROR_ID);
        if (el) el.style.display = 'none';
    }

    function _injectStyles() {
        if (document.getElementById('zt-styles')) return;
        var style = document.createElement('style');
        style.id = 'zt-styles';
        style.textContent = [
            '#' + ERROR_ID + '{',
            '  display:none;',
            '  text-align:center;',
            '  font:15px Arial,Helvetica,sans-serif;',
            '  color:#f41033;',
            '  margin:8px 0 0 0;',
            '  padding:0;',
            '}',
            '.zt-status{',
            '  margin:0 0 16px 0;',
            '  padding:14px 18px;',
            '  border-radius:12px;',
            '  border:1px solid;',
            '  font:600 16px/1.4 Arial,Helvetica,sans-serif;',
            '}',
            '.zt-status:focus{outline:none;}',
            '.zt-status--success{color:#1b7d45;background:#e9f6ee;border-color:#1b7d45;}',
            '.zt-status--error{color:#a3122a;background:#fbecee;border-color:#a3122a;}',
        ].join('\n');
        document.head.appendChild(style);
    }

    function _findForm() {
        // Zoho exports always use name="form" and id="form"
        return document.getElementById('form') ||
            document.querySelector('form[name="form"]') ||
            document.querySelector('form[action*="zohopublic"]');
    }

    function _merge(base, overrides) {
        var result = {};
        var k;
        for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) result[k] = base[k];
        for (k in overrides) {
            if (!Object.prototype.hasOwnProperty.call(overrides, k)) continue;
            var b = base[k], o = overrides[k];
            result[k] = (_isPlainObject(b) && _isPlainObject(o)) ? _merge(b, o) : o;
        }
        return result;
    }

    function _isPlainObject(v) {
        return v !== null && typeof v === 'object' && !Array.isArray(v);
    }

    function _domReady(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn);
        } else {
            fn();
        }
    }

    function _warn(msg) {
        if (global.console && global.console.warn) {
            global.console.warn('[ZohoTurnstile] ' + msg);
        }
    }

    // ── Export ─────────────────────────────────────────────────────────────────
    global.ZohoTurnstile = ZohoTurnstile;

}(typeof window !== 'undefined' ? window : this));

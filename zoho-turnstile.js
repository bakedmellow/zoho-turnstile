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
 * @version 1.0.3
 * @license MIT
 */

(function (global) {
    'use strict';

    // ── Constants ──────────────────────────────────────────────────────────────
    var TURNSTILE_CDN = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    var WIDGET_ID = 'zt-widget-wrap';
    var ERROR_ID = 'zt-error';
    var FIELD_NAME = 'cf-turnstile-response';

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

                _injectStyles();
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

            // 1. Check Turnstile token is present
            if (!_checkToken()) {
                e && e.preventDefault();
                return false;
            }
            _syncTokenField();

            // 2. Run original Zoho validation
            if (typeof original === 'function') {
                var ok = original.call(form, e);
                if (ok === false) return false;
            }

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
        for (k in overrides) if (Object.prototype.hasOwnProperty.call(overrides, k)) result[k] = overrides[k];
        return result;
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

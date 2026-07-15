/*!
 * JourneyOS tracker v0.1 — /t.js (spec §5.1)
 *
 * Install (GHL funnel/page tracking code, WordPress header, or GTM custom HTML):
 *   <script src="https://go.adviserdigital.com/t.js" async></script>
 *
 * Optional data attributes on the script tag:
 *   data-endpoint="https://go.adviserdigital.com/api/collect"   (default: script origin + /api/collect)
 *   data-consent="granted" | "cookie:NAME=VALUE"                (default: "granted" for v0.1)
 *   data-cookie-domain="example.co.uk"                          (override for co.uk-style registrable domains)
 *
 * Public API: window.aj.track(name, props) | window.aj.identify({email, phone}) | window.aj.token()
 * Never throws into the host page; if consent is not granted it does nothing at all.
 */
(function () {
  try {
    var NAMES = {
      'web.session_started': 1,
      'web.page_viewed': 1,
      'identity.lead_identified': 1,
      'checkout.started': 1
    };

    function noopApi() {
      window.aj = window.aj || {
        track: function () {},
        identify: function () {},
        token: function () { return null; }
      };
    }

    // ---- locate our script tag + config ----
    var script = document.currentScript;
    if (!script) {
      var ss = document.getElementsByTagName('script');
      for (var si = 0; si < ss.length; si++) {
        if (ss[si].src && ss[si].src.indexOf('/t.js') !== -1) { script = ss[si]; break; }
      }
    }
    function attr(n, d) {
      try { var v = script && script.getAttribute(n); return v || d; } catch (e) { return d; }
    }
    function originOf(url) {
      try {
        var a = document.createElement('a');
        a.href = url;
        if (a.protocol && a.host) return a.protocol + '//' + a.host;
      } catch (e) {}
      return location.protocol + '//' + location.host;
    }
    var endpoint = attr('data-endpoint', originOf((script && script.src) || '') + '/api/collect');
    var endpointOrigin = originOf(endpoint);

    // ---- cookies ----
    function getCookie(name) {
      try {
        var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
        return m ? decodeURIComponent(m[1]) : '';
      } catch (e) { return ''; }
    }
    function cookieDomain() {
      var o = attr('data-cookie-domain', '');
      if (o) return o.replace(/^\./, '');
      var h = location.hostname;
      // IP address or single-label host (localhost): no Domain attribute
      if (!h || /^[0-9.]+$/.test(h) || h.indexOf('.') === -1) return '';
      var parts = h.split('.');
      return parts.slice(-2).join('.'); // co.uk-style domains: use data-cookie-domain override
    }
    function setCookie(name, value, maxAgeSec, sessionScoped) {
      try {
        var c = name + '=' + encodeURIComponent(value) + '; Path=/; SameSite=Lax';
        var d = cookieDomain();
        if (d) c += '; Domain=.' + d;
        if (!sessionScoped && maxAgeSec) c += '; Max-Age=' + maxAgeSec;
        if (location.protocol === 'https:') c += '; Secure';
        document.cookie = c;
      } catch (e) {}
    }

    // ---- consent gate: if not granted, do nothing (no cookies, no requests) ----
    var consentCfg = attr('data-consent', 'granted');
    var granted = false;
    if (consentCfg === 'granted') {
      granted = true;
    } else if (consentCfg.indexOf('cookie:') === 0) {
      var spec = consentCfg.slice(7), eq = spec.indexOf('=');
      if (eq > 0) granted = getCookie(spec.slice(0, eq)) === spec.slice(eq + 1);
    }
    if (!granted) { noopApi(); return; }

    // ---- ids ----
    function uuid() {
      try {
        if (window.crypto && crypto.getRandomValues) {
          var b = new Uint8Array(16);
          crypto.getRandomValues(b);
          b[6] = (b[6] & 15) | 64;  // version 4
          b[8] = (b[8] & 63) | 128; // variant 10
          var h = [];
          for (var j = 0; j < 16; j++) h.push((b[j] + 256).toString(16).slice(1));
          return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' +
                 h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10, 16).join('');
        }
      } catch (e) {}
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 3 | 8)).toString(16);
      });
    }

    var THIRTEEN_MONTHS = 395 * 24 * 60 * 60; // seconds
    var anon = getCookie('aj_anon');
    if (!anon) anon = uuid();
    setCookie('aj_anon', anon, THIRTEEN_MONTHS);

    var sess = getCookie('aj_sess');
    var newSession = !sess;
    if (!sess) sess = uuid();
    function touchSession() { setCookie('aj_sess', sess, 30 * 60); } // 30-min rolling
    touchSession();

    // ---- event construction ----
    function deviceClass() {
      try {
        var ua = navigator.userAgent || '';
        if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablet';
        if (/Mobi|iPhone|iPod|Android/i.test(ua)) return 'mobile';
        var w = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 1280;
        if (w < 768) return 'mobile';
        if (w < 1024) return 'tablet';
      } catch (e) {}
      return 'desktop';
    }
    function baseEvent(name, props) {
      var p = {};
      if (props) { for (var k in props) { if (Object.prototype.hasOwnProperty.call(props, k)) p[k] = props[k]; } }
      if (!p.device_class) p.device_class = deviceClass();
      return {
        event_id: uuid(),
        event_name: name,
        occurred_at: new Date().toISOString(),
        anonymous_id: anon,
        session_id: sess,
        consent_state: 'granted',
        page_url: location.href,
        referrer_url: document.referrer || null,
        properties: p
      };
    }

    // ---- transport: sendBeacon, fetch keepalive fallback ----
    function send(events) {
      try {
        touchSession();
        var body = JSON.stringify({ events: events });
        if (navigator.sendBeacon) {
          try {
            var blob = new Blob([body], { type: 'application/json' });
            if (navigator.sendBeacon(endpoint, blob)) return;
          } catch (e) {}
        }
        if (window.fetch) {
          fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: body,
            keepalive: true
          })['catch'](function () {});
        }
      } catch (e) {}
    }

    // ---- journey token: server-signed, stored in aj_tok, injected into aj_token inputs ----
    function fillTokens() {
      try {
        var tok = getCookie('aj_tok');
        if (!tok || !document.querySelectorAll) return;
        var els = document.querySelectorAll('input[name="aj_token"]');
        for (var i = 0; i < els.length; i++) els[i].value = tok;
      } catch (e) {}
    }
    function fetchToken() {
      try {
        if (getCookie('aj_tok') && !newSession) { fillTokens(); return; }
        if (!window.fetch) return;
        fetch(endpointOrigin + '/api/token?anon=' + encodeURIComponent(anon) +
              '&session=' + encodeURIComponent(sess))
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (d && d.token) {
              setCookie('aj_tok', d.token, 0, true); // session-scoped cookie
              fillTokens();
            }
          })['catch'](function () {});
      } catch (e) {}
    }
    function watchForms() {
      try {
        fillTokens();
        if (window.MutationObserver) {
          // GHL injects forms late; re-fill whenever the DOM changes
          new MutationObserver(function () { fillTokens(); })
            .observe(document.documentElement, { childList: true, subtree: true });
        }
      } catch (e) {}
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', watchForms);
    } else {
      watchForms();
    }
    fetchToken();

    // ---- public API ----
    window.aj = {
      track: function (name, props) {
        try { if (NAMES[name]) send([baseEvent(name, props)]); } catch (e) {} // unknown names silently ignored
      },
      identify: function (ids) {
        try {
          var p = { method: 'email_form' };
          if (ids && ids.email) p.email = ids.email;
          if (ids && ids.phone) p.phone = ids.phone;
          send([baseEvent('identity.lead_identified', p)]);
        } catch (e) {}
      },
      token: function () { return null; } // signed tokens come from the server (aj_tok cookie), never built client-side
    };

    // ---- page-load events (batched into one request) ----
    var batch = [];
    if (newSession) batch.push(baseEvent('web.session_started', {}));
    batch.push(baseEvent('web.page_viewed', { title: document.title || '' }));
    send(batch);
  } catch (e) {
    try {
      window.aj = window.aj || {
        track: function () {},
        identify: function () {},
        token: function () { return null; }
      };
    } catch (e2) {}
  }
})();

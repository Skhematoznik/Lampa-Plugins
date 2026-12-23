(function () {
    'use strict';

    var VERSION = '0.0.2';
    var started = Date.now();
    var session = 0;
    var sessionStarted = 0;
    var active = false;
    var overlayVisible = false;
    var requestCount = 0;
    var mediaCount = 0;
    var MAX_REQUESTS = 20;
    var MAX_MEDIA = 15;

    if (window.lampa_adblock_loaded || window.lampa_adblock_pending) return;
    window.lampa_adblock_pending = true;

    function log(category, message) {
        try {
            console.log('[ADBLOCK ' + category + '] +' + (Date.now() - started) +
                'ms S' + session + ' ' + message);
        } catch (ignore) {}
    }

    function attempt(name, callback) {
        try {
            callback();
            log('API', name + ': OK');
            return true;
        } catch (ignore) {
            log('API', name + ': недоступно');
            return false;
        }
    }

    // Только фиксированные категории. URL, query, заголовки и тела не записываются.
    function classifyResource(name) {
        if (typeof name !== 'string') return '';
        var url = name.split(/[?#]/, 1)[0];
        var match = /^https?:\/\/([^\/]+)(\/.*)?$/i.exec(url);
        if (!match) return '';
        var host = match[1].toLowerCase();
        var path = match[2] || '';
        if (/^\/api\/ad\/get\/preroll\/?$/i.test(path)) return 'preroll-config';
        if (host === 'imasdk.googleapis.com' && /^\/js\/sdkloader\/ima3\.js$/i.test(path)) return 'IMA-SDK';
        if (/\/vender\/vast\/vast\.js$/i.test(path)) return 'VAST-SDK';
        if (/(^|\.)doubleclick\.net$/.test(host) || /(^|\.)googlesyndication\.com$/.test(host)) return 'ad-network';
        if (/(?:^|\/)(?:vast|vpaid)(?:[\/._-]|$)/i.test(path)) return 'possible-VAST';
        return '';
    }

    function resource(entry) {
        try {
            var kind = classifyResource(entry.name);
            if (!kind || requestCount >= MAX_REQUESTS) return;
            requestCount++;
            var phase = active && typeof entry.startTime === 'number' &&
                entry.startTime >= sessionStarted ? 'сеанс' : 'вне сеанса';
            log('REQUEST', kind + ' (' + phase + ')');
        } catch (ignore) {}
    }

    function setupResources() {
        if (!window.performance || !window.PerformanceObserver) throw new Error();
        var observer = new window.PerformanceObserver(function (list) {
            var entries = list.getEntries();
            for (var i = 0; i < entries.length; i++) resource(entries[i]);
        });
        observer.observe({entryTypes: ['resource']});
        // В том числе рекламная конфигурация, загруженная до app.ready.
        if (typeof window.performance.getEntriesByType === 'function') {
            var previous = window.performance.getEntriesByType('resource');
            for (var i = 0; i < previous.length; i++) resource(previous[i]);
        }
    }

    function observeOverlay() {
        if (!active) return;
        try {
            var visible = !!document.querySelector('.ad-preroll');
            if (visible !== overlayVisible) {
                overlayVisible = visible;
                log('MEDIA', visible ? 'заставка preroll появилась' : 'заставка preroll исчезла');
            }
        } catch (ignore) {}
    }

    function setupOverlay() {
        if (!window.MutationObserver || !document.body) throw new Error();
        var observer = new window.MutationObserver(observeOverlay);
        observer.observe(document.body, {childList: true, subtree: true});
    }

    function media(event) {
        try {
            if (!active || mediaCount >= MAX_MEDIA || !event.target ||
                String(event.target.tagName).toUpperCase() !== 'VIDEO') return;
            mediaCount++;
            log('MEDIA', 'HTML VIDEO ' + event.type + ' preroll=' + (overlayVisible ? 'да' : 'нет'));
        } catch (ignore) {}
    }

    function setupMedia() {
        ['loadstart', 'playing', 'ended', 'error'].forEach(function (name) {
            document.addEventListener(name, media, true);
        });
        document.addEventListener('visibilitychange', function () {
            if (active) log('PLAYER', document.hidden ? 'Lampa в фоне' : 'Lampa на экране');
        });
    }

    function setupPlayer() {
        var listener = Lampa.Player && Lampa.Player.listener;
        if (!listener || typeof listener.follow !== 'function') throw new Error();
        listener.follow('create', function (event) {
            try {
                session++;
                active = true;
                sessionStarted = window.performance && typeof window.performance.now === 'function' ?
                    window.performance.now() : Infinity;
                requestCount = 0;
                mediaCount = 0;
                overlayVisible = false;
                var data = event && event.data;
                log('PLAYER', 'create; vast_url=' + (data && typeof data.vast_url === 'string' && data.vast_url ? 'есть' : 'нет'));
                observeOverlay();
            } catch (ignore) {}
        });
        ['start', 'ready', 'external', 'destroy', 'close'].forEach(function (name) {
            listener.follow(name, function () {
                if (!active) return;
                observeOverlay();
                log('PLAYER', name + (name === 'external' ? ': вызван внешний плеер' : ''));
                if (name === 'close') active = false;
            });
        });
    }

    function init() {
        if (window.lampa_adblock_loaded) return;
        window.lampa_adblock_loaded = true;
        window.lampa_adblock_pending = false;
        log('INIT', VERSION + ': пассивная диагностика');
        var player = attempt('Player.listener', setupPlayer);
        var resources = attempt('PerformanceObserver', setupResources);
        var overlay = attempt('MutationObserver', setupOverlay);
        var mediaEvents = attempt('Media events', setupMedia);
        var status = player && resources && overlay && mediaEvents ? 'OK' : 'PARTIAL';
        log('INIT', VERSION + ': ' + status);
        try { Lampa.Noty.show('Lampa AdBlock ' + VERSION + ': ' + status); } catch (ignore) {}
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (event) {
        if (event && event.type === 'ready') init();
    });
})();

(function () {
    'use strict';

    var VERSION = '0.0.3';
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

    var storageKey = 'lampa_adblock_dev_log_v1';
    var rows = [];
    var sizes = [];
    var total = 0;
    var persistent = true;
    var pending = false;

    function append(line) {
        var size = unescape(encodeURIComponent(line)).length + 1;
        rows.push(line);
        sizes.push(size);
        total += size;
        while (rows.length > 5000 || total > 1048576) {
            rows.shift();
            total -= sizes.shift();
        }
    }

    function flush() {
        pending = false;
        try {
            window.localStorage.setItem(storageKey, rows.join('\n'));
            persistent = true;
        } catch (ignore) { persistent = false; }
    }

    function restore() {
        try {
            var saved = window.localStorage.getItem(storageKey) || '';
            saved.split('\n').slice(-5000).forEach(function (line) {
                if (/^\d{4}-[\dT:.Z-]+ \[ADBLOCK (INIT|API|PLAYER|MEDIA|REQUEST)\] /.test(line) &&
                    line.length < 240 && !/[<>@?&\/]/.test(line)) append(line);
            });
        } catch (ignore) { persistent = false; }
        if (window.addEventListener) window.addEventListener('pagehide', flush);
        if (document.addEventListener) document.addEventListener('visibilitychange', function () {
            if (document.hidden) flush();
        });
    }

    function log(category, message) {
        var line = '[ADBLOCK ' + category + '] +' + (Date.now() - started) +
            'ms S' + session + ' ' + message;
        try { console.log(line); } catch (ignore) {}
        try {
            append(new Date().toISOString() + ' ' + line);
            if (!pending && window.setTimeout) {
                pending = true;
                window.setTimeout(flush, 500);
            }
        } catch (ignore) {}
    }

    function notify(message) {
        try { Lampa.Noty.show(message); } catch (ignore) {}
    }

    function download() {
        if (!rows.length) return notify('Журнал пуст');
        var url;
        var link;
        try {
            var blob = new window.Blob([rows.join('\n') + '\n'], {type: 'text/plain;charset=utf-8'});
            link = document.createElement('a');
            if (!('download' in link)) throw new Error();
            url = window.URL.createObjectURL(blob);
            link.href = url;
            link.download = 'lampa-adblock-' + new Date().toISOString().replace(/[:.]/g, '-') + '.txt';
            document.body.appendChild(link);
            link.click();
            notify('Запрошена загрузка TXT. Проверьте папку Download');
        } catch (ignore) {
            notify('Загрузка недоступна. Используйте QR-код');
        } finally {
            if (link && link.parentNode) link.parentNode.removeChild(link);
            if (url) window.setTimeout(function () { window.URL.revokeObjectURL(url); }, 60000);
        }
    }

    // Короткие ASCII-метки одинаково читаются разными сканерами.
    function compact(line) {
        return line.slice(11).replace(/Z \[ADBLOCK /, ' ').replace(']', '')
            .replace('пассивная диагностика', 'diagnostics').replace('недоступно', 'unavailable')
            .replace('вне сеанса', 'outside').replace('сеанс', 'session')
            .replace('заставка preroll появилась', 'preroll-on')
            .replace('заставка preroll исчезла', 'preroll-off')
            .replace('вызван внешний плеер', 'handoff')
            .replace('Lampa в фоне', 'background').replace('Lampa на экране', 'foreground')
            .replace('есть', 'yes').replace('нет', 'no').replace('да', 'yes')
            .replace(/[^ -~]/g, '?');
    }

    function pages(lines) {
        var result = [];
        var part = '';
        lines.forEach(function (line) {
            var next = compact(line) + '\n';
            if (part && part.length + next.length > 360) {
                result.push(part);
                part = '';
            }
            part += next;
        });
        if (part) result.push(part);
        return result;
    }

    function dialog(title, box, buttons) {
        var previous = Lampa.Controller.enabled().name;
        function close() {
            Lampa.Modal.close();
            Lampa.Controller.toggle(previous);
        }
        buttons.push({name: 'Закрыть', onSelect: close});
        Lampa.Modal.open({title: title, html: box, size: 'large', align: 'center',
            buttons: buttons, buttons_position: 'outside', onBack: close});
    }

    function showJournal(qr, recent) {
        if (!rows.length) return notify('Журнал пуст');
        var lines = rows.slice();
        if (recent) {
            for (var i = lines.length - 1; i >= 0; i--) {
                if (/\[ADBLOCK PLAYER\].* create;/.test(lines[i])) {
                    lines = lines.slice(i);
                    break;
                }
            }
        }
        var parts = qr ? pages(lines) : lines;
        var count = qr ? parts.length : Math.ceil(lines.length / 8);
        var index = qr ? 0 : count - 1;
        var box = $('<div></div>');
        var label = $('<div></div>').css('text-align', 'center').appendTo(box);
        var content = $('<div></div>').appendTo(box);
        function render() {
            label.text((index + 1) + ' / ' + count);
            content.empty();
            if (!qr) {
                content.css({'white-space': 'pre-wrap', 'font-size': '0.8em'})
                    .text(lines.slice(index * 8, index * 8 + 8).join('\n'));
                return;
            }
            try {
                var code = window.qrcode(0, 'M');
                code.addData('Lampa ' + VERSION + ' UTC ' + (index + 1) + '/' + count + '\n' + parts[index], 'Byte');
                code.make();
                content.css({width: '52vh', height: '52vh', margin: 'auto', background: 'white'})
                    .html(code.createSvgTag({cellSize: 6, margin: 24}));
                var svg = content.find('svg');
                if (!svg.attr('viewBox') && svg.attr('width')) {
                    var side = parseInt(svg.attr('width'), 10);
                    svg.attr('viewBox', '0 0 ' + side + ' ' + side);
                }
                svg.css({width: '100%', height: '100%'});
            } catch (ignore) { content.text('QR недоступен. Используйте просмотр журнала или TXT'); }
        }
        render();
        var buttons = [];
        if (count > 1) {
            buttons.push({name: 'Назад', onSelect: function () { if (index > 0) { index--; render(); } }});
            buttons.push({name: 'Далее', onSelect: function () { if (index + 1 < count) { index++; render(); } }});
        }
        dialog('Lampa AdBlock ' + VERSION + ' · ' + (qr ? 'QR' : 'Журнал'), box, buttons);
    }

    function setupMenu() {
        var api = Lampa.SettingsApi;
        var component = 'lampa_adblock_dev';
        api.addComponent({component: component, name: 'Lampa AdBlock', icon: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 3h18v18H3z M6 7v2h12V7z M6 11v2h12v-2z M6 15v2h8v-2z" fill-rule="evenodd"/></svg>'});
        function action(id, title, callback) {
            api.addParam({component: component, param: {name: component + '_' + id, type: 'button'},
                field: {name: title}, onChange: function () {
                    try { callback(); } catch (ignore) { notify('Не удалось выполнить действие'); }
                }});
        }
        action('view', 'Просмотреть журнал', function () { showJournal(false); });
        action('recent', 'QR-код последнего запуска', function () { showJournal(true, true); });
        action('qr', 'QR-коды всего журнала', function () { showJournal(true, false); });
        action('txt', 'Сохранить журнал в TXT', download);
        action('size', 'Состояние журнала · ' + VERSION, function () {
            flush();
            notify(rows.length + ' / 5000 записей, ' + Math.ceil(total / 1024) + ' КБ · ' +
                (persistent ? 'Сохранено локально' : 'Только в памяти'));
        });
        action('clear', 'Очистить журнал', function () {
            var previous = Lampa.Controller.enabled().name;
            dialog('Очистить журнал?', $('<div></div>').text('Удалить все записи Lampa AdBlock?'), [
                {name: 'Отмена', onSelect: function () { Lampa.Modal.close(); Lampa.Controller.toggle(previous); }},
                {name: 'Удалить', onSelect: function () {
                    rows = [];
                    sizes = [];
                    total = 0;
                    flush();
                    Lampa.Modal.close();
                    Lampa.Controller.toggle(previous);
                    notify(persistent ? 'Журнал очищен' : 'Очищена только память. Хранилище недоступно');
                }}
            ]);
        });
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
        restore();
        log('INIT', VERSION + ': пассивная диагностика');
        var player = attempt('Player.listener', setupPlayer);
        var resources = attempt('PerformanceObserver', setupResources);
        var overlay = attempt('MutationObserver', setupOverlay);
        var mediaEvents = attempt('Media events', setupMedia);
        var menu = attempt('SettingsApi', setupMenu);
        flush();
        var status = menu && persistent && player && resources && overlay && mediaEvents ? 'OK' : 'PARTIAL';
        log('INIT', VERSION + ': ' + status);
        try { Lampa.Noty.show('Lampa AdBlock ' + VERSION + ': ' + status); } catch (ignore) {}
    }

    if (window.appready) init();
    else Lampa.Listener.follow('app', function (event) {
        if (event && event.type === 'ready') init();
    });
})();

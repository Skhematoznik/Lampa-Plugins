'use strict';

var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');
var vm = require('node:vm');
var test = require('node:test');
var source = fs.readFileSync(path.join(__dirname, '../plugins/adblock/lampa-adblock-dev.js'), 'utf8');

function harness(options) {
    options = options || {};
    var state = {logs: [], notices: [], player: {}, dom: {}, app: {}, overlay: false};
    function follow(target) {
        return function (name, handler) {
            (target[name] || (target[name] = [])).push(handler);
        };
    }
    function emit(target, name, data) {
        (target[name] || []).forEach(function (handler) { handler(data); });
    }
    var document = {
        body: {},
        hidden: false,
        querySelector: function () { return state.overlay ? {} : null; },
        addEventListener: follow(state.dom)
    };
    var window = {
        appready: !options.delayed,
        performance: {now: function () { return 100; }, getEntriesByType: function () { return []; }},
        PerformanceObserver: function (callback) {
            state.resources = function (entries) { callback({getEntries: function () { return entries; }}); };
            this.observe = function () {};
        },
        MutationObserver: function (callback) { state.mutate = callback; this.observe = function () {}; }
    };
    var Lampa = {
        Player: {listener: {follow: follow(state.player)}},
        Listener: {follow: follow(state.app)},
        Noty: {show: function (message) { state.notices.push(message); }}
    };
    if (options.partial) delete window.PerformanceObserver;
    if (options.noPlayer) delete Lampa.Player;
    state.actions = {};
    state.storage = options.storage || {};
    window.localStorage = {
        getItem: function (k) { return state.storage[k]; },
        setItem: function (k, v) { state.storage[k] = v; }
    };
    window.setTimeout = function (fn) { fn(); };
    Lampa.SettingsApi = {
        addComponent: function () {},
        addParam: function (item) { state.actions[item.param.name.replace('lampa_adblock_dev_', '')] = item.onChange; }
    };
    Lampa.Controller = {enabled: function () { return {name: 'settings'}; }, toggle: function () {}};
    Lampa.Modal = {open: function (m) { state.modal = m; }, close: function () {}};
    function element() {
        var box = {};
        ['css', 'appendTo', 'empty', 'text', 'html', 'find', 'attr'].forEach(function (name) {
            box[name] = function () { return box; };
        });
        return box;
    }
    var context = vm.createContext({$: element, window: window, document: document, Lampa: Lampa,
        console: {log: function (message) { state.logs.push(message); }}});
    state.window = window;
    state.document = document;
    state.run = function () { vm.runInContext(source, context); };
    state.playerEvent = function (name, data) { emit(state.player, name, data); };
    state.appEvent = function (type) { emit(state.app, 'app', {type: type}); };
    state.domEvent = function (name, data) { emit(state.dom, name, data); };
    return state;
}

test('инициализация только один раз после app.ready', function () {
    var h = harness({delayed: true});
    h.run();
    h.run();
    assert.equal(h.notices.length, 0);
    h.appEvent('ready');
    h.appEvent('ready');
    h.run();
    assert.equal(h.notices.length, 1);
    assert.match(h.notices[0], /0\.0\.3: OK/);
    assert.equal(h.player.create.length, 1);
});

test('реклама и передача во внешний плеер, без изменения данных', function () {
    var h = harness();
    h.run();
    var data = Object.freeze({url: 'https://private.test/movie?token=SECRET', vast_url: 'https://private.test/ad?token=SECRET'});
    h.playerEvent('create', {data: data, abort: function () { assert.fail('abort'); }});
    h.overlay = true;
    h.mutate();
    h.domEvent('playing', {target: {tagName: 'VIDEO'}, type: 'playing'});
    h.overlay = false;
    h.mutate();
    h.playerEvent('external', data);
    h.document.hidden = true;
    h.domEvent('visibilitychange');
    var joined = h.logs.join('\n');
    assert.match(joined, /create; vast_url=есть/);
    assert.match(joined, /заставка preroll появилась/);
    assert.match(joined, /HTML VIDEO playing preroll=да/);
    assert.match(joined, /заставка preroll исчезла/);
    assert.match(joined, /external: вызван внешний плеер/);
    assert.match(joined, /Lampa в фоне/);
    assert.doesNotMatch(joined, /SECRET|private\.test/);
    assert.ok(joined.indexOf('заставка preroll исчезла') < joined.indexOf('external:'));
});

test('фильтрация и ограничение сетевых записей, без URL и токенов', function () {
    var h = harness();
    h.run();
    h.playerEvent('create', {data: {}});
    h.resources([
        {name: 'https://kub.red/api/ad/get/preroll?token=SECRET', startTime: 50},
        {name: 'https://imasdk.googleapis.com/js/sdkloader/ima3.js?uid=SECRET', startTime: 120},
        {name: 'https://example.test/ordinary?next=/vast/SECRET', startTime: 120},
        {name: 'https://example.test/vast.xml?uid=SECRET', startTime: 120}
    ]);
    var joined = h.logs.join('\n');
    assert.match(joined, /preroll-config \(вне сеанса\)/);
    assert.match(joined, /IMA-SDK \(сеанс\)/);
    assert.match(joined, /possible-VAST/);
    assert.equal(h.logs.filter(function (line) { return /ADBLOCK REQUEST/.test(line); }).length, 3);
    assert.doesNotMatch(joined, /SECRET|kub\.red|example\.test/);
    for (var i = 0; i < 30; i++) h.resources([{name: 'https://example.test/vast.xml', startTime: 120}]);
    assert.equal(h.logs.filter(function (line) { return /ADBLOCK REQUEST/.test(line); }).length, 20);
});

test('отсутствие API не мешает остальной диагностике', function () {
    var h = harness({partial: true});
    h.run();
    assert.match(h.notices[0], /PARTIAL/);
    h.playerEvent('create', {data: {}});
    h.playerEvent('external');
    assert.match(h.logs.join('\n'), /external: вызван внешний плеер/);
    var noPlayer = harness({noPlayer: true});
    noPlayer.run();
    assert.match(noPlayer.notices[0], /PARTIAL/);
});

test('внутренний плеер и закрытие сеанса', function () {
    var h = harness();
    h.run();
    h.playerEvent('create', {data: {}});
    h.playerEvent('start');
    h.playerEvent('ready');
    h.playerEvent('close');
    var length = h.logs.length;
    h.overlay = true;
    h.mutate();
    h.domEvent('playing', {target: {tagName: 'VIDEO'}, type: 'playing'});
    assert.equal(h.logs.length, length);
    assert.match(h.logs.join('\n'), /PLAYER.*ready/);
});

test('восстановление, лимит записей и очистка с подтверждением', function () {
    var key = 'lampa_adblock_dev_log_v1';
    var data = {};
    data[key] = Array(5002).join('2026-12-24T00:00:00.000Z [ADBLOCK PLAYER] +1ms S1 external\n');
    var h = harness({storage: data});
    h.run();
    assert.equal(data[key].split('\n').length, 5000);
    assert.match(data[key], /external/);
    h.actions.view();
    assert.match(h.modal.title, /Журнал/);
    h.actions.clear();
    h.modal.buttons[0].onSelect();
    assert.ok(data[key]);
    h.actions.clear();
    h.modal.buttons[1].onSelect();
    assert.equal(data[key], '');
});

test('последний запуск, переход между QR и отсутствие секретов', function () {
    var h = harness();
    var parts = [];
    h.window.qrcode = function () {
        return {addData: function (s) { parts.push(s); }, make: function () {},
            createSvgTag: function () { return '<svg/>'; }};
    };
    h.run();
    h.playerEvent('create', {data: {url: 'SECRET'}});
    h.playerEvent('create', {data: {vast_url: 'SECRET'}});
    for (var i = 0; i < 12; i++) h.playerEvent('ready');
    h.playerEvent('external');
    h.actions.recent();
    assert.match(parts[0], /S2 create/);
    assert.doesNotMatch(parts[0], /S1|SECRET/);
    h.modal.buttons[1].onSelect();
    assert.match(parts[1], /2\//);
    h.actions.qr();
    assert.match(parts[2], /INIT/);
    assert.ok(parts.every(function (s) { return s.length < 400 && /^[\x0a\x20-\x7e]+$/.test(s); }));
});

test('TXT в UTF-8 и отказ при недоступном скачивании', async function () {
    var h = harness();
    h.run();
    h.actions.txt();
    assert.match(h.notices.at(-1), /недоступна/);
    var blob;
    var file;
    h.window.Blob = Blob;
    h.window.URL = {createObjectURL: function (b) { blob = b; return 'blob:test'; }, revokeObjectURL: function () {}};
    h.document.body.appendChild = function () {};
    h.document.createElement = function () { return {download: '', click: function () { file = this.download; }}; };
    h.actions.txt();
    assert.match(file, /^lampa-adblock-.*\.txt$/);
    assert.match(await blob.text(), /пассивная диагностика/);
    assert.match(h.notices.at(-1), /Запрошена/);
});

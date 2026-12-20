
(function () {
    'use strict';

    function init() {
        if (window.lampa_adblock_loaded) {
            return;
        }

        window.lampa_adblock_loaded = true;

        Lampa.Noty.show('Lampa AdBlock 0.0.1: OK');

        console.info('[Lampa AdBlock] Initialized');
    }

    if (window.appready) {
        init();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') {
                init();
            }
        });
    }
})();

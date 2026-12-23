// Warnings before actions that leave traces on the computer WS Identify runs on.
//   - outside links: they open that computer's browser (history, may go online)
//   - window.wsGuard.confirm(...): used by the page before the Windows folder picker
//     and File Explorer, which record folders in that computer's registry, and
//     before saving results to the system drive, which can overwrite deleted data
(function () {
    'use strict';

    let modal = null;
    let resolver = null;
    let returnFocus = null;
    const skip = new Set();     // warnings the user chose not to see again until the window closes

    function build() {
        modal = document.createElement('div');
        modal.className = 'modal guard';
        modal.hidden = true;
        modal.innerHTML =
            '<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="guardTitle" aria-describedby="guardText">' +
            '  <div class="dialog-head"><span class="dialog-title" id="guardTitle"></span></div>' +
            '  <p class="dialog-text" id="guardText"></p>' +
            '  <label class="guard-skip" hidden><input type="checkbox"> Don\'t warn again until Wallet Sleuth closes</label>' +
            '  <div class="dialog-actions">' +
            '    <button type="button" class="btn" data-act="cancel"></button>' +
            '    <button type="button" class="btn go" data-act="ok"></button>' +
            '  </div>' +
            '</div>';
        document.body.appendChild(modal);

        modal.addEventListener('click', (e) => {
            const act = e.target.closest('[data-act]');
            if (e.target === modal || (act && act.dataset.act === 'cancel')) finish(false);
            else if (act && act.dataset.act === 'ok') finish(true);
        });
    }

    function finish(ok) {
        const box = modal.querySelector('.guard-skip input');
        if (ok && box.checked && modal.dataset.key) skip.add(modal.dataset.key);
        modal.hidden = true;
        if (returnFocus && document.contains(returnFocus)) returnFocus.focus();
        const r = resolver;
        resolver = null;
        if (r) r(ok);
    }

    /**
     * Ask before doing something that leaves a trace. Resolves true to go ahead.
     * body: list of [text, mono?] pieces, shown as plain text.
     * key: if given, the user may tick "don't warn again" for this kind of action.
     */
    function confirm({ key, title, body, ok = 'Continue', cancel = 'Cancel' }) {
        if (key && skip.has(key)) return Promise.resolve(true);
        if (!modal) build();
        if (resolver) finish(false);

        returnFocus = document.activeElement;
        modal.dataset.key = key || '';
        modal.querySelector('.dialog-title').textContent = title;

        const text = modal.querySelector('.dialog-text');
        text.textContent = '';
        body.forEach(([piece, mono]) => {
            const span = document.createElement('span');
            if (mono) span.className = 'mono guard-url';
            span.textContent = piece;
            text.appendChild(span);
        });

        const skipRow = modal.querySelector('.guard-skip');
        skipRow.hidden = !key;
        skipRow.querySelector('input').checked = false;
        modal.querySelector('[data-act="ok"]').textContent = ok;
        modal.querySelector('[data-act="cancel"]').textContent = cancel;

        modal.hidden = false;
        modal.querySelector('[data-act="cancel"]').focus();
        return new Promise((resolve) => (resolver = resolve));
    }

    window.wsGuard = { confirm };

    // outside links: always ask
    document.addEventListener('click', async (e) => {
        const link = e.target.closest('a[href^="http"]');
        if (!link || link.dataset.confirmed) return;
        e.preventDefault();
        e.stopPropagation();
        const go = await confirm({
            title: 'Open in this computer\'s browser?',
            body: [
                ['This opens '], [link.href, true],
                [' in the default web browser of the computer Wallet Sleuth is running on. ' +
                 'On a machine under examination, that adds to its browser history and may connect to the internet.'],
            ],
            ok: 'Open link',
        });
        if (go) {
            link.dataset.confirmed = '1';
            link.click();               // let the link open as it normally would
            delete link.dataset.confirmed;
        }
    }, true);

    // Escape closes this warning only, not a dialog underneath it
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && modal && !modal.hidden) {
            e.stopImmediatePropagation();
            finish(false);
        }
    }, true);
})();

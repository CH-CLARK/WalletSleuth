// WS Identify - page logic
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const ICON = {
        sun: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
        moon: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
        info: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
    };

    const st = {
        wallets: { windows: [], mac: [] },
        live: null,
        mode: 'live',
        profiles: [],
        profile: null,          // { path, name, os }
        sel: {},                // wallet key -> [browsers]
        kind: 'all',
        walletQuery: '',
        running: false,
        output: null,
        rows: [],
        log: '',
        tab: 'findings',
        type: 'All',
        query: '',
        sort: { col: null, dir: 1 },
        widths: null,
    };

    // findings table columns: key, header; widths are in px and the user can drag them
    // same columns as wallet_sleuth_output.csv
    const COLS = [['type', 'Type'], ['currency', 'Currency'], ['value', 'Address/Transaction'], ['wallet', 'Wallet'], ['path', 'Path']];
    const DEFAULT_WIDTHS = { type: 85, currency: 95, value: 220, wallet: 120, path: 160 };   // fits the default window
    const MIN_WIDTH = 50;

    st.widths = { ...DEFAULT_WIDTHS };
    try {
        const saved = JSON.parse(localStorage.getItem('ws-identify-widths') || 'null');
        if (saved) COLS.forEach(([k]) => { if (Number(saved[k]) >= MIN_WIDTH) st.widths[k] = Number(saved[k]); });
    } catch (e) {}

    // ------------------------------------------------------------------
    // small helpers
    // ------------------------------------------------------------------

    const api = () => (window.pywebview && window.pywebview.api) || null;

    function toast(text) {
        $('toast').textContent = text;
        clearTimeout(toast.t);
        toast.t = setTimeout(() => ($('toast').textContent = ''), 3000);
    }

    async function post(url, body) {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        return res.json();
    }

    function currentOs() {
        return st.profile ? st.profile.os : 'windows';
    }

    function walletsForOs() {
        return st.wallets[currentOs()] || [];
    }

    // ------------------------------------------------------------------
    // theme and about
    // ------------------------------------------------------------------

    function syncTheme() {
        const light = document.documentElement.dataset.theme === 'light';
        const label = light ? 'Switch to dark mode' : 'Switch to light mode';
        $('themeBtn').innerHTML = light ? ICON.moon : ICON.sun;
        $('themeBtn').title = label;
        $('themeBtn').setAttribute('aria-label', label);
    }

    try { if (localStorage.getItem('ws-identify-theme') === 'light') document.documentElement.dataset.theme = 'light'; } catch (e) {}
    syncTheme();
    $('aboutBtn').innerHTML = ICON.info;

    $('themeBtn').addEventListener('click', () => {
        const light = document.documentElement.dataset.theme !== 'light';
        if (light) document.documentElement.dataset.theme = 'light'; else delete document.documentElement.dataset.theme;
        try { localStorage.setItem('ws-identify-theme', light ? 'light' : 'dark'); } catch (e) {}
        syncTheme();
    });

    function openAbout() {
        $('about').hidden = false;
        $('aboutBtn').setAttribute('aria-expanded', 'true');
        $('aboutClose').focus();
    }
    function closeAbout() {
        $('about').hidden = true;
        $('aboutBtn').setAttribute('aria-expanded', 'false');
        $('aboutBtn').focus();
    }
    $('aboutBtn').addEventListener('click', openAbout);
    $('aboutClose').addEventListener('click', closeAbout);
    $('about').addEventListener('click', (e) => { if (e.target === $('about')) closeAbout(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('about').hidden) closeAbout(); });

    // wallet cards open in their own window, so they can sit beside this one
    $('openCards').addEventListener('click', () => {
        const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
        const a = api();
        if (a) a.open_wallet_cards(theme);
        else window.open('/wallet_cards?theme=' + theme, '_blank');
        closeAbout();
    });

    // ------------------------------------------------------------------
    // source
    // ------------------------------------------------------------------

    function setMode(mode) {
        st.mode = mode;
        document.querySelectorAll('#modeSeg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === mode)));
        $('imagePick').hidden = mode !== 'image';
        $('sourceErr').textContent = '';
        if (mode === 'live') {
            st.profiles = st.live ? [st.live] : [];
            st.profile = st.live;
        } else {
            st.profiles = [];
            st.profile = null;
            if ($('imagePath').value.trim()) inspectImage();
        }
        renderProfile();
        pruneSelection();
        renderWallets();
    }

    async function inspectImage() {
        const path = $('imagePath').value.trim();
        $('sourceErr').textContent = '';
        st.profiles = [];
        st.profile = null;
        if (!path) { renderProfile(); renderWallets(); return; }

        const res = await post('/api/inspect', { path });
        if (res.ok) {
            st.profiles = res.profiles;
            st.profile = res.profiles[0];
        } else {
            $('sourceErr').textContent = res.message;
        }
        renderProfile();
        pruneSelection();
        renderWallets();
    }

    function renderProfile() {
        const box = $('profileBox');
        const p = st.profile;
        if (!p) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;

        const osLabel = p.os === 'mac' ? 'Mac' : 'Windows';
        let html = `<div class="row"><span class="ok">&#10003;</span><span class="name">${esc(p.name)}</span>` +
                   `<button type="button" class="tag" id="osTag" title="Detected operating system. Click to change.">${osLabel}</button></div>` +
                   `<div class="path" title="${esc(p.path)}">${esc(p.path)}</div>`;

        if (st.profiles.length > 1) {
            html += `<select id="profileSelect" aria-label="User profile">` +
                st.profiles.map((x, i) => `<option value="${i}" ${x.path === p.path ? 'selected' : ''}>${esc(x.name)} (${x.os === 'mac' ? 'Mac' : 'Windows'})</option>`).join('') +
                `</select>`;
        }
        box.innerHTML = html;

        $('osTag').addEventListener('click', () => {
            p.os = p.os === 'mac' ? 'windows' : 'mac';
            renderProfile();
            pruneSelection();
            renderWallets();
        });
        const select = $('profileSelect');
        if (select) select.addEventListener('change', () => {
            st.profile = st.profiles[Number(select.value)];
            renderProfile();
            pruneSelection();
            renderWallets();
        });
    }

    document.querySelectorAll('#modeSeg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    $('imagePath').addEventListener('change', inspectImage);
    $('imagePath').addEventListener('keydown', (e) => { if (e.key === 'Enter') inspectImage(); });

    async function browse(input, after) {
        const a = api();
        if (!a) { toast('Type or paste the path instead.'); input.focus(); return; }
        const go = await window.wsGuard.confirm({
            key: 'picker',
            title: 'Use the Windows folder picker?',
            body: [['The folder picker is part of Windows. It records the folders you browse in this computer\'s registry ' +
                    '(ShellBags and recent-folder lists). On a machine under examination, type or paste the path instead.']],
            ok: 'Open picker',
            cancel: 'Type it instead',
        });
        if (!go) { input.focus(); return; }
        const folder = await a.pick_folder();
        if (folder) {
            input.value = folder;
            if (after) after();
        }
    }
    $('imageBrowse').addEventListener('click', () => browse($('imagePath'), inspectImage));
    $('outputBrowse').addEventListener('click', () => browse($('outputPath'), () => ($('outputErr').textContent = '')));
    $('outputPath').addEventListener('input', () => ($('outputErr').textContent = ''));

    // ------------------------------------------------------------------
    // wallets
    // ------------------------------------------------------------------

    // drop selections the current operating system does not support
    function pruneSelection() {
        const keys = new Set(walletsForOs().map((w) => w.key));
        Object.keys(st.sel).forEach((k) => { if (!keys.has(k)) delete st.sel[k]; });
    }

    function shownWallets() {
        const q = st.walletQuery.toLowerCase();
        return walletsForOs().filter((w) => (st.kind === 'all' || w.kind === st.kind) && (!q || w.label.toLowerCase().includes(q)));
    }

    function renderWallets() {
        const list = $('walletList');
        const shown = shownWallets();
        list.innerHTML = '';

        if (!shown.length) {
            list.innerHTML = '<div class="empty-list">No wallets match.</div>';
        }

        shown.forEach((w) => {
            const on = !!st.sel[w.key];
            const row = document.createElement('div');
            row.className = 'wallet' + (on ? ' on' : '');
            row.setAttribute('role', 'checkbox');
            row.setAttribute('aria-checked', String(on));
            row.tabIndex = 0;
            row.innerHTML = `<span class="box"></span><span>${esc(w.label)}</span><span class="kind">${w.kind === 'browser' ? 'Extension' : 'Desktop'}</span>`;
            const toggle = () => {
                if (on) delete st.sel[w.key]; else st.sel[w.key] = [...w.browsers];
                $('walletErr').textContent = '';
                renderWallets();
            };
            row.addEventListener('click', toggle);
            row.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
            list.appendChild(row);

            if (on && w.browsers.length) {
                const chips = document.createElement('div');
                chips.className = 'browsers';
                w.browsers.forEach((b) => {
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'chip';
                    chip.textContent = b;
                    chip.setAttribute('aria-pressed', String(st.sel[w.key].includes(b)));
                    chip.addEventListener('click', () => {
                        const cur = st.sel[w.key];
                        st.sel[w.key] = cur.includes(b) ? cur.filter((x) => x !== b) : [...cur, b];
                        $('walletErr').textContent = '';
                        renderWallets();
                    });
                    chips.appendChild(chip);
                });
                list.appendChild(chips);
            }
        });

        const n = Object.keys(st.sel).length;
        $('selCount').textContent = `${n} selected`;
    }

    document.querySelectorAll('#kindSeg button').forEach((b) => b.addEventListener('click', () => {
        st.kind = b.dataset.kind;
        document.querySelectorAll('#kindSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
        renderWallets();
    }));
    $('walletSearch').addEventListener('input', (e) => { st.walletQuery = e.target.value.trim(); renderWallets(); });
    $('selectShown').addEventListener('click', () => {
        shownWallets().forEach((w) => { if (!st.sel[w.key]) st.sel[w.key] = [...w.browsers]; });
        $('walletErr').textContent = '';
        renderWallets();
    });
    $('clearAll').addEventListener('click', () => { st.sel = {}; renderWallets(); });

    // ------------------------------------------------------------------
    // run
    // ------------------------------------------------------------------

    function setStatus(kind, text) {
        $('statusDot').className = 'dot ' + (kind || '');
        $('statusText').textContent = text;
        $('statusText').title = text;
        $('tape').className = kind === 'running' ? 'on' : '';
    }

    function lastLogLine(log) {
        const lines = log.split('\n').map((l) => l.trim()).filter((l) => l && !/^-+$/.test(l) && !l.startsWith('--'));
        return lines.length ? lines[lines.length - 1] : '';
    }

    function setBusy(busy) {
        st.running = busy;
        $('runBtn').classList.toggle('busy', busy);
        $('runBtn').textContent = busy ? 'Scanning…' : (st.output ? 'Run again' : 'Run scan');
        document.querySelectorAll('.setup input, .setup button, .setup select').forEach((el) => {
            if (el.id !== 'runBtn') el.disabled = busy;
        });
    }

    // the computer the tool is running on, not the source being scanned
    const onMac = () => !!st.live && st.live.os === 'mac';

    // the backend checks this too; this just answers sooner
    function checkOutput(path) {
        if (!path) return 'Choose where the results go.';
        if (onMac()) return path.startsWith('/') ? null : 'Use a full path, like /Volumes/USB/Cases/0423.';
        if (!/^([a-z]:[\\/]|\\\\)/i.test(path)) return 'Use a full path, like F:\\Cases\\0423.';
        return null;
    }

    async function run() {
        if (st.running) return;
        let ok = true;

        if (!st.profile) {
            $('sourceErr').textContent = st.mode === 'image' ? 'Choose an image or folder first.' : 'Could not find this computer\'s user profile.';
            ok = false;
        }
        const output = $('outputPath').value.trim();
        const outputIssue = checkOutput(output);
        if (outputIssue) { $('outputErr').textContent = outputIssue; ok = false; }

        const keys = Object.keys(st.sel);
        if (!keys.length) {
            $('walletErr').textContent = 'Pick at least one wallet.';
            ok = false;
        } else {
            const missing = walletsForOs().filter((w) => st.sel[w.key] && w.browsers.length && !st.sel[w.key].length);
            if (missing.length) {
                $('walletErr').textContent = `Pick at least one browser for ${missing.map((w) => w.label).join(', ')}.`;
                ok = false;
            }
        }
        if (!ok) return;

        const browsers = {};
        keys.forEach((k) => (browsers[k] = st.sel[k]));

        const request = { mode: st.mode, profile: st.profile.path, os: st.profile.os, output, wallets: keys, browsers };
        let res = await post('/api/run', request);
        if (res.system_drive) {
            const go = await window.wsGuard.confirm({
                title: onMac() ? 'Save results to the startup disk?' : 'Save results to the C: drive?',
                body: [['This folder is on ' + (onMac() ? 'this Mac\'s startup disk' : 'this computer\'s system drive') +
                        '. On a machine under examination, writing here can permanently overwrite deleted data. ' +
                        'Use an external drive if you can.']],
                ok: 'Save here anyway',
                cancel: 'Choose another folder',
            });
            if (!go) { $('outputPath').focus(); return; }
            res = await post('/api/run', { ...request, system_drive_ok: true });
        }
        if (!res.ok) { $('outputErr').textContent = res.message; return; }

        st.output = res.output;
        st.rows = [];
        st.log = '';
        st.type = 'All';
        st.tab = 'log';
        setBusy(true);
        setStatus('running', 'Starting scan…');
        $('openOutput').hidden = true;
        // $('exportBtn').hidden = true;
        render();
        poll();
    }

    async function poll() {
        let res;
        try {
            res = await (await fetch('/api/status')).json();
        } catch (e) {
            setTimeout(poll, 1000);
            return;
        }
        st.log = res.log || '';

        if (res.running) {
            setStatus('running', lastLogLine(st.log) || 'Scanning…');
            if (st.tab === 'log') render();
            setTimeout(poll, 700);
            return;
        }

        st.rows = res.rows || [];
        setBusy(false);
        $('openOutput').hidden = !st.output;
        // $('exportBtn').hidden = !st.output || !!res.error;
        if (res.error) {
            setStatus('failed', 'The scan stopped with an error. See the process log.');
            st.tab = 'log';
        } else {
            setStatus('done', `Done · ${st.rows.length} artefacts · ${st.output}`);
            st.tab = 'findings';
        }
        render();
    }

    $('runBtn').addEventListener('click', run);

    /* Case export: commented out for now. Uncomment to bring it back.

    // ------------------------------------------------------------------
    // case export (one JSON file per scan)
    // ------------------------------------------------------------------

    const EX_FIELDS = { exCase: 'case_reference', exExhibit: 'exhibit_reference', exExaminer: 'examiner', exNotes: 'notes' };

    function openExport() {
        $('exportForm').hidden = false;
        $('exportDone').hidden = true;
        $('exportErr').textContent = '';
        $('exportModal').hidden = false;
        $('exCase').focus();
    }
    function closeExport() {
        $('exportModal').hidden = true;
        $('exportBtn').focus();
    }

    async function createExport() {
        const body = {};
        Object.entries(EX_FIELDS).forEach(([id, key]) => (body[key] = $(id).value.trim()));
        $('exportGo').disabled = true;
        let res;
        try { res = await post('/api/export', body); }
        catch (e) { res = { ok: false, message: 'Could not reach Wallet Sleuth. Try again.' }; }
        $('exportGo').disabled = false;
        if (!res.ok) { $('exportErr').textContent = res.message; return; }
        $('exPath').textContent = res.path;
        $('exHash').textContent = res.sha256;
        $('exCount').textContent = String(res.findings);
        $('exportForm').hidden = true;
        $('exportDone').hidden = false;
        $('exportOk').focus();
    }

    $('exportBtn').addEventListener('click', openExport);
    $('exportClose').addEventListener('click', closeExport);
    $('exportCancel').addEventListener('click', closeExport);
    $('exportOk').addEventListener('click', closeExport);
    $('exportGo').addEventListener('click', createExport);
    $('exportModal').addEventListener('click', (e) => { if (e.target === $('exportModal')) closeExport(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('exportModal').hidden) closeExport(); });
    */

    $('openOutput').addEventListener('click', async () => {
        const a = api();
        if (!a || !st.output) return;
        const go = await window.wsGuard.confirm({
            key: 'explorer',
            title: 'Open the output folder in File Explorer?',
            body: [['File Explorer records the folders it opens in this computer\'s registry (ShellBags). ' +
                    'On a machine under examination, review the results from your own computer instead. The output is in '],
                   [st.output, true], ['.']],
            ok: 'Open folder',
        });
        if (go) a.open_folder(st.output);
    });

    // ------------------------------------------------------------------
    // results
    // ------------------------------------------------------------------

    function renderStats() {
        const counts = {};
        st.rows.forEach((r) => (counts[r.type] = (counts[r.type] || 0) + 1));
        const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 3);
        const wallets = new Set(st.rows.map((r) => r.wallet)).size;
        const cells = [[st.rows.length, 'total artefacts']].concat(top.map(([t, n]) => [n, t]));
        while (cells.length < 3) cells.push(['–', '']);
        cells.push([wallets || '–', 'wallets with findings']);
        $('stats').innerHTML = cells.slice(0, 4).map(([n, l]) => `<div class="stat"><b>${esc(st.output || st.rows.length ? n : '–')}</b><span>${esc(l)}</span></div>`).join('');
    }

    function renderTypes() {
        const seg = $('typeSeg');
        if (st.tab !== 'findings' || !st.rows.length) { seg.innerHTML = ''; return; }
        const types = ['All', ...new Set(st.rows.map((r) => r.type).filter(Boolean))];
        seg.innerHTML = types.map((t) => `<button type="button" data-type="${esc(t)}" aria-pressed="${t === st.type}">${esc(t)}</button>`).join('');
        seg.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { st.type = b.dataset.type; render(); }));
    }

    function filteredRows() {
        const q = st.query.toLowerCase();
        let rows = st.rows.filter((r) => (st.type === 'All' || r.type === st.type) &&
            (!q || `${r.value} ${r.wallet} ${r.currency} ${r.path}`.toLowerCase().includes(q)));
        if (st.sort.col) {
            const c = st.sort.col, d = st.sort.dir;
            rows = rows.slice().sort((a, b) => String(a[c]).localeCompare(String(b[c])) * d);
        }
        return rows;
    }

    function renderPanel() {
        const panel = $('panel');

        if (st.tab === 'log') {
            if (!st.log) {
                panel.innerHTML = '<div class="placeholder"><div><b>No log yet</b>The process log appears here while a scan runs.</div></div>';
                return;
            }
            const atBottom = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 20;
            panel.innerHTML = '<pre class="log">' + st.log.split('\n').map((l) => /error/i.test(l) ? `<span class="bad">${esc(l)}</span>` : esc(l)).join('\n') + '</pre>';
            if (atBottom || st.running) panel.scrollTop = panel.scrollHeight;
            return;
        }

        if (!st.output) {
            panel.innerHTML = '<div class="placeholder"><div><b>No findings yet</b>Set a source and an output folder, pick wallets, then run a scan.</div></div>';
            return;
        }
        if (st.running) {
            panel.innerHTML = '<div class="placeholder"><div><b>Scanning…</b>Findings appear here when the scan finishes.</div></div>';
            return;
        }
        if (!st.rows.length) {
            panel.innerHTML = '<div class="placeholder"><div><b>Nothing found</b>None of the selected wallets produced artefacts. The process log shows what was checked.</div></div>';
            return;
        }

        const rows = filteredRows();
        const LIMIT = 500;
        const head = COLS.map(([k, l]) => {
            const sorted = st.sort.col === k;
            const arrow = sorted ? (st.sort.dir === 1 ? ' ↑' : ' ↓') : '';
            return `<th data-col="${k}" style="width:${st.widths[k]}px" ${sorted ? `aria-sort="${st.sort.dir === 1 ? 'ascending' : 'descending'}"` : ''}>` +
                   `<span class="th-label">${l}${arrow}</span>` +
                   `<span class="resizer" data-col="${k}" title="Drag to resize, double-click to reset" aria-hidden="true"></span></th>`;
        }).join('');

        const body = rows.slice(0, LIMIT).map((r) =>
            `<tr><td class="muted">${esc(r.type)}</td><td class="cur">${esc(r.currency)}</td>` +
            `<td class="value" title="${esc(r.value)}">${esc(r.value)}</td>` +
            `<td class="muted" title="${esc(r.wallet)}">${esc(r.wallet)}</td>` +
            `<td class="path" title="${esc(r.path)}">${esc(r.path)}</td></tr>`
        ).join('');

        const more = rows.length > LIMIT ? `Showing ${LIMIT} of ${rows.length}. Search to narrow it down; the CSV in the output folder has everything.` :
                     `${rows.length} of ${st.rows.length} shown · hover a cell to see all of it`;

        panel.innerHTML = `<table style="width:${tableWidth()}px"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table><div class="more">${more}</div>`;

        panel.querySelectorAll('.resizer').forEach(startResize);
        panel.querySelectorAll('th[data-col]').forEach((th) => th.addEventListener('click', () => {
            if (resizedAt && Date.now() - resizedAt < 250) return;   // the click that ends a drag is not a sort
            const c = th.dataset.col;
            st.sort = st.sort.col === c ? { col: c, dir: -st.sort.dir } : { col: c, dir: 1 };
            renderPanel();
        }));
    }

    // ------------------------------------------------------------------
    // resizable columns
    // ------------------------------------------------------------------

    function tableWidth() {
        return COLS.reduce((sum, [k]) => sum + st.widths[k], 0);
    }

    function saveWidths() {
        try { localStorage.setItem('ws-identify-widths', JSON.stringify(st.widths)); } catch (e) {}
    }

    let resizedAt = 0;

    function startResize(handle) {
        const col = handle.dataset.col;
        const th = handle.parentElement;
        const table = th.closest('table');

        handle.addEventListener('click', (e) => e.stopPropagation());

        handle.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            st.widths[col] = DEFAULT_WIDTHS[col];
            saveWidths();
            renderPanel();
        });

        handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const startX = e.clientX;
            const startW = st.widths[col];
            document.body.classList.add('resizing');
            handle.classList.add('active');

            const move = (ev) => {
                st.widths[col] = Math.max(MIN_WIDTH, Math.round(startW + ev.clientX - startX));
                th.style.width = st.widths[col] + 'px';
                table.style.width = tableWidth() + 'px';
            };
            const up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                document.body.classList.remove('resizing');
                handle.classList.remove('active');
                resizedAt = Date.now();
                saveWidths();
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        });
    }

    function render() {
        document.querySelectorAll('#tabSeg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === st.tab)));
        $('resultSearch').hidden = st.tab !== 'findings';
        renderStats();
        renderTypes();
        renderPanel();
    }

    document.querySelectorAll('#tabSeg button').forEach((b) => b.addEventListener('click', () => { st.tab = b.dataset.tab; render(); }));
    $('resultSearch').addEventListener('input', (e) => { st.query = e.target.value.trim(); renderPanel(); });

    // ------------------------------------------------------------------
    // start
    // ------------------------------------------------------------------

    fetch('/api/setup').then((r) => r.json()).then((data) => {
        st.wallets = data.wallets;
        st.live = data.live;
        if (onMac()) {
            $('outputPath').placeholder = '/Volumes/USB/Cases/0423';
            $('outputHint').textContent = 'Each scan gets its own timestamped folder inside this one. An external drive is safest.';
        }
        setMode('live');
        render();
    }).catch(() => setStatus('failed', 'Could not load the wallet list.'));

    render();
})();

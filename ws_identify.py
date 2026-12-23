# generic imports
import os
import sys
import csv
import shutil
import datetime
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))

# where the tool itself lives (the USB stick on a live job); a packaged exe runs from a temp copy, so use the exe's folder
TOOL_DIR = os.path.dirname(sys.executable) if getattr(sys, 'frozen', False) else HERE

# the capture logic resolves wallet_scripts relative to the working directory
sys.path.insert(0, HERE)
os.chdir(HERE)

from flask import Flask, render_template, jsonify, request, send_from_directory
from werkzeug.serving import make_server
import webview

# ws imports (existing logic)
from model.wallets_list import windows_wallets_list, mac_wallets_list
from model.wallet_card_loader import load_wallet_metadata
from routes.wallet_selection_processing import process_selection, wallet_selection_processing_bp
from utils.user_config import configuration

# ws identify imports
import case_export

def read_version():
    """The release version from version.txt; blank for a development build."""
    try:
        with open(os.path.join(HERE, 'version.txt'), encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith('#'):
                    return line
    except OSError:
        pass
    return ''


VERSION = read_version()  # edit version.txt, not this line
SOURCE_LABEL = 'Source Build'  # shown when version.txt is blank
LOG_NAME = 'wallet_sleuth_logging.txt'
CSV_NAME = 'wallet_sleuth_output.csv'

# folders under a Users directory that are never real user profiles
NOT_PROFILES = {'public', 'default', 'default user', 'all users', 'shared', 'guest', 'desktop.ini', '.localized'}

app = Flask(__name__, template_folder=os.path.join(HERE, 'templates'), static_folder=os.path.join(HERE, 'static'))
app.register_blueprint(wallet_selection_processing_bp)

# browser switches that keep the window offline (see __main__)
WEBVIEW_OFFLINE_ARGS = [
    '--disable-features=ElasticOverscroll,msSmartScreenProtection,OptimizationHints,Translate,'
    'AutofillServerCommunication,MediaRouter,DialMediaRouteProvider,CertificateTransparencyComponentUpdater',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--disable-client-side-phishing-detection',
    '--disable-sync',
    '--no-pings',
    '--dns-prefetch-disable',
    '--proxy-server=http://127.0.0.1:9',      # nothing listens here, so non-local requests fail
    '--proxy-bypass-list=127.0.0.1;localhost',
]

state = {'running': False, 'output': None, 'error': None, 'scan': None}

BASE_URL = None        # set at start-up, once the local server has a port
cards_window = None    # the wallet cards window, while it is open


# ------------------------------------------------------------------
# helpers
# ------------------------------------------------------------------

def wallet_entries(wallets):
    entries = []
    for key, browsers in wallets.items():
        if key.lower().startswith('all'):
            continue  # the interface selects everything itself
        kind = 'browser' if key.endswith('-browser_wallets') else 'desktop'
        label = key.replace('-browser_wallets', '').replace('-desktop_wallets', '').replace('D0T', '.')
        entries.append({'key': key, 'label': label, 'kind': kind, 'browsers': sorted(browsers) if browsers else []})
    return sorted(entries, key=lambda e: (e['kind'], e['label'].lower()))


def profile_os(path):
    """Guess the OS of a user profile folder from what it contains."""
    if os.path.isdir(os.path.join(path, 'AppData')):
        return 'windows'
    if os.path.isdir(os.path.join(path, 'Library')):
        return 'mac'
    return None


def inspect_source(path):
    """Work out which user profiles a chosen folder holds."""
    path = os.path.normpath(path.strip().strip('"'))
    if not os.path.isdir(path):
        return {'ok': False, 'message': 'Folder not found.'}

    # the AppData or Library folder itself was picked
    if os.path.basename(path).lower() in ('appdata', 'library'):
        path = os.path.dirname(path)

    found = profile_os(path)
    if found:
        return {'ok': True, 'profiles': [{'path': path, 'name': os.path.basename(path), 'os': found}]}

    # an image root, or the Users folder itself
    users = path if os.path.basename(path).lower() == 'users' else os.path.join(path, 'Users')
    profiles = []
    if os.path.isdir(users):
        for name in sorted(os.listdir(users), key=str.lower):
            full = os.path.join(users, name)
            if name.lower() in NOT_PROFILES or not os.path.isdir(full):
                continue
            found = profile_os(full)
            if found:
                profiles.append({'path': full, 'name': name, 'os': found})

    if profiles:
        return {'ok': True, 'profiles': profiles}
    return {'ok': False, 'message': 'No user profiles found. Pick a user folder, a Users folder or an image root.'}


def read_results(output):
    rows = []
    csv_path = os.path.join(output, CSV_NAME)
    if os.path.isfile(csv_path):
        with open(csv_path, newline='', encoding='utf-8') as f:
            for row in csv.DictReader(f):
                rows.append({
                    'type': row.get('Type', ''),
                    'currency': row.get('Currency', ''),
                    'value': row.get('Address/Transaction', ''),
                    'wallet': row.get('Wallet', ''),
                    'path': row.get('Path', ''),
                })
    return rows


def read_log(output):
    log_path = os.path.join(output, LOG_NAME) if output else None
    if log_path and os.path.isfile(log_path):
        with open(log_path, encoding='utf-8', errors='replace') as f:
            return f.read()
    return ''


def on_system_drive(path):
    """True if this folder is, or would be created, on C: or a Mac's startup disk."""
    path = os.path.realpath(path)
    if sys.platform == 'win32':
        return os.path.splitdrive(path)[0].upper() in {'C:', os.environ.get('SystemDrive', 'C:').upper()}
    # the folder may not exist yet, so check the nearest parent that does
    while not os.path.exists(path) and os.path.dirname(path) != path:
        path = os.path.dirname(path)
    # macOS splits the startup disk into a system volume (/) and a data volume (/Users)
    startup = {os.stat(p).st_dev for p in ('/', '/Users', '/System/Volumes/Data') if os.path.exists(p)}
    return os.stat(path).st_dev in startup


def output_problem(path):
    """Why results can't go to this folder, or None if they can."""
    if not path:
        return 'Choose where the results go.'
    windows = sys.platform == 'win32'
    if not os.path.isabs(path) or (windows and not os.path.splitdrive(path)[0]):
        return 'Use a full path, like ' + ('F:\\Cases\\0423.' if windows else '/Volumes/USB/Cases/0423.')
    return None


def run_worker(payload):
    try:
        with app.test_request_context('/process_selection', method='POST', json=payload):
            process_selection()
    except Exception as e:
        state['error'] = str(e)
    finally:
        if state['scan'] is not None:
            state['scan']['finished_utc'] = case_export.now_utc()
            state['scan']['error'] = state['error']
        state['running'] = False


# ------------------------------------------------------------------
# routes
# ------------------------------------------------------------------

@app.route('/')
def index():
    return render_template('identify.html', version=VERSION, source_label=SOURCE_LABEL)


@app.route('/wallet_cards')
def wallet_cards():
    theme = 'light' if request.args.get('theme') == 'light' else 'dark'
    return render_template('wallet_cards.html', metadata_list=load_wallet_metadata(), theme=theme)


@app.route('/icons/<path:name>')
def icons(name):
    return send_from_directory(os.path.join(HERE, 'static', 'icons'), name)


@app.route('/fonts/<path:name>')
def fonts(name):
    return send_from_directory(os.path.join(HERE, 'static', 'fonts'), name)


@app.route('/api/setup')
def api_setup():
    home = os.path.expanduser('~')
    return jsonify({
        'wallets': {'windows': wallet_entries(windows_wallets_list), 'mac': wallet_entries(mac_wallets_list)},
        'live': {'path': home, 'name': os.path.basename(home), 'os': 'mac' if sys.platform == 'darwin' else 'windows'},
    })


@app.route('/api/inspect', methods=['POST'])
def api_inspect():
    return jsonify(inspect_source(request.get_json().get('path', '')))


@app.route('/api/run', methods=['POST'])
def api_run():
    if state['running']:
        return jsonify({'ok': False, 'message': 'A scan is already running.'})

    data = request.get_json()
    profile = data.get('profile', '')
    output_root = data.get('output', '').strip().strip('"')

    if not os.path.isdir(profile):
        return jsonify({'ok': False, 'message': 'Source folder not found.'})

    problem = output_problem(output_root)
    if problem:
        return jsonify({'ok': False, 'message': problem})
    # on a live machine, writing here can overwrite deleted data: the user has to accept that first
    if on_system_drive(output_root) and data.get('system_drive_ok') is not True:
        return jsonify({'ok': False, 'system_drive': True, 'message': 'Results were not saved to the system drive.'})

    # each run gets its own folder so earlier results are never overwritten
    stamp = datetime.datetime.now().strftime('%Y%m%d_%H%M%S')
    output = os.path.join(output_root, f'WS_Identify_{stamp}')
    try:
        os.makedirs(output, exist_ok=False)
    except OSError as e:
        return jsonify({'ok': False, 'message': f'Could not create the output folder: {e.strerror or e}'})

    configuration.OS_SELECTION = data.get('os', 'windows')
    configuration.DIRECTORY_PATH = profile
    configuration.OUTPUT_PATH = output

    # a record of this scan, for the case export (case_export.py; its route below is commented out)
    scan = {
        'mode': 'image' if data.get('mode') == 'image' else 'live',
        'os': configuration.OS_SELECTION,
        'profile_path': profile,
        'profile_name': os.path.basename(os.path.normpath(profile)),
        'wallets': [{'wallet': w.replace('-browser_wallets', '').replace('-desktop_wallets', '').replace('D0T', '.'),
                     'kind': 'browser' if w.endswith('-browser_wallets') else 'desktop',
                     'browsers': data.get('browsers', {}).get(w, [])} for w in data.get('wallets', [])],
        'output': output,
        'started_utc': case_export.now_utc(),
        'finished_utc': None,
        'error': None,
    }
    state.update(running=True, output=output, error=None, scan=scan)
    payload = {'wallets': data.get('wallets', []), 'browsers': data.get('browsers', {})}
    threading.Thread(target=run_worker, args=(payload,), daemon=True).start()
    return jsonify({'ok': True, 'output': output})


# Case export route: commented out for now. Uncomment to bring it back.
# @app.route('/api/export', methods=['POST'])
# def api_export():
#     if state['running']:
#         return jsonify({'ok': False, 'message': 'Wait for the scan to finish.'})
#     scan = state['scan']
#     if not scan or not os.path.isdir(scan['output']):
#         return jsonify({'ok': False, 'message': 'Run a scan first.'})
#     try:
#         export = case_export.build(read_results(scan['output']), scan, request.get_json() or {}, VERSION or None)
#         path, digest = case_export.write(export, scan['output'])
#     except OSError as e:
#         return jsonify({'ok': False, 'message': f'Could not write the export: {e.strerror or e}'})
#     return jsonify({'ok': True, 'path': path, 'sha256': digest, 'findings': len(export['findings'])})


@app.route('/api/status')
def api_status():
    done = not state['running']
    return jsonify({
        'running': state['running'],
        'error': state['error'],
        'output': state['output'],
        'log': read_log(state['output']),
        'rows': read_results(state['output']) if done and state['output'] else None,
    })


# ------------------------------------------------------------------
# native bits the page can call (window.pywebview.api)
# ------------------------------------------------------------------

class Api:
    def pick_folder(self):
        result = window.create_file_dialog(webview.FileDialog.FOLDER)
        return result[0] if result else None

    def open_wallet_cards(self, theme='dark'):
        # one cards window at a time; bring it forward if it is already open
        global cards_window
        if cards_window is not None:
            try:
                cards_window.restore()
                cards_window.show()
                return True
            except Exception:
                cards_window = None

        theme = 'light' if theme == 'light' else 'dark'
        cards_window = webview.create_window(
            'Wallet cards', f'{BASE_URL}/wallet_cards?theme={theme}',
            width=780, height=640, min_size=(420, 400),
            background_color='#F7F6F2' if theme == 'light' else '#1F2023',
        )
        cards_window.events.closed += forget_cards_window
        cards_window.events.shown += lambda: black_title_icon(cards_window)
        return True

    def open_folder(self, path):
        if path and os.path.isdir(path):
            if sys.platform == 'win32':
                os.startfile(path)
            elif sys.platform == 'darwin':
                os.system(f'open "{path}"')
            return True
        return False


def forget_cards_window():
    global cards_window
    cards_window = None


def close_cards_window():
    # closing the main window closes the cards window with it
    if cards_window is not None:
        try:
            cards_window.destroy()
        except Exception:
            pass


def remove_storage(path, wait=10.0):
    """
    Delete the window's browser data. WebView2's helper processes can keep files open
    for a few seconds after the window closes, so keep trying until it's gone or `wait`
    seconds pass. Returns True if the folder no longer exists.
    """
    deadline = time.monotonic() + wait
    while True:
        shutil.rmtree(path, ignore_errors=True)
        if not os.path.exists(path):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.25)


def process_running(pid):
    """True if a process with this id is still running (Windows); elsewhere, assume it is."""
    if sys.platform != 'win32':
        return True
    import ctypes
    handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)      # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return False
    code = ctypes.c_ulong()
    ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
    ctypes.windll.kernel32.CloseHandle(handle)
    return code.value == 259                                              # STILL_ACTIVE


def webview_in_use(folder):
    """WebView2 keeps a "lockfile" open while a window uses the folder; if it can't be deleted, leave the folder alone."""
    for lock in (os.path.join(folder, 'lockfile'), os.path.join(folder, 'EBWebView', 'lockfile')):
        if os.path.exists(lock):
            try:
                os.remove(lock)
            except OSError:
                return True
    return False


def webview_storage():
    """
    Keep the window's browser data (WebView2 profile) beside the tool, not in the
    examined user's profile. Each run gets its own folder (.webview_data/run_<pid>) so
    two copies open at once never delete each other's data. Returns None on read-only
    media, in which case pywebview uses a temp folder that it deletes when the window closes.
    """
    root = os.path.join(TOOL_DIR, '.webview_data')

    # folders left by earlier runs that crashed or closed slowly; never touch a running copy's
    if os.path.isdir(root):
        for name in os.listdir(root):
            folder = os.path.join(root, name)
            pid = name[4:] if name.startswith('run_') else ''
            if pid.isdigit():
                if not process_running(int(pid)):
                    remove_storage(folder, wait=0)
            elif not webview_in_use(folder):
                remove_storage(folder, wait=0)        # older layout, from before per-run folders

    path = os.path.join(root, f'run_{os.getpid()}')
    try:
        os.makedirs(path, exist_ok=True)
        probe = os.path.join(path, '.write_test')
        open(probe, 'w').close()
        os.remove(probe)
        return path
    except OSError:
        return None


ICON_TASKBAR = os.path.join(HERE, 'static', 'icons', 'ws_identify_icon.ico')  # yellow: taskbar, Alt+Tab
ICON_TITLE = os.path.join(HERE, 'static', 'icons', 'ws_exe_icon.ico')         # black: title bar


def black_title_icon(win):
    """Give a window the black logo in its title bar, keeping the yellow one on the taskbar.

    Windows keeps two icons per window: a small one (title bar) and a large one (taskbar,
    Alt+Tab). pywebview sets both to ICON_TASKBAR; this swaps only the small one.
    """
    if sys.platform != 'win32':
        return
    try:
        import ctypes
        user32 = ctypes.windll.user32
        user32.LoadImageW.restype = ctypes.c_void_p
        user32.SendMessageW.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_size_t, ctypes.c_void_p]
        hwnd = win.native.Handle.ToInt64()
        size = user32.GetSystemMetrics(49)                     # SM_CXSMICON, the title-bar icon size
        icon = user32.LoadImageW(None, ICON_TITLE, 1, size, size, 0x10)   # IMAGE_ICON, LR_LOADFROMFILE
        if icon:
            user32.SendMessageW(hwnd, 0x80, 0, icon)            # WM_SETICON, ICON_SMALL
    except Exception:
        pass                                                    # keep the yellow icon if this fails


if __name__ == '__main__':
    storage = webview_storage()

    server = make_server('127.0.0.1', 0, app, threaded=True)
    port = server.server_port
    BASE_URL = f'http://127.0.0.1:{port}'
    threading.Thread(target=server.serve_forever, daemon=True).start()

    window = webview.create_window(
        'Wallet Sleuth - Identify',
        f'{BASE_URL}/',
        js_api=Api(),
        width=1040, height=700, min_size=(860, 560),
        background_color='#1F2023',
    )
    window.events.closed += close_cards_window
    window.events.shown += lambda: black_title_icon(window)
    # Keep the window's browser (WebView2) off the network. Left alone it contacts Microsoft
    # (updates, SmartScreen, settings). These switch those features off, and send any other
    # non-local request to a dead proxy so it fails; 127.0.0.1 (the tool's own pages) is exempt.
    # WebView2 reads this variable in place of pywebview's own arguments, so pywebview's
    # ElasticOverscroll setting is repeated here. Applies to this process and its children only.
    os.environ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = ' '.join(WEBVIEW_OFFLINE_ARGS)

    # Windows groups taskbar buttons by app id; without its own, the taskbar shows Python's icon
    if sys.platform == 'win32':
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('WalletSleuth.Identify')
        except Exception:
            pass

    # Wallet Sleuth logo: yellow on the taskbar; black_title_icon puts the black one on the title bar
    webview.start(private_mode=True, storage_path=storage, icon=ICON_TASKBAR)
    server.shutdown()

    # remove the window's browser data; anything left after a crash is removed at the next start
    if storage:
        remove_storage(storage)
        try:
            os.rmdir(os.path.dirname(storage))      # .webview_data itself, once no other copy is using it
        except OSError:
            pass

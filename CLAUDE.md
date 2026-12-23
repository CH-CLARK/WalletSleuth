# Wallet Sleuth - Identify

Offline desktop tool that finds cryptocurrency wallets on a computer or a mounted image and extracts addresses, extended public keys and transaction IDs.

Flask serves the page inside a pywebview window (WebView2 on Windows).

It primarily runs **live on machines under forensic examination**, so every change is judged by what it leaves on that machine. It is also designed to run offline on an analyst's machine during a dead-box examination.


## Running

```
pip install -r requirements.txt
python ws_identify.py
```

Command-line version (no window):

```
python wallet_sleuth_cli.py -p <profile folder> -o <output folder> -os WIN --all_wallets
```

`-os` is `WIN` or `MAC`. Use `--desktop_wallets` or `--browser_wallets` to run only one kind.

- Python 3.10 or later, on Windows.
- Needs the Microsoft Edge WebView2 Runtime (included in Windows 11).
- Test against a copy or a test profile where possible.
- Delete any scan output from tests: it holds real wallet data.


## Where things are

- `ws_identify.py` - the app: Flask routes, the scan thread, the pywebview window, WebView2 offline settings and window-data clean-up.
- `wallet_sleuth_cli.py` - the command-line version. It runs the same wallet scripts, with no window.
- `templates/` and `static/` - the main page (`identify.*`), the wallet cards window, and `link_guard.js` (warnings before actions that leave traces).
- `version.txt` - the release version, shared by the app and the CLI (see Conventions).
- `docs/` - images used by the README.
- `wallet_scripts/` - one script per wallet, in `desktop_wallets/` and `browser_wallets/`.
- `ccl_scripts/` - CCL Forensics' readers for Chromium data (LevelDB, IndexedDB, Local Storage) and Snappy compression.
- `model/` - builds the wallet lists and loads the wallet card details.
- `routes/` - runs the selected wallet scripts for a scan.
- `utils/` - shared helpers: file paths when packaged, scan settings, wallet helpers, TON address conversion.

### Things to watch

- **Wallet scripts are loaded from files at run time** (see `model/wallets_list.py`). A packager won't find them on its own, so they must be bundled as data.


## Forensic rules (do not break)

**Warn before writing output to the system drive (C:, or the startup disk on a Mac).**
It can overwrite deleted data on a live machine. `on_system_drive()` checks for this, and `/api/run` refuses until the user accepts the warning. The warning shows for every scan. Each scan gets its own `WS_Identify_<YYYYMMDD_HHMMSS>` folder, so earlier results are never overwritten.

**Write nothing to the examined user's profile.**
The one exception is an output folder the user picks there after accepting the warning above. WebView2's data goes to `<tool folder>/.webview_data/run_<pid>` and is deleted when the window closes. Folders left by crashed runs are removed at the next start.

**Stay offline.**
`WEBVIEW_OFFLINE_ARGS` turns off WebView2's calls to Microsoft and sends any other outside request to a dead proxy. Don't add anything that fetches from the internet. Fonts and icons are stored locally.

**Open evidence read-only.**
Every source file is opened read-only (`r` or `rb`), through the CCL readers or directly. All writes go to the scan's output folder. Never open source files for writing, and never call the CCL modules' own command-line functions (`main`, `_main`, `report_downloads`), which write files.

**Warn before actions that leave traces.**
Outside links, the Windows folder picker and File Explorer all go through `link_guard.js` (`window.wsGuard.confirm`). Don't use the clipboard.


## Conventions

**Names**
- The window title and the title in the page are `Wallet Sleuth - Identify`.
- In sentences, say "Wallet Sleuth".

**Version**
- Set it in `version.txt` only. Lines starting with `#` are ignored.
- Blank means an unreleased build: the window shows `Source Build`.

**Findings tables**
- Use the same columns as the CSV: Type, Currency, Address/Transaction, Wallet, Path.

**Colours**
- Never brown or dark gold.
- Dark mode: yellow (`#F2C230`) accents.
- Light mode: dark ink text with yellow accents.

**Links**
- Outside links open in a new tab (`target="_blank" rel="noopener noreferrer"`) and go through the link warning.

**Icons**
- From Freepik, credited in the About box.
- The window icon is yellow on the taskbar and black in the title bar.

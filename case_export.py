"""
WS Identify - case export.

Builds one JSON file per scan. One export describes one scan of one source (one exhibit);
combining exhibits into a case is not this file's job.

The format is versioned (FORMAT / FORMAT_VERSION). Bump the minor version for added
fields, the major version for anything that changes or removes a field.
"""

# generic imports
import os
import re
import json
import hashlib
import datetime

FORMAT = 'wallet-sleuth-case-export'
FORMAT_VERSION = '2.0'      # 1.1: tool.component added; tool.name is the product family
                            # 1.2: tool.build added ('release' or 'source')
                            # 2.0: source.image (image name and hash) removed
EXPORT_NAME = 'ws_case_export.json'

# normalised currency labels (utils.wallet_utils.normalize_type) -> chain identifiers
CHAINS = {
    'Bitcoin (BTC)': 'bitcoin',
    'Bitcoin Cash (BCH)': 'bitcoin-cash',
    'Bitcoin SV (BSV)': 'bitcoin-sv',
    'Litecoin (LTC)': 'litecoin',
    'Ethereum (ETH)': 'ethereum',
    'Dogecoin (DOGE)': 'dogecoin',
    'Ripple (XRP)': 'xrp',
    'Cardano (ADA)': 'cardano',
    'Solana (SOL)': 'solana',
    'Monero (XMR)': 'monero',
    'Polkadot (DOT)': 'polkadot',
    'Binance Coin (BNB)': 'bnb',
    'Binance Smart Chain (BSC)': 'bsc',
    'Tron (TRX)': 'tron',
    'Stellar (XLM)': 'stellar',
    'Polygon (MATIC)': 'polygon',
    'Aptos (APT)': 'aptos',
    'Avalanche (AVAX)': 'avalanche',
    'Fantom (FTM)': 'fantom',
    'Cronos (CRO)': 'cronos',
    'Toncoin (TON)': 'ton',
}

EVM_ADDRESS = re.compile(r'^0x[0-9a-fA-F]{40}$')


def finding_type(raw):
    """Map the scripts' free-text Type to address / xpub / transaction / other."""
    t = (raw or '').strip().lower()
    if 'transaction' in t or t in ('txid', 'tx'):
        return 'transaction'
    if 'public key' in t or re.fullmatch(r'[xyz]pub', t):
        return 'xpub'
    if 'address' in t:
        return 'address'
    return 'other'


def chain_of(currency, value):
    """A chain identifier; 'evm' means any EVM chain, 'unknown' if unclear."""
    c = (currency or '').strip()
    if c in CHAINS:
        return CHAINS[c]
    if 'multiple chain' in c.lower() or (not c and EVM_ADDRESS.match(value or '')):
        return 'evm'
    return 'unknown'


def split_wallet(wallet):
    """'MetaMask (Chrome)' -> ('MetaMask', 'Chrome'); 'Exodus' -> ('Exodus', None)."""
    m = re.fullmatch(r'\s*(.*?)\s*\(([^()]+)\)\s*', wallet or '')
    return (m.group(1), m.group(2)) if m else ((wallet or '').strip(), None)


def relative_to(path, base):
    """The path inside the user profile, with forward slashes, or None if it is outside it."""
    if not path or not base:
        return None
    p = os.path.normcase(os.path.normpath(path))
    b = os.path.normcase(os.path.normpath(base))
    if p == b or p.startswith(b + os.sep):
        return os.path.relpath(os.path.normpath(path), os.path.normpath(base)).replace('\\', '/')
    return None


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def manifest(output):
    """Hash every file the scan wrote, so anyone importing the export can check nothing changed."""
    files = []
    for name in sorted(os.listdir(output), key=str.lower):
        full = os.path.join(output, name)
        if not os.path.isfile(full) or name.startswith(EXPORT_NAME):
            continue
        files.append({'name': name, 'size': os.path.getsize(full), 'sha256': sha256_file(full)})
    return files


def now_utc():
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')


def clean(text, limit=2000):
    text = (text or '').strip()
    return text[:limit] or None


def build(rows, scan, case, tool_version):
    """Assemble the export. rows: the master CSV rows; scan: what the run recorded; case: the examiner's fields."""
    profile = scan.get('profile_path')

    findings = []
    for i, r in enumerate(rows, start=1):
        wallet, browser = split_wallet(r.get('wallet'))
        findings.append({
            'id': f'f{i}',
            'type': finding_type(r.get('type')),
            'type_original': r.get('type') or None,
            'chain': chain_of(r.get('currency'), r.get('value')),
            'currency_original': (r.get('currency') or '').strip() or None,
            'value': r.get('value'),
            'wallet': wallet or None,
            'browser': browser,
            'source_path': r.get('path') or None,
            'source_path_in_profile': relative_to(r.get('path'), profile),
        })

    counts = {'findings': len(findings), 'unique_values': len({f['value'] for f in findings}), 'by_type': {}, 'by_chain': {}}
    for f in findings:
        counts['by_type'][f['type']] = counts['by_type'].get(f['type'], 0) + 1
        counts['by_chain'][f['chain']] = counts['by_chain'].get(f['chain'], 0) + 1

    source = {
        'mode': scan.get('mode'),                    # 'live' or 'image'
        'operating_system': scan.get('os'),
        'profile_name': scan.get('profile_name'),
        'profile_path': profile,
    }

    return {
        'format': FORMAT,
        'format_version': FORMAT_VERSION,
        'created_utc': now_utc(),
        'tool': {'name': 'Wallet Sleuth', 'component': 'Identify', 'version': tool_version or None,
                 'build': 'release' if tool_version else 'source'},
        'case': {
            'case_reference': clean(case.get('case_reference'), 200),
            'exhibit_reference': clean(case.get('exhibit_reference'), 200),
            'examiner': clean(case.get('examiner'), 200),
            'notes': clean(case.get('notes')),
        },
        'source': source,
        'scan': {
            'started_utc': scan.get('started_utc'),
            'finished_utc': scan.get('finished_utc'),
            'wallets_selected': scan.get('wallets', []),
            'output_folder': scan.get('output'),
            'completed_without_error': not scan.get('error'),
        },
        'summary': counts,
        'findings': findings,
        'files': manifest(scan['output']),
    }


def write(export, output):
    """Write the export and a .sha256 file beside it. Returns (path, sha256)."""
    path = os.path.join(output, EXPORT_NAME)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(export, f, indent=2, ensure_ascii=False)
        f.write('\n')
    digest = sha256_file(path)
    with open(path + '.sha256', 'w', encoding='utf-8', newline='\n') as f:
        f.write(f'{digest}  {EXPORT_NAME}\n')
    return path, digest

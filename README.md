# Wallet Sleuth
Wallet Sleuth is a cryptocurrency discovery and triage tool designed to extract user-associated cryptocurrency artefacts (addresses, transactions, and extended public keys) from cryptocurrency wallets on a computer in a live environment or during dead-box analysis.

## Usage 👩🏻‍💻
Wallet Sleuth can be used via a simple desktop viewer or a command line interface (CLI). Command line interface (CLI) instructions can be found further within this README.

To start the desktop viewer:

```
pip install -r requirements.txt
python ws_identify.py
```

### Identify 🔍
Wallet Sleuth requires three inputs: Source (This computer, or Image or folder), Output folder and Wallets.

Any identified cryptocurrency addresses, transactions and extended public keys are immediately displayed in the 'Findings' table, a log is also produced and can be viewed in the same location under the 'Process log' tab. A CSV of all identified data, a CSV for each wallet and a log file are produced to the output directory.

##### Supported Wallets
|Type                   |Wallet 	                 |Supported Operating Systems |Supported Browsers
|-----------------------|----------------------------|----------------------------|-------------------|
|💻 Desktop             |Atomic Wallet		         |Windows, Macintosh 	      |N/A
|💻 Desktop             |Bitcoin Core		         |Windows, Macintosh          |N/A
|🧩 Browser Extension   |Bitget				         |Windows, Macintosh          |Brave, Chrome
|🧩 Browser Extension   |Coinbase Wallet	         |Windows, Macintosh          |Brave, Chrome
|🧩 Browser Extension   |Crypto.com Wallet		     |Windows, Macintosh   	      |Brave, Chrome
|💻 Desktop             |Dogecoin Core		         |Windows, Macintosh	      |N/A
|💻 Desktop             |Exodus     		         |Windows, Macintosh          |N/A
|🧩 Browser Extension   |Guarda				         |Windows, Macintosh  	      |Brave, Chrome
|💻 Desktop             |Guarda     		         |Windows                     |N/A
|💻 Desktop             |Ledger Live		         |Windows, Macintosh          |N/A
|💻 Desktop             |Litecoin Core		         |Windows, Macintosh          |N/A
|🧩 Browser Extension   |MetaMask Development Build  |Windows                     |Chrome
|🧩 Browser Extension   |MetaMask			         |Windows, Macintosh	      |Brave, Chrome, Edge
|🧩 Browser Extension   |Phantom			         |Windows, Macintosh          |Brave, Chrome, Edge
|🧩 Browser Extension   |Rainbow			         |Windows, Macintosh          |Chrome
|🧩 Browser Extension   |Solflare Wallet	         |Windows         		      |Chrome
|🧩 Browser Extension   |Tonkeeper      	         |Windows         		      |Chrome
|💻 Desktop             |Trezor Suite		         |Windows, Macintosh	      |N/A
|🧩 Browser Extension   |Trust Wallet		         |Windows         		      |Chrome
|💻 Desktop             |Wasabi Wallet		         |Windows, Macintosh          |N/A

## CLI Usage
### Using the CLI
Wallet Sleuth can be operated via a command line interface (CLI). Below is an example command:

```
python wallet_sleuth_cli.py -p 'C:/Users/USER.PROFILE' -o 'A:/output/path' -os WIN --all_wallets
```

The `-os` flag is required and must be either `WIN` or `MAC`. Exactly one wallet flag must be specified — `--all_wallets`, `--browser_wallets`, or  `--desktop_wallets`.

Run `python wallet_sleuth_cli.py -h` for full usage information.

## Requirements & Limitations 🚩
- Requires Python 3.10 or above.
- Reading transaction IDs from the Exodus and Guarda cache needs the brotli package. It is not included within requirements.txt as it is not essential to run Wallet Sleuth.
- Macintosh support is currently untested!

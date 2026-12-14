# eveses Connect for Firefox

The eveses panel in your browser: a verification number, an inbox, a proxy and a solved captcha on the page you are signing up on, paid from one eveses wallet. In Firefox each account can open in its own container behind its own proxy.

- **SMS**: take a number for the site you are on and read the code in the panel.
- **Email**: a fresh inbox; the code lands in the panel.
- **Proxy**: per-container proxy routing.
- **Captcha**: solved in the page, priced per solve from your wallet.

Requires Firefox 140 or newer.

## Install

The listing on addons.mozilla.org is on its way; release Firefox installs only builds Mozilla has signed. To try it now:

1. Download `eveses-connect-firefox-<version>.zip` from [Releases](../../releases), or clone this repository.
2. Open `about:debugging#/runtime/this-firefox`.
3. Press **Load Temporary Add-on** and pick `manifest.json` (it stays until Firefox restarts).
4. Open eveses Connect, press **Connect**, then approve the code in your [eveses cabinet](https://eveses.com/account/extension).

## Links

- Product page: https://eveses.com/extension
- API docs: https://eveses.com/docs
- Chrome version: https://github.com/evesescom/chrome-extension

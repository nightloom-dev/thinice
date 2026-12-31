/** The wallet kit keeps the last connection under this name. It is the kit's own default, so people stay connected. */
export const WALLET_KEY = 'mysten-dapp-kit:selected-wallet-and-address';

/**
 * `.has-wallet` on the page: a wallet is connected here or is being restored. The server can't know that, so its HTML
 * runs this before anything is drawn. Then components/swap keeps the class up to date.
 */
export const knownWallet = `try{localStorage.getItem('${WALLET_KEY}')&&document.documentElement.classList.add('has-wallet')}catch{}`;

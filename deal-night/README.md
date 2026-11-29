# Deal Night

A private-room property card game for 2–5 friends, with house rules you can switch on or off for each game. Players join with a room code. Nobody needs an account.

## Put it online (Render, free)

1. **GitHub:** create a new repository (for example `deal-night`). On the empty repository page, click **"uploading an existing file"**, then drag in **everything inside this folder**: `package.json`, `server.js`, `game.js`, `README.md`, and the `public` and `test` folders. Click **Commit changes**.
   - `package.json` must be at the top level of the repository, not inside a subfolder.
2. **Render:** go to **New + → Web Service**, choose your GitHub repository, and enter these settings:
   - Language: **Node**
   - Branch: **main**
   - Root Directory: *(leave blank)*
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
3. Click **Deploy Web Service**. When the log says **"Your service is live"**, open the link shown at the top of the page, which looks like `https://deal-night.onrender.com`.

If Render shows a red error, copy the log text and send it to Claude.

## Game night

- Open your link a minute early. On the free plan the server goes to sleep after 15 minutes with no activity, and the first visit after that takes about a minute to load.
- Click **Create room**, then send your friends the link and the 4-letter code (or use **Copy invite link**).
- In the lobby, the host ticks the house rules and sets the "No" timer, then clicks **Start game**.
- If someone's phone disconnects, they just reopen the link and the game picks up where they left off. On a different device, they can enter the same code and the same nickname to get their seat back.
- Games are kept in the server's memory. If Render restarts the server (rare), the game in progress is lost. Updating the files on GitHub also restarts it, so don't do that during a game.

## Updating

On GitHub, go to **Add file → Upload files**, drag in the changed files, and click **Commit changes**. Render puts the new version online automatically within a couple of minutes.

## House rules

| Toggle | What it does |
|---|---|
| Universal No | Every play opens a No/Allow prompt for everyone. Saying No uses a Just Say No card. Anyone can No back, and the chain keeps going. A No'd play still uses up a play, and the card goes to the discard pile. If a rent card is No'd, any Double the Rents already played stay active for the rest of that turn. |
| Free Buildings | Houses and hotels don't use a play and can't be No'd. |
| Bank Withdrawal | Take a card from your bank back into your hand. Uses 1 play. If it's No'd, the card goes to the discard pile. |
| Discard Dive | Instead of drawing, take any card from the discard pile. It's shown to everyone, your turn ends, and your next turn is skipped. The card is dormant until your turn after that, even if someone steals it from your hand. If the Dive is No'd, the card stays in the pile and you only lose that one turn. |
| Hand Swipe | Every Sly Deal can instead steal a random card from someone's hand. Only the thief sees which card it was. |
| Rent Lock | Properties you charged rent with can't be moved for the rest of that turn. You can still add cards to that set and charge rent again. |
| Property Strike | One marked Wild Rent can be played so the target must pay in property only (their bank is ignored). The payer chooses which properties. |
| Double Anything | Double the Rent also works on Debt Collector and It's My Birthday. |
| Stacking Doubles | Double the Rents multiply: x2, x4. Each one still uses a play. |
| Hand Swap | One marked Forced Deal can swap your whole hand with another player's. |
| Money First | If your money covers the debt, you pay from your bank only. If it doesn't, all your money goes, plus property for the rest. No change is ever given. |
| Building Lock | Once a set has a house it's locked for the rest of the game. Wilds in it are fixed, and the set can only be paid or stolen as a whole, buildings included. It stays locked for whoever gets it. |

Also adjustable in the lobby: the No timer (5–90 seconds), sets needed to win, hand limit, plays per turn, and "Skip players with no Just Say No." With that last setting on, the game doesn't wait for players who have no Just Say No in hand. It's faster, but everyone can tell when someone is holding one.

## Running it on your own computer (optional)

Install Node.js 18 or newer, then run `npm start` in this folder and open http://localhost:3000. Run `npm test` to run the rule tests.

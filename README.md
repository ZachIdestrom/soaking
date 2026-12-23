# Soaking

Tiny music player for morning soaking music, so it stays out of Apple Music stats.

Songs are added on the phone and saved inside the app on that device only. Nothing is uploaded anywhere; this repo holds just the code.

## Install on iPhone

1. Open https://zachidestrom.github.io/soaking/ in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Open **Soaking Music** from the Home Screen, tap **+ Add songs**, pick files from the Files app.

Tap ••• next to a song to rename or remove it.

Paused, it stays ready on the lock screen for 30 minutes (it loops silence, since iPhone freezes silent web apps). It reopens on the same song at the same spot.

Tap **Match my weather** once to let the background follow the sky outside: sparkles when clear, rain streaks, snowflakes. Your position is rounded to about 10 km, kept on the phone, and only that rounded position is sent to [open-meteo.com](https://open-meteo.com) for the current conditions.

Plays in the background and from the lock screen. Shuffle and Loop are off by default (plays the list once, then stops).

Songs saved in the Home Screen app are separate from ones added in a Safari tab, so add them from the Home Screen app. Deleting the app deletes its songs.

## Dev

```
python3 -m http.server 8765
node queue.test.mjs
node mp3fix.test.mjs   # needs ffmpeg
node mp4fix.test.mjs   # needs ffmpeg
node weather.test.mjs
```

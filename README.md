# Teleprompter

A free teleprompter video recorder that runs in the browser (iPhone Safari first).
Plain HTML/CSS/JS, no build step, no external files.

## Host it on GitHub Pages

1. Create a new public repository on GitHub (for example `teleprompter`).
2. Upload all files from this folder to the root of the repository
   (`index.html`, `style.css`, `app.js`, `sw.js`, `manifest.json`, `icon-*.png`, `README.md`).
3. In the repository go to **Settings > Pages**. Under "Build and deployment" choose
   **Deploy from a branch**, branch `main`, folder `/ (root)`, and press **Save**.
4. After a minute your app is live at `https://<your-username>.github.io/teleprompter/`.
   It must be opened over **https** - the camera does not work on plain http.

## Add it to the iPhone home screen

1. Open the https link in **Safari** on the iPhone.
2. Tap the **Share** button (square with an arrow), scroll down, tap **Add to Home Screen**, then **Add**.
3. Start it from the new "Teleprompter" icon. It opens full screen like an app.
4. The first time you open the camera, allow **Camera** and **Microphone** access.
   If you tapped "Don't Allow": Settings app > Safari > Camera / Microphone > Ask or Allow
   (or in Safari: "aA" in the address bar > Website Settings).

## Use it

1. Paste your script. It is saved automatically on this phone.
2. Set scroll speed, text size and front/back camera. Tap **Open camera**.
3. Tap the red button. After 3-2-1 recording starts and the text scrolls.
   Tap the text to pause/resume scrolling (recording keeps going). Use -/+ to change speed.
4. Tap **Stop**.

## Save the video

On the result screen tap **Save video**. The iPhone share sheet opens - choose **Save Video**
and it goes into the Photos app. (You can also send it to Files, AirDrop, Messages, etc.)
If the share sheet is not available (e.g. on some desktop browsers), use **Download file**.

Note: the video is only kept in memory until you record again or close the app, so save it first.

## Updating

The service worker always tries the network first, so after you upload new files to GitHub
the app picks them up the next time it is opened with an internet connection.

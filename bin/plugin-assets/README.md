# Plugin directory images

Sources for the icon and banner in `.wordpress-org/` (WordPress.org's plugin page). Edit the HTML,
then render the four PNGs with Playwright (FormMonitor's install works):

```bash
cd bin/plugin-assets
node render.mjs "$PWD/icon.html"   ../../.wordpress-org/icon-128x128.png    128 128 1
node render.mjs "$PWD/icon.html"   ../../.wordpress-org/icon-256x256.png    128 128 2
node render.mjs "$PWD/banner.html" ../../.wordpress-org/banner-772x250.png  772 250 1
node render.mjs "$PWD/banner.html" ../../.wordpress-org/banner-1544x500.png 772 250 2
```

`favicon.svg` (the rocket) and `launch-interactive.svg` (the logo) come from the Launch Interactive theme.

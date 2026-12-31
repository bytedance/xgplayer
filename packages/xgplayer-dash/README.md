# xgplayer-dash

`xgplayer-dash` is an MSE streaming plugin for xgplayer that supports
MPEG-DASH streams.

For HTTP(S) manifests, segment paths that start with a single slash use the
origin of the effective `BaseURL`. For example, with a base of
`https://cdn.example.com/video/`, `/segments/1.m4s` loads from
`https://cdn.example.com/segments/1.m4s`.

## Installation

```bash
npm install xgplayer xgplayer-dash
```

## Usage

```html
<div id="player"></div>
```

```js
import Player from 'xgplayer'
import DashPlugin from 'xgplayer-dash'
import 'xgplayer/dist/index.min.css'

const player = new Player({
  id: 'player',
  url: 'https://example.com/video.mpd',
  plugins: [DashPlugin]
})
```

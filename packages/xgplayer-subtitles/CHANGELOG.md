# Changelog

## [3.0.28](https://github.com/bytedance/xgplayer/compare/v3.0.27...v3.0.28) (2026-12-31)

### Features

- remove Helvetica Neue font css ([586f84e](https://github.com/bytedance/xgplayer/commit/586f84ee2c61c3768bff6d581c04e26f070b7f8a))

### Bug Fixes

- **monorepo:** Fix npm package README links and homepage metadata. ([4f017f9](https://github.com/bytedance/xgplayer/commit/4f017f963e8998014578c32485b0af4d678c63c4))
- **subtitles:** consume only the active cues during live playback ([51df37d](https://github.com/bytedance/xgplayer/commit/51df37da57d720e6ed8a5ea1f9df79b5dc20e60d))
- **subtitles:** keep ASS override tags out of captions ([aaa58c8](https://github.com/bytedance/xgplayer/commit/aaa58c89f7b257847134f3a614bc1de1cd71943c))
- **subtitles:** keep out-of-order ASS dialogue visible during playback ([06c4915](https://github.com/bytedance/xgplayer/commit/06c4915690050e6f7a379a8dcd05b5f04ae66562))
- **subtitles:** keep overlapping cues visible across group boundaries ([d126bfd](https://github.com/bytedance/xgplayer/commit/d126bfd7ca60d6ca6a8301503b2ba999c86c2464))
- **subtitles:** keep the latest track after a quick switch ([adfa444](https://github.com/bytedance/xgplayer/commit/adfa444f609572338230cf14e2ffe809ea0d920b))
- **subtitles:** keep WebVTT cue identifiers out of preceding captions ([6829a84](https://github.com/bytedance/xgplayer/commit/6829a840978c005a58353f4aa87e15794989df9d))
- **subtitles:** keep WebVTT cues across the one-hour mark ([8d85106](https://github.com/bytedance/xgplayer/commit/8d85106ac375156f50e7a66e0fcafb2bf1ce7b89))
- **subtitles:** keep WebVTT NOTE blocks out of captions ([9bd08be](https://github.com/bytedance/xgplayer/commit/9bd08be185a710ec36c2fc977b1de8a05a300818))
- **subtitles:** parse ASS centiseconds as decimal seconds ([327123e](https://github.com/bytedance/xgplayer/commit/327123ef691d966ed3d0f1ae7b4b0ddd90baf792))
- **subtitles:** preserve word boundaries in ASS dialogue ([27ce464](https://github.com/bytedance/xgplayer/commit/27ce464b75a471f8f2abd8b90f2049038457579d))
- **subtitles:** recognize BOM-prefixed SRT and strip ASS line endings ([46a9bfd](https://github.com/bytedance/xgplayer/commit/46a9bfdb4f3a2bab3fb9d99388d14eec2e378b7b))
- **subtitles:** recognize leading byte order marks ([#1987](https://github.com/bytedance/xgplayer/issues/1987)) ([a57fb97](https://github.com/bytedance/xgplayer/commit/a57fb972d8905e1e302892cdf94de4cb351cb895))
- **subtitles:** replace stale captions after seeking between cue groups ([4cd492f](https://github.com/bytedance/xgplayer/commit/4cd492f6da94e97e6186aa3c5cd47fe9992ba664))
- **subtitles:** show characters escaped in WebVTT files ([#2025](https://github.com/bytedance/xgplayer/issues/2025)) ([ad87ce7](https://github.com/bytedance/xgplayer/commit/ad87ce795e7d35dda8bcda4e57d796329b25bcce))
- **xgplayer-subtitles:** avoid treating cue text containing ">" as a tag ([b98f0da](https://github.com/bytedance/xgplayer/commit/b98f0dac84970757ac825e58090c010f46fbc757))

## [3.0.27](https://github.com/bytedance/xgplayer/compare/v3.0.26...v3.0.27) (2026-10-28)

### Maintenance

- No user-facing changes.

## [3.0.26](https://github.com/bytedance/xgplayer/compare/v3.0.25...v3.0.26) (2026-07-15)

### Maintenance

- No user-facing changes.

## [3.0.25](https://github.com/bytedance/xgplayer/compare/v3.0.24...v3.0.25) (2026-07-15)

### Features

- subtitle support srt ([c41ed5b](https://github.com/bytedance/xgplayer/commit/c41ed5bd02f6db2b7139302d9498b6047d56d824))

### Bug Fixes

- **subtitles:** harden subtitle rendering against xss ([4c0f96a](https://github.com/bytedance/xgplayer/commit/4c0f96a80de5f9deacaca736362d10087d877df4))
- **xgplayer-subtitles:** checkFormat returns 'srt' for SRT subtitle files ([21475c4](https://github.com/bytedance/xgplayer/commit/21475c44ae5608bd8d5b0111c2ea76d8278c8173))

## [3.0.24](https://github.com/bytedance/xgplayer/compare/v3.0.23...v3.0.24) (2026-03-18)

### Bug Fixes

- 🐛 build error ([0550a8a](https://github.com/bytedance/xgplayer/commit/0550a8a90b72d71232070abdaa732a008936318b))

## [3.0.23](https://github.com/bytedance/xgplayer/compare/v3.0.22...v3.0.23) (2025-08-05)

### Bug Fixes

- 兼容vtt文件里非大写的内容 ([eb447a9](https://github.com/bytedance/xgplayer/commit/eb447a9726ba0c7aa0683cc39e41cb376f76a4a2))

## [3.0.19](https://github.com/bytedance/xgplayer/compare/v3.0.18...v3.0.19) (2024-07-19)

### Features

- **subtitles:** 时间戳解析适配xxx:xx.xxx --> xxx:xx.xxx

## [3.0.10](https://github.com/bytedance/xgplayer/compare/v3.0.9...v3.0.10) (2023-11-15)

### Features

- **subtitles:** 字幕展示增加逐字展示能力

## 1.0.24

### Features

- **xgplayer-subtitles:** 更新切换字幕的事件触发;添加change事件和off事件

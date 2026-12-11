// HMP Web: worker entry for the FFmpeg module. HMP code, no FFmpeg API calls here.
// The GPL module is ffmpeg/hmp-ffmpeg-module.js (GPL-2.0-or-later). It is loaded here with
// importScripts because a worker whose main script sits in a subfolder did not start under
// the cross-origin-isolation service worker (tested in headless Firefox); importScripts from a subfolder works.
importScripts('./ffmpeg/hmp-ffmpeg-module.js');

// SPDX-License-Identifier: MIT
// JavaScript glue prepended (--pre-js) to the HMP "extra" FFmpeg core. It reproduces the API of the
// ffmpeg.wasm 0.12.x core (exec, ffprobe, setLogger, setProgress, setTimeout, reset, ret) that
// ffmpeg/hmp-ffmpeg-module.js drives. Derived from ffmpeg.wasm src/bind/ffmpeg/bind.js (MIT,
// (c) Jerome Wu), with ffprobe added.
const NULL = 0;
const SIZE_I32 = Uint32Array.BYTES_PER_ELEMENT;
const DEFAULT_ARGS = ["./ffmpeg", "-nostdin", "-y"];
const DEFAULT_ARGS_FFPROBE = ["./ffprobe"];
Module["NULL"] = NULL;
Module["SIZE_I32"] = SIZE_I32;
Module["DEFAULT_ARGS"] = DEFAULT_ARGS;
Module["DEFAULT_ARGS_FFPROBE"] = DEFAULT_ARGS_FFPROBE;
Module["ret"] = -1;
Module["timeout"] = -1;
Module["logger"] = () => {};
Module["progress"] = () => {};
function stringToPtr(str) {
  const len = Module["lengthBytesUTF8"](str) + 1;
  const ptr = Module["_malloc"](len);
  Module["stringToUTF8"](str, ptr, len);
  return ptr;
}
function stringsToPtr(strs) {
  const len = strs.length;
  const ptr = Module["_malloc"](len * SIZE_I32);
  for (let i = 0; i < len; i++) Module["setValue"](ptr + SIZE_I32 * i, stringToPtr(strs[i]), "i32");
  return ptr;
}
function print(message) { Module["logger"]({ type: "stdout", message }); }
function printErr(message) {
  if (!message.startsWith("Aborted(")) Module["logger"]({ type: "stderr", message });
}
function hmpCall(fn, base, _args) {
  const args = [...base, ..._args];
  try { Module[fn](args.length, stringsToPtr(args)); }
  catch (e) { if (!String(e && e.message).startsWith("Aborted")) throw e; }
  return Module["ret"];
}
function exec(..._args) { return hmpCall("_ffmpeg", Module["DEFAULT_ARGS"], _args); }
function ffprobe(..._args) { return hmpCall("_ffprobe", Module["DEFAULT_ARGS_FFPROBE"], _args); }
function setLogger(logger) { Module["logger"] = logger; }
function setTimeout(timeout) { Module["timeout"] = timeout; }
function setProgress(handler) { Module["progress"] = handler; }
function receiveProgress(progress, time) { Module["progress"]({ progress, time }); }
function reset() { Module["ret"] = -1; Module["timeout"] = -1; }
// The page passes a blob/URL pair through mainScriptUrlOrBlob = "<url>#<base64 {wasmURL,workerURL}>".
function _locateFile(path, prefix) {
  const m = Module["mainScriptUrlOrBlob"];
  if (m) {
    const { wasmURL, workerURL } = JSON.parse(atob(m.slice(m.lastIndexOf("#") + 1)));
    if (path.endsWith(".wasm")) return wasmURL;
    if (path.endsWith(".worker.js")) return workerURL;
  }
  return prefix + path;
}
Module["stringToPtr"] = stringToPtr;
Module["stringsToPtr"] = stringsToPtr;
Module["print"] = print;
Module["printErr"] = printErr;
Module["locateFile"] = _locateFile;
Module["exec"] = exec;
Module["ffprobe"] = ffprobe;
Module["setLogger"] = setLogger;
Module["setTimeout"] = setTimeout;
Module["setProgress"] = setProgress;
Module["reset"] = reset;
Module["receiveProgress"] = receiveProgress;

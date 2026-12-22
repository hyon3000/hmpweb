// MIT License. Copyright (c) HMP Web contributors.
// Remembers "the user typed the right password for this file" for the editing path: maps the opened File object to its unlocked plain copy,
// so an editor that is handed the original File can read the plain bytes. Only lives as long as the File object; never stores a password.
const map = new WeakMap();
export const remember = (file, plain) => { map.set(file, plain); };
export const recall = file => map.get(file) || null;
// What an unlocked HWP distribution document was protected with ({copyBlock, printBlock, flags}), for "keep it as a distribution document" when saving.
const dist = new WeakMap();
export const rememberDist = (file, info) => { dist.set(file, info); };
// The password .hwp the open document was unlocked from (File object, only while that document is open): lets a same-password re-save reuse its encrypted streams.
let pwSource = null;
export const rememberPwSource = file => { pwSource = file; };
export const pwSourceFile = () => pwSource;
export const distOf = file => dist.get(file) || null;

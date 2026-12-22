// MIT License. Copyright (c) HMP Web contributors.
// Remembers "the user typed the right password for this file" for the editing path: maps the opened File object to its unlocked plain copy,
// so an editor that is handed the original File can read the plain bytes. Only lives as long as the File object; never stores a password.
const map = new WeakMap();
export const remember = (file, plain) => { map.set(file, plain); };
export const recall = file => map.get(file) || null;

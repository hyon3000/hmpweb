// node gen-big-mscx.mjs <out> <measures>: one-staff MuseScore file with many measures (memory test input)
import fs from 'node:fs';
const [out, n] = [process.argv[2], +process.argv[3]];
const w = fs.createWriteStream(out);
w.write('<?xml version="1.0"?><museScore version="3.01"><Score><Division>480</Division><Part><Staff id="1"><StaffType group="pitched"/></Staff><trackName>P</trackName><Instrument><Channel><program value="0"/></Channel></Instrument></Part><Staff id="1">\n');
const m = '<Measure><voice><Chord><durationType>quarter</durationType><Note><pitch>60</pitch><tpc>14</tpc></Note></Chord><Chord><durationType>quarter</durationType><Note><pitch>64</pitch><tpc>18</tpc></Note></Chord><Chord><durationType>half</durationType><Note><pitch>67</pitch><tpc>15</tpc></Note></Chord></voice></Measure>\n';
for (let i = 0; i < n; i++) w.write(m);
w.end('</Staff></Score></museScore>');
